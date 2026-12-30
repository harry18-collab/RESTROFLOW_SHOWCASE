/**
 * Shared rate-limit store tests
 *
 * Exercises the real middleware module (ioredis + rate-limit-redis +
 * express-rate-limit) against an in-process server that speaks the Redis
 * wire protocol (RESP) and implements the commands rate-limit-redis uses:
 * SCRIPT LOAD, EVALSHA (increment / get scripts), DECR, DEL, PING.
 *
 * Covers:
 * - store selection rules (production requires rediss://)
 * - production fail-closed when REDIS_URL is missing
 * - production fail-closed when Redis is unreachable (bounded latency)
 * - Redis-backed limiting (allow N, then 429)
 * - counters shared across two independent module instances
 *   (two serverless function instances)
 * - Redis going down after successful use -> 503, not bypass
 * - rediss:// enables TLS in ioredis
 * - credentials are never logged
 *
 * TLS against a real Upstash endpoint cannot be exercised locally.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import net from 'node:net';
import { createHash } from 'node:crypto';
import express, { Express, RequestHandler } from 'express';
import request from 'supertest';
import { Redis } from 'ioredis';

type RateLimitModule = typeof import('../src/middleware/rateLimit.middleware.js');

// ============================================================================
// Minimal RESP server
// ============================================================================

interface FakeRedis {
  url: string;
  port: number;
  commands: string[];
  close: () => Promise<void>;
}

function encode(value: unknown): string {
  if (value === null || value === undefined) return '$-1\r\n';
  if (typeof value === 'number') return `:${value}\r\n`;
  if (Array.isArray(value)) return `*${value.length}\r\n${value.map(encode).join('')}`;
  const s = String(value);
  return `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
}

function parseCommands(buffer: Buffer): { commands: string[][]; rest: Buffer } {
  const commands: string[][] = [];
  let offset = 0;
  const readLine = (from: number): { line: string; next: number } | null => {
    const end = buffer.indexOf('\r\n', from);
    if (end === -1) return null;
    return { line: buffer.subarray(from, end).toString(), next: end + 2 };
  };
  while (offset < buffer.length) {
    const start = offset;
    const header = readLine(offset);
    if (!header || !header.line.startsWith('*')) break;
    const count = Number(header.line.slice(1));
    let cursor = header.next;
    const args: string[] = [];
    let complete = true;
    for (let i = 0; i < count; i++) {
      const len = readLine(cursor);
      if (!len) { complete = false; break; }
      const size = Number(len.line.slice(1));
      if (buffer.length < len.next + size + 2) { complete = false; break; }
      args.push(buffer.subarray(len.next, len.next + size).toString());
      cursor = len.next + size + 2;
    }
    if (!complete) { offset = start; break; }
    commands.push(args);
    offset = cursor;
  }
  return { commands, rest: buffer.subarray(offset) };
}

async function startFakeRedis(): Promise<FakeRedis> {
  const scripts = new Map<string, 'increment' | 'get'>();
  const data = new Map<string, { hits: number; expiresAt: number }>();
  const commands: string[] = [];
  const sockets = new Set<net.Socket>();

  const handle = (args: string[]): string => {
    const [rawName, ...rest] = args;
    const name = (rawName ?? '').toUpperCase();
    commands.push(name);
    const now = Date.now();
    switch (name) {
      case 'PING':
        return '+PONG\r\n';
      case 'INFO':
        return encode('# Server\r\nredis_version:7.2.0\r\nloading:0\r\n');
      case 'CLIENT':
      case 'SELECT':
        return '+OK\r\n';
      case 'QUIT':
        return '+OK\r\n';
      case 'SCRIPT': {
        const script = rest[1] ?? '';
        const sha = createHash('sha1').update(script).digest('hex');
        scripts.set(sha, script.includes('INCR') ? 'increment' : 'get');
        return encode(sha);
      }
      case 'EVALSHA': {
        const [sha, , key = '', windowArg] = rest;
        const kind = sha ? scripts.get(sha) : undefined;
        if (!kind) return '-NOSCRIPT No matching script. Please use EVAL.\r\n';
        const entry = data.get(key);
        const live = entry && entry.expiresAt > now ? entry : undefined;
        if (kind === 'increment') {
          const windowMs = Number(windowArg);
          if (!live) {
            data.set(key, { hits: 1, expiresAt: now + windowMs });
            return encode([1, windowMs]);
          }
          live.hits += 1;
          return encode([live.hits, live.expiresAt - now]);
        }
        return live ? encode([String(live.hits), live.expiresAt - now]) : encode([null, -2]);
      }
      case 'DECR': {
        const live = data.get(rest[0] ?? '');
        if (live) live.hits -= 1;
        return encode(live?.hits ?? -1);
      }
      case 'DEL':
        return encode(data.delete(rest[0] ?? '') ? 1 : 0);
      default:
        return `-ERR unknown command '${name}'\r\n`;
    }
  };

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      const { commands: parsed, rest } = parseCommands(pending);
      pending = Buffer.from(rest);
      for (const args of parsed) {
        socket.write(handle(args));
        if ((args[0] ?? '').toUpperCase() === 'QUIT') socket.end();
      }
    });
    socket.on('error', () => undefined);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;

  return {
    url: `redis://127.0.0.1:${port}`,
    port,
    commands,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

async function getClosedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

// ============================================================================
// Module loading helpers
// ============================================================================

const originalEnv = { NODE_ENV: process.env.NODE_ENV, REDIS_URL: process.env.REDIS_URL };
const loadedModules: RateLimitModule[] = [];
const fakeServers: FakeRedis[] = [];

async function loadRateLimit(nodeEnv: string, redisUrl?: string): Promise<RateLimitModule> {
  process.env.NODE_ENV = nodeEnv;
  if (redisUrl === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = redisUrl;
  vi.resetModules();
  const mod = await import('../src/middleware/rateLimit.middleware.js');
  loadedModules.push(mod);
  return mod;
}

function appWith(limiter: RequestHandler): Express {
  const app = express();
  app.post('/limited', limiter, (_req, res) => {
    res.json({ success: true });
  });
  return app;
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(async () => {
  await Promise.all(loadedModules.splice(0).map((m) => m.closeRateLimitStore()));
  await Promise.all(fakeServers.splice(0).map((s) => s.close()));
  process.env.NODE_ENV = originalEnv.NODE_ENV;
  if (originalEnv.REDIS_URL === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = originalEnv.REDIS_URL;
  vi.restoreAllMocks();
});

// ============================================================================
// Tests
// ============================================================================

describe('resolveStoreConfig', () => {
  it('applies production and development store rules', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { resolveStoreConfig } = await loadRateLimit('development');

    expect(resolveStoreConfig('production', undefined).kind).toBe('misconfigured');
    expect(resolveStoreConfig('production', '   ').kind).toBe('misconfigured');
    expect(resolveStoreConfig('production', 'redis://default:pw@host:6379').kind).toBe('misconfigured');
    expect(resolveStoreConfig('production', 'https://host').kind).toBe('misconfigured');
    expect(resolveStoreConfig('production', 'not a url').kind).toBe('misconfigured');
    expect(resolveStoreConfig('production', 'rediss://default:pw@host:6379').kind).toBe('redis');

    expect(resolveStoreConfig('development', undefined).kind).toBe('memory');
    expect(resolveStoreConfig('development', 'redis://127.0.0.1:6379').kind).toBe('redis');
    expect(resolveStoreConfig('development', 'rediss://host:6379').kind).toBe('redis');
  });

  it('never includes credentials in the reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { resolveStoreConfig } = await loadRateLimit('development');
    const result = resolveStoreConfig('production', 'redis://default:TopSecret99@host:6379');
    expect(result.kind).toBe('misconfigured');
    expect(result.reason).not.toContain('TopSecret99');
  });
});

describe('production fail-closed', () => {
  it('rejects rate-limited requests with 503 when REDIS_URL is missing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mod = await loadRateLimit('production');

    const res = await request(appWith(mod.loginRateLimiter)).post('/limited');
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('30');
    expect(res.body.success).toBe(false);

    for (const limiter of [mod.refreshRateLimiter, mod.apiRateLimiter, mod.publicMenuRateLimiter, mod.publicQRRateLimiter]) {
      expect((await request(appWith(limiter)).post('/limited')).status).toBe(503);
    }

    expect(await mod.checkRateLimitStore()).toEqual({ store: 'misconfigured', status: 'misconfigured' });
    expect(errors.mock.calls.flat().join(' ')).toContain('MISCONFIGURED');
  });

  it('rejects non-TLS redis:// in production', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = await startFakeRedis();
    fakeServers.push(fake);
    const mod = await loadRateLimit('production', fake.url);

    expect((await request(appWith(mod.loginRateLimiter)).post('/limited')).status).toBe(503);
    expect(fake.commands).toHaveLength(0);
  });

  it('rejects with 503 within a bounded time when Redis is unreachable, without logging credentials', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const port = await getClosedPort();
    const mod = await loadRateLimit('production', `rediss://default:S3cretPass@127.0.0.1:${port}`);

    const started = Date.now();
    const res = await request(appWith(mod.loginRateLimiter)).post('/limited');
    const elapsed = Date.now() - started;

    expect(res.status).toBe(503);
    expect(elapsed).toBeLessThan(8_000);
    expect((await mod.checkRateLimitStore()).status).toBe('unavailable');

    const logged = errors.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
    expect(logged).not.toContain('S3cretPass');
  });
});

describe('Redis-backed limiting', () => {
  it('allows the configured number of login attempts, then returns 429', async () => {
    const fake = await startFakeRedis();
    fakeServers.push(fake);
    const mod = await loadRateLimit('development', fake.url);
    const app = appWith(mod.loginRateLimiter);

    for (let i = 0; i < 5; i++) {
      expect((await request(app).post('/limited')).status).toBe(200);
    }
    const blocked = await request(app).post('/limited');
    expect(blocked.status).toBe(429);
    expect(fake.commands).toContain('SCRIPT');
    expect(fake.commands).toContain('EVALSHA');
    expect(await mod.checkRateLimitStore()).toMatchObject({ store: 'redis', status: 'ok' });
  });

  it('shares counters across two independent instances', async () => {
    const fake = await startFakeRedis();
    fakeServers.push(fake);
    const instanceA = await loadRateLimit('development', fake.url);
    const instanceB = await loadRateLimit('development', fake.url);
    expect(instanceA).not.toBe(instanceB);

    const appA = appWith(instanceA.loginRateLimiter);
    const appB = appWith(instanceB.loginRateLimiter);

    expect((await request(appA).post('/limited')).status).toBe(200);
    expect((await request(appB).post('/limited')).status).toBe(200);
    expect((await request(appA).post('/limited')).status).toBe(200);
    expect((await request(appB).post('/limited')).status).toBe(200);
    expect((await request(appA).post('/limited')).status).toBe(200);
    // 6th attempt overall, on the other instance
    expect((await request(appB).post('/limited')).status).toBe(429);
  });

  it('fails closed when Redis goes down after successful use', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = await startFakeRedis();
    const mod = await loadRateLimit('development', fake.url);
    const app = appWith(mod.apiRateLimiter);

    expect((await request(app).post('/limited')).status).toBe(200);
    await fake.close();

    const res = await request(app).post('/limited');
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
  });
});

describe('development fallback', () => {
  it('uses the in-memory store when REDIS_URL is absent outside production', async () => {
    const mod = await loadRateLimit('development');
    const app = appWith(mod.loginRateLimiter);

    for (let i = 0; i < 5; i++) {
      expect((await request(app).post('/limited')).status).toBe(200);
    }
    expect((await request(app).post('/limited')).status).toBe(429);
    expect(await mod.checkRateLimitStore()).toEqual({ store: 'memory', status: 'ok' });
  });
});

describe('Upstash compatibility', () => {
  it('ioredis enables TLS for rediss:// URLs', () => {
    const client = new Redis('rediss://default:placeholder@example.upstash.io:6379', {
      lazyConnect: true,
    });
    expect(client.options.tls).toBeTruthy();
    expect(client.options.host).toBe('example.upstash.io');
    client.disconnect();

    const plain = new Redis('redis://127.0.0.1:6379', { lazyConnect: true });
    expect(plain.options.tls).toBeFalsy();
    plain.disconnect();
  });
});
