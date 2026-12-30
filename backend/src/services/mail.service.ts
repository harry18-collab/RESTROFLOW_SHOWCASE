/**
 * Outgoing email (welcome / set-password and password reset links).
 *
 * Settings (server-side only, never sent to the browser):
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM
 *   e.g. Gmail: smtp.gmail.com, 465, the Gmail address, a 16-character app password,
 *        "RestroFlow <address@gmail.com>"
 *   MAIL_TRANSPORT (optional): smtp (default when SMTP_HOST is set) | memory (tests) |
 *        file (local testing: writes each email as JSON into MAIL_FILE_DIR)
 *
 * Switching provider (e.g. to Resend's SMTP) is a settings change only.
 */

import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { readSetting } from '../config/settings.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export class MailNotConfiguredError extends Error {
  constructor() {
    super('Email sending is not set up (SMTP settings are missing).');
  }
}

/** Exact or lowercase name, quotes and whitespace stripped (see config/settings.ts). */
const setting = (name: string) => readSetting(name);

type TransportKind = 'smtp' | 'memory' | 'file' | 'none';

function transportKind(): TransportKind {
  const explicit = setting('MAIL_TRANSPORT').toLowerCase();
  if (explicit === 'smtp' || explicit === 'memory' || explicit === 'file') return explicit;
  if (process.env.NODE_ENV === 'test') return 'memory';
  return setting('SMTP_HOST') ? 'smtp' : 'none';
}

/** Emails captured in memory (MAIL_TRANSPORT=memory, the default in tests). */
export const sentMail: MailMessage[] = [];

let smtp: { key: string; transporter: Transporter } | null = null;

function smtpTransporter(): Transporter {
  const host = setting('SMTP_HOST');
  const user = setting('SMTP_USER');
  let pass = setting('SMTP_PASS');
  if (!host || !user || !pass) throw new MailNotConfiguredError();
  // Google shows app passwords in groups of four ("abcd efgh ijkl mnop").
  if (/gmail\.com$/i.test(host)) pass = pass.replace(/\s+/g, '');
  const port = Number(setting('SMTP_PORT') || '465');
  const key = `${host}|${port}|${user}`;
  if (!smtp || smtp.key !== key) {
    smtp = {
      key,
      transporter: nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      }),
    };
  }
  return smtp.transporter;
}

export function isMailConfigured(): boolean {
  const kind = transportKind();
  if (kind !== 'smtp') return kind !== 'none';
  return Boolean(setting('SMTP_HOST') && setting('SMTP_USER') && setting('SMTP_PASS'));
}

function fromAddress(): string {
  return setting('MAIL_FROM') || (setting('SMTP_USER') ? `RestroFlow <${setting('SMTP_USER')}>` : 'RestroFlow <no-reply@restroflow.local>');
}

/**
 * Send one email. Throws MailNotConfiguredError when no transport is set up,
 * or an Error with a short, credential-free message when sending fails.
 */
export async function sendMail(message: MailMessage): Promise<void> {
  const kind = transportKind();
  if (kind === 'none') throw new MailNotConfiguredError();
  if (kind === 'memory') {
    sentMail.push({ ...message });
    return;
  }
  if (kind === 'file') {
    const dir = setting('MAIL_FILE_DIR') || path.join(process.cwd(), '.mail-outbox');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
    fs.writeFileSync(file, JSON.stringify({ from: fromAddress(), ...message }, null, 2));
    return;
  }
  try {
    await smtpTransporter().sendMail({ from: fromAddress(), to: message.to, subject: message.subject, text: message.text, html: message.html });
  } catch (error) {
    if (error instanceof MailNotConfiguredError) throw error;
    // Log the SMTP error code only (messages can echo account details).
    const code = (error as { code?: string; responseCode?: number }).code ?? '';
    const responseCode = (error as { responseCode?: number }).responseCode ?? '';
    console.error(`[mail] SMTP send failed ${code} ${responseCode}`.trim());
    throw new Error(code === 'EAUTH' ? 'The email account rejected the login (check SMTP_USER / SMTP_PASS).' : 'The email could not be sent.');
  }
}

// ============================================================================
// TEMPLATES
// ============================================================================

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function layout(title: string, bodyHtml: string, buttonLabel: string, link: string, footnote: string): string {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f6f4;font-family:Arial,Helvetica,sans-serif;color:#13261f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #dbe5df;border-radius:12px">
<tr><td style="padding:22px 28px;border-bottom:1px solid #e6eee9;font-size:18px;font-weight:bold;color:#08745c">RestroFlow</td></tr>
<tr><td style="padding:26px 28px;font-size:15px;line-height:1.6">
<h1 style="margin:0 0 14px;font-size:21px;color:#13261f">${escapeHtml(title)}</h1>
${bodyHtml}
<p style="margin:26px 0"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 22px;background:#08745c;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold">${escapeHtml(buttonLabel)}</a></p>
<p style="margin:0 0 6px;font-size:13px;color:#5b6f66">If the button does not work, copy this link into your browser:</p>
<p style="margin:0;font-size:12px;word-break:break-all;color:#08745c">${escapeHtml(link)}</p>
<p style="margin:22px 0 0;font-size:13px;color:#5b6f66">${escapeHtml(footnote)}</p>
</td></tr></table></td></tr></table></body></html>`;
}

export function welcomeEmail(input: { to: string; ownerName: string; restaurantName: string; link: string; loginUrl: string; hours: number }): MailMessage {
  const subject = `Welcome to RestroFlow, ${input.restaurantName} is ready`;
  const text = [
    `Hi ${input.ownerName},`,
    '',
    'Thank you for joining RestroFlow!',
    `Your restaurant "${input.restaurantName}" has been set up.`,
    '',
    `Set your password here (the link works once and expires in ${input.hours} hours):`,
    input.link,
    '',
    `After that, sign in at ${input.loginUrl} with ${input.to}.`,
    '',
    'If you were not expecting this email, you can ignore it.',
    '',
    'Team RestroFlow',
  ].join('\n');
  const html = layout(
    'Thank you for joining RestroFlow!',
    `<p style="margin:0 0 12px">Hi ${escapeHtml(input.ownerName)},</p>
<p style="margin:0 0 12px">Your restaurant <strong>${escapeHtml(input.restaurantName)}</strong> has been set up. Choose a password to start using your admin portal.</p>
<p style="margin:0">After that, sign in at <a href="${escapeHtml(input.loginUrl)}" style="color:#08745c">${escapeHtml(input.loginUrl)}</a> with <strong>${escapeHtml(input.to)}</strong>.</p>`,
    'Set your password',
    input.link,
    `This link works once and expires in ${input.hours} hours. If you were not expecting this email, you can ignore it.`
  );
  return { to: input.to, subject, text, html };
}

export function platformInviteEmail(input: { to: string; name: string; link: string; loginUrl: string; hours: number }): MailMessage {
  const text = [
    `Hi ${input.name},`,
    '',
    'You are the RestroFlow platform owner. From your owner page you can add restaurants and send their welcome emails.',
    '',
    `Set your password here (the link works once and expires in ${input.hours} hours):`,
    input.link,
    '',
    `Then sign in at ${input.loginUrl}.`,
  ].join('\n');
  const html = layout(
    'Your RestroFlow owner account',
    `<p style="margin:0 0 12px">Hi ${escapeHtml(input.name)},</p>
<p style="margin:0">You are the RestroFlow platform owner. From your owner page you can add restaurants and send their welcome emails. Then sign in at <a href="${escapeHtml(input.loginUrl)}" style="color:#08745c">${escapeHtml(input.loginUrl)}</a>.</p>`,
    'Set your password',
    input.link,
    `This link works once and expires in ${input.hours} hours.`
  );
  return { to: input.to, subject: 'Your RestroFlow owner account', text, html };
}

export function resetEmail(input: { to: string; name: string; link: string; minutes: number }): MailMessage {
  const text = [
    `Hi ${input.name},`,
    '',
    'We received a request to reset your RestroFlow password.',
    `Choose a new password here (the link works once and expires in ${input.minutes} minutes):`,
    input.link,
    '',
    'If you did not ask for this, ignore this email. Your password stays the same.',
  ].join('\n');
  const html = layout(
    'Reset your password',
    `<p style="margin:0 0 12px">Hi ${escapeHtml(input.name)},</p>
<p style="margin:0">We received a request to reset your RestroFlow password.</p>`,
    'Choose a new password',
    input.link,
    `This link works once and expires in ${input.minutes} minutes. If you did not ask for this, ignore this email. Your password stays the same.`
  );
  return { to: input.to, subject: 'Reset your RestroFlow password', text, html };
}
