/**
 * Menu photo reading with an AI vision model.
 *
 * Provider is chosen from the environment (secrets stay server-side):
 *   GEMINI_API_KEY  -> Google Gemini (has a free tier)   [preferred if both set]
 *   OPENAI_API_KEY  -> OpenAI
 *   MENU_AI_MODEL   -> optional model override for the chosen provider
 *
 * The model only returns data; nothing is saved until the admin reviews it.
 */

import { AppError } from '../../middleware/errorHandler.js';

export interface RawMenuItem {
  name: string;
  description?: string | null;
  price?: number | string | null;
  category?: string | null;
  foodType?: string | null;
}

export interface MenuImage {
  mimeType: string;
  /** base64 without the data: prefix */
  data: string;
}

const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const AI_TIMEOUT_MS = 50_000;

const PROMPT = `You are reading a photo of a restaurant menu. Extract every dish that has a price.
Return JSON: {"items":[{"name","description","price","category","foodType"}]}.
Rules:
- name: the dish name exactly as printed (fix obvious OCR noise, keep the language).
- description: short description printed under the dish, or null.
- price: the number only (no currency symbol). If a dish lists several prices (e.g. half/full, small/large),
  create one item per size and add the size to the name, e.g. "Paneer Tikka (Half)".
- category: the section heading the dish appears under (e.g. "Starters", "Main Course"), or null.
- foodType: "VEG" or "NON_VEG" when the menu shows it (green/red mark, "veg", "chicken", "mutton", "egg", "fish"...),
  otherwise null. Egg dishes are NON_VEG.
- Skip headings, taxes, notes, phone numbers and items without a price.
- Do not invent dishes or prices.`;

const ITEM_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: ['string', 'null'] },
          price: { type: ['number', 'null'] },
          category: { type: ['string', 'null'] },
          // "VEG", "NON_VEG" or null (normalized server-side)
          foodType: { type: ['string', 'null'] },
        },
        required: ['name', 'description', 'price', 'category', 'foodType'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
} as const;

/**
 * Read a key from the environment. Hosting dashboards (e.g. Vercel) keep quotes
 * literally, so a value pasted as "AQ.xxx" from a .env file would be rejected by
 * the provider. Strip whitespace and one pair of surrounding quotes.
 */
function envKey(name: 'GEMINI_API_KEY' | 'OPENAI_API_KEY'): string {
  return (process.env[name] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
}

export function menuAiProvider(): 'gemini' | 'openai' | null {
  if (envKey('GEMINI_API_KEY')) return 'gemini';
  if (envKey('OPENAI_API_KEY')) return 'openai';
  return null;
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs = AI_TIMEOUT_MS): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      // Never forward provider error bodies (may echo request data); log status and error code only.
      const code = /"status"\s*:\s*"([A-Z_]+)"/.exec(text)?.[1] ?? '';
      console.error(`[menu-import] AI provider HTTP ${res.status} ${code}`);
      if (res.status === 400 && /thinking/i.test(text)) {
        throw Object.assign(new AppError('The menu reading service could not process this photo. Please try again.', 400), { thinkingRejected: true });
      }
      if (res.status === 503 || code === 'UNAVAILABLE') throw new AppError('The menu reading service is busy right now. Please try again in a minute.', 502);
      if (res.status === 429) throw new AppError('The menu reading service is busy or over its quota. Please try again in a minute.', 503);
      if (res.status === 401 || res.status === 403) throw new AppError('The menu reading service rejected the API key. Check the server configuration.', 503);
      if (res.status === 400 && /api[_ ]?key/i.test(text)) throw new AppError('The menu reading service rejected the API key. Check the server configuration.', 503);
      if (res.status === 404) throw new AppError('The configured menu reading model is not available. Check MENU_AI_MODEL in the server configuration.', 503);
      throw new AppError('The menu reading service could not process this photo. Please try again.', 502);
    }
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as { name?: string }).name === 'AbortError') {
      throw new AppError('Reading the menu took too long. Try a closer photo of one page.', 504);
    }
    throw new AppError('Could not reach the menu reading service. Please try again.', 502);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Models sometimes end the answer without the final brackets (seen with
 * Gemini: finishReason STOP but no closing "]}"). Drop a dangling partial
 * value and close whatever arrays/objects are still open.
 */
export function closeTruncatedJson(text: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let lastSafe = 0; // index just after the last complete value/closer
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
    else if (ch === '}' || ch === ']') { stack.pop(); lastSafe = i + 1; }
    else if (ch === ',') lastSafe = i;
  }
  if (!inString && stack.length === 0) return text;
  // Cut back to the last complete element, then rebuild the closers for that point.
  const head = text.slice(0, lastSafe).replace(/,\s*$/, '');
  const closers: string[] = [];
  inString = false;
  escaped = false;
  for (const ch of head) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') closers.push(ch === '{' ? '}' : ']');
    else if (ch === '}' || ch === ']') closers.pop();
  }
  return head + closers.reverse().join('');
}

/** Accepts {"items":[{...}]} or the compact {"s":[{"c":section,"i":[[name,price,veg,desc]]}]}. */
function parseItems(text: string | undefined): RawMenuItem[] {
  if (!text) return [];
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  let parsed: { items?: unknown; s?: unknown };
  try {
    parsed = JSON.parse(cleaned) as typeof parsed;
  } catch {
    try {
      parsed = JSON.parse(closeTruncatedJson(cleaned)) as typeof parsed;
    } catch {
      throw new AppError('The menu reading service returned an unreadable answer. Please try again.', 502);
    }
  }
  if (Array.isArray(parsed.items)) return parsed.items as RawMenuItem[];
  if (!Array.isArray(parsed.s)) return [];
  const out: RawMenuItem[] = [];
  for (const section of parsed.s as Array<{ c?: unknown; i?: unknown }>) {
    const category = typeof section?.c === 'string' && section.c.trim() ? section.c.trim() : null;
    if (!Array.isArray(section?.i)) continue;
    for (const row of section.i as unknown[]) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[0].trim()) continue;
      const mark = typeof row[2] === 'string' ? row[2].trim().toUpperCase() : '';
      const description = typeof row[3] === 'string' && row[3].trim() ? row[3].trim() : null;
      out.push({
        name: row[0].trim(),
        price: typeof row[1] === 'number' || typeof row[1] === 'string' ? row[1] : null,
        category,
        foodType: mark.startsWith('V') ? 'VEG' : mark.startsWith('N') ? 'NON_VEG' : null,
        description,
      });
    }
  }
  return out;
}

/**
 * Gemini gets a compact answer format (one short row per dish, grouped by
 * section) and low "thinking". On a dense 2-column menu (~70 dishes) this took
 * ~19 s instead of ~60 s with the same dishes found; the long format plus
 * default thinking ran past the time limit.
 */
const COMPACT_PROMPT = `You are reading a photo of a restaurant menu. Extract every dish that has a price.
Return JSON exactly like {"s":[{"c":"SECTION","i":[["Dish name",price,"V","short description"]]}]}.
- One object per section heading ("c"); "i" holds one row per dish: [name, price, veg mark, description].
- name: exactly as printed (fix obvious OCR noise, keep the language).
- price: number only. If a dish has several prices (half/full, small/large), write one row per size
  and add the size to the name, e.g. "Paneer Tikka (Half)".
- veg mark: "V" for veg, "N" for non-veg (chicken, mutton, egg, fish, prawn...), "-" if the menu does not show it.
- description: only if printed under the dish, otherwise "".
- Skip headings, taxes, notes, phone numbers and items without a price. Do not invent dishes or prices.`;

type GeminiResponse = { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };

function thinkingFor(model: string): Record<string, unknown> {
  // Gemini 2.5 uses a token budget; newer models use a level.
  return /2\.5/.test(model) ? { thinkingBudget: model.includes('pro') ? 128 : 0 } : { thinkingLevel: 'low' };
}

async function extractWithGemini(image: MenuImage): Promise<RawMenuItem[]> {
  const model = process.env.MENU_AI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const headers = { 'x-goog-api-key': envKey('GEMINI_API_KEY') };
  const body = (thinking: boolean) => ({
    contents: [{ role: 'user', parts: [{ text: COMPACT_PROMPT }, { inlineData: { mimeType: image.mimeType, data: image.data } }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 16_384, ...(thinking ? { thinkingConfig: thinkingFor(model) } : {}) },
  });
  const started = Date.now();
  let response: GeminiResponse;
  try {
    response = (await postJson(url, headers, body(true), AI_TIMEOUT_MS)) as GeminiResponse;
  } catch (error) {
    const retryable = error instanceof AppError && (error.statusCode === 502 || error.statusCode === 400);
    const left = AI_TIMEOUT_MS - (Date.now() - started);
    // Overloaded (5xx) or a model that rejects the thinking setting: one quick retry if time allows.
    if (!retryable || left < 15_000) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    response = (await postJson(url, headers, body(!(error as AppError & { thinkingRejected?: boolean }).thinkingRejected), left)) as GeminiResponse;
  }
  const text = response.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
  return parseItems(text);
}

async function extractWithOpenAI(image: MenuImage): Promise<RawMenuItem[]> {
  const model = process.env.MENU_AI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  const response = (await postJson('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${envKey('OPENAI_API_KEY')}` }, {
    model,
    temperature: 0,
    response_format: { type: 'json_schema', json_schema: { name: 'menu', strict: true, schema: ITEM_SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: PROMPT },
        { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}`, detail: 'high' } },
      ],
    }],
  })) as { choices?: Array<{ message?: { content?: string } }> };
  return parseItems(response.choices?.[0]?.message?.content);
}

export async function extractMenuItemsFromImage(image: MenuImage): Promise<RawMenuItem[]> {
  const provider = menuAiProvider();
  if (!provider) {
    throw new AppError('Menu photo import is not set up yet. Ask the administrator to add GEMINI_API_KEY (or OPENAI_API_KEY) to the server settings.', 503);
  }
  return provider === 'gemini' ? extractWithGemini(image) : extractWithOpenAI(image);
}
