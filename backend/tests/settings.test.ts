/**
 * Optional settings may be typed in lowercase in a hosting dashboard. DB-free.
 */

import { describe, it, expect } from 'vitest';
import { readSetting } from '../src/config/settings.js';

describe('readSetting', () => {
  it('reads the exact name first', () => {
    expect(readSetting('DEMO_ENABLED', { DEMO_ENABLED: 'true', demo_enabled: 'false' })).toBe('true');
  });

  it('falls back to the lowercase name', () => {
    expect(readSetting('DEMO_ENABLED', { demo_enabled: 'true' })).toBe('true');
    expect(readSetting('MAIL_FROM', { mail_from: 'Team RestroFlow <a@b.co>' })).toBe('Team RestroFlow <a@b.co>');
  });

  it('strips spaces and one pair of pasted quotes', () => {
    expect(readSetting('MAIL_FROM', { MAIL_FROM: '  "Team RestroFlow <a@b.co>"  ' })).toBe('Team RestroFlow <a@b.co>');
    expect(readSetting('CRON_SECRET', { CRON_SECRET: "'abc'" })).toBe('abc');
  });

  it('is empty when missing', () => {
    expect(readSetting('CRON_SECRET', {})).toBe('');
  });
});
