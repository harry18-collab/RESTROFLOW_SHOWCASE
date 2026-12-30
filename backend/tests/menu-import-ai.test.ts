/**
 * Menu photo AI adapters with fetch mocked (no network, no real key).
 * DB-free.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { extractMenuItemsFromImage, menuAiProvider } from '../src/modules/menu-import/menu-import.ai.js';

const IMAGE = { mimeType: 'image/jpeg', data: 'QUJD' };
const ITEMS = { items: [{ name: 'Veg Biryani', description: null, price: 180, category: 'Rice', foodType: 'VEG' }] };

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('menu photo AI adapters', () => {
  it('is disabled without a key', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY', '');
    expect(menuAiProvider()).toBeNull();
    await expect(extractMenuItemsFromImage(IMAGE)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('calls Gemini with the image and a JSON schema, and parses the answer', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('MENU_AI_MODEL', '');
    const fetchFn = mockFetch(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(ITEMS) }] } }] });
    expect(await extractMenuItemsFromImage(IMAGE)).toEqual(ITEMS.items);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('generativelanguage.googleapis.com/v1beta/models/');
    expect(url).not.toContain('test-key'); // key is sent in a header, never in the URL
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
    const body = JSON.parse(String(init.body));
    expect(body.contents[0].parts[1].inlineData).toEqual(IMAGE);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
  });

  it('strips quotes and spaces pasted around the key (e.g. copied from .env into Vercel)', async () => {
    vi.stubEnv('GEMINI_API_KEY', '  "test-key"  ');
    const fetchFn = mockFetch(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(ITEMS) }] } }] });
    await extractMenuItemsFromImage(IMAGE);
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
  });

  it('calls OpenAI when only OPENAI_API_KEY is set', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test');
    const fetchFn = mockFetch(200, { choices: [{ message: { content: JSON.stringify(ITEMS) } }] });
    expect(await extractMenuItemsFromImage(IMAGE)).toEqual(ITEMS.items);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const body = JSON.parse(String(init.body));
    expect(body.messages[0].content[1].image_url.url).toBe('data:image/jpeg;base64,QUJD');
    expect(body.response_format.type).toBe('json_schema');
  });

  it('maps provider failures to clear errors without leaking the response', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    mockFetch(429, 'quota exceeded for key test-key');
    await expect(extractMenuItemsFromImage(IMAGE)).rejects.toMatchObject({ statusCode: 503, message: expect.stringMatching(/busy|quota/i) });
    mockFetch(403, 'bad key');
    await expect(extractMenuItemsFromImage(IMAGE)).rejects.toMatchObject({ statusCode: 503, message: expect.stringMatching(/API key/) });
    mockFetch(400, '{"error":{"message":"API key not valid. Please pass a valid API key."}}');
    await expect(extractMenuItemsFromImage(IMAGE)).rejects.toMatchObject({ statusCode: 503, message: expect.stringMatching(/API key/) });
    mockFetch(404, 'model not found');
    await expect(extractMenuItemsFromImage(IMAGE)).rejects.toMatchObject({ statusCode: 503, message: expect.stringMatching(/MENU_AI_MODEL/) });
    mockFetch(200, { candidates: [{ content: { parts: [{ text: 'not json' }] } }] });
    await expect(extractMenuItemsFromImage(IMAGE)).rejects.toMatchObject({ statusCode: 502 });
    mockFetch(200, { candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(ITEMS) + '\n```' }] } }] });
    expect(await extractMenuItemsFromImage(IMAGE)).toEqual(ITEMS.items);
  });

  it('asks Gemini for the compact format with low thinking and parses it', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('MENU_AI_MODEL', '');
    const compact = { s: [{ c: 'Rice', i: [['Veg Biryani', 180, 'V', ''], ['Egg Biryani', '200', 'N', 'with raita']] }, { c: '', i: [['Lassi', 60, '-', '']] }] };
    const fetchFn = mockFetch(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(compact) }] } }] });
    expect(await extractMenuItemsFromImage(IMAGE)).toEqual([
      { name: 'Veg Biryani', price: 180, category: 'Rice', foodType: 'VEG', description: null },
      { name: 'Egg Biryani', price: '200', category: 'Rice', foodType: 'NON_VEG', description: 'with raita' },
      { name: 'Lassi', price: 60, category: null, foodType: null, description: null },
    ]);
    const body = JSON.parse(String((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect(body.generationConfig.responseJsonSchema).toBeUndefined();
  });

  it('recovers an answer that is missing its closing brackets', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    // Real Gemini reply ended like this (finishReason STOP, no closing "]}").
    const text = '{"s":[{"c":"Rice","i":[["Veg Biryani",240,"-",""],["Chicken Dum Biryani",370,"-",""]]}';
    mockFetch(200, { candidates: [{ content: { parts: [{ text }] } }] });
    expect((await extractMenuItemsFromImage(IMAGE)).map((i) => i.name)).toEqual(['Veg Biryani', 'Chicken Dum Biryani']);
    // Cut mid-row: the partial row is dropped, complete rows are kept.
    mockFetch(200, { candidates: [{ content: { parts: [{ text: '{"s":[{"c":"Rice","i":[["Veg Biryani",240,"-",""],["Chicken Du' }] } }] });
    expect((await extractMenuItemsFromImage(IMAGE)).map((i) => i.name)).toEqual(['Veg Biryani']);
  });

  it('retries once when Gemini is busy', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const ok = { candidates: [{ content: { parts: [{ text: JSON.stringify(ITEMS) }] } }] };
    const fn = vi.fn()
      .mockResolvedValueOnce(new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(ok), { status: 200 }));
    vi.stubGlobal('fetch', fn);
    expect(await extractMenuItemsFromImage(IMAGE)).toEqual(ITEMS.items);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
