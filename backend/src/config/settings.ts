/**
 * Read an optional RestroFlow setting from the environment.
 *
 * - Accepts the exact name (MAIL_FROM) or its lowercase form (mail_from).
 *   Environment variables are case-sensitive on Linux (Vercel), and a
 *   lowercase name typed into a hosting dashboard is an easy mistake.
 * - Strips whitespace and one pair of surrounding quotes, which dashboards
 *   keep literally when a value is pasted from a .env file.
 */
export function readSetting(name: string, env: Record<string, string | undefined> = process.env): string {
  const raw = env[name] ?? env[name.toLowerCase()] ?? '';
  return raw.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
}
