/**
 * Vite plugin: generates the light theme from the app's own (dark) CSS.
 *
 * For every rule in src/**\/*.css that sets a colour, it appends the same rule
 * scoped to `html[data-theme="light"]` with each colour converted:
 * lightness is flipped in OKLab (dark backgrounds become light, light text
 * becomes dark) while hue is kept and saturation is softened a little.
 * Shadows are left alone. Hand-tuned overrides live in src/styles/light-theme.css.
 *
 * Because it runs on every build/dev transform, the light theme always matches
 * the current styles; nothing generated is committed.
 */
import postcss from 'postcss'
import type { Plugin } from 'vite'

// ── colour maths (sRGB <-> OKLab) ───────────────────────────────────────────
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(v / 255)) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return rgb.map((v) => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, v))))) * 255)) as [number, number, number]
}

/** Map a dark-theme colour to its light-theme counterpart. */
export function lightColor(r: number, g: number, b: number): [number, number, number] {
  const [L, A, B] = rgbToOklab(r, g, b)
  if (L < 0.35) {
    // Dark surfaces (page, cards, inputs) -> near-white with only a faint tint.
    return oklabToRgb(0.99 - 0.3 * L, A * 0.3, B * 0.3)
  }
  // Text, borders and accents -> dark enough to read on white.
  // 0.35 -> 0.62, 0.69 (muted text) -> ~0.39, 1.0 (white text) -> 0.17.
  const L2 = 0.62 - (L - 0.35) * 0.69
  // Keep hue; soften chroma (calmer, less "flaming" colours).
  return oklabToRgb(L2, A * 0.82, B * 0.82)
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0')

function parseHex(h: string): [number, number, number, number] | null {
  let x = h.slice(1)
  if (x.length === 3 || x.length === 4) x = x.split('').map((c) => c + c).join('')
  if (x.length !== 6 && x.length !== 8) return null
  const n = [0, 2, 4, 6].map((i) => (i < x.length ? parseInt(x.slice(i, i + 2), 16) : 255))
  return n.some(Number.isNaN) ? null : (n as [number, number, number, number])
}

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+%?)\s*)?\)/g

/**
 * What a colour is used for decides whether it still needs flipping. Parts of
 * the original design were already light (light surfaces, dark text); flipping
 * those again made dark blocks and invisible text in the light theme.
 *   surface (backgrounds, borders): already light (L ≥ 0.8) → keep
 *   ink (text, icons):              already dark  (L ≤ 0.42) → keep
 */
export type ColorRole = 'surface' | 'ink' | 'any'

export function roleForProp(prop: string): ColorRole {
  if (/^(color|fill|stroke|caret-color|-webkit-text-fill-color|text-decoration-color|accent-color)$/.test(prop)) return 'ink'
  if (/^(background|background-color|background-image|border|border-(top|right|bottom|left)(-color)?|border-color|outline|outline-color)$/.test(prop)) return 'surface'
  return 'any'
}

function alreadyLight(r: number, g: number, b: number, role: ColorRole): boolean {
  const [L] = rgbToOklab(r, g, b)
  return (role === 'surface' && L >= 0.8) || (role === 'ink' && L <= 0.42)
}

/** Convert every hex/rgb(a) colour inside a CSS value. Returns null when nothing changed. */
export function convertValue(value: string, role: ColorRole = 'any'): string | null {
  let changed = false
  const out = value.replace(COLOR_RE, (match, r, g, b, alpha) => {
    if (match.startsWith('#')) {
      const p = parseHex(match)
      if (!p || alreadyLight(p[0], p[1], p[2], role)) return match
      const [nr, ng, nb] = lightColor(p[0], p[1], p[2])
      changed = true
      const hasAlpha = match.length === 5 || match.length === 9
      return `#${hex2(nr)}${hex2(ng)}${hex2(nb)}${hasAlpha ? hex2(p[3]) : ''}`
    }
    if (alreadyLight(Number(r), Number(g), Number(b), role)) return match
    const [nr, ng, nb] = lightColor(Number(r), Number(g), Number(b))
    changed = true
    return alpha !== undefined ? `rgba(${nr},${ng},${nb},${alpha})` : `rgb(${nr},${ng},${nb})`
  })
  return changed ? out : null
}

const SKIP_PROPS = /^(box-shadow|text-shadow|filter|backdrop-filter|-webkit-box-shadow)$/
const PREFIX = 'html[data-theme="light"]'

function scopeSelector(sel: string): string {
  return sel
    .split(',')
    .map((s) => {
      const t = s.trim()
      if (!t) return t
      if (t === ':root' || t === 'html') return PREFIX
      if (t.startsWith(':root')) return PREFIX + t.slice(5)
      if (t.startsWith('html')) return PREFIX + t.slice(4)
      return `${PREFIX} ${t}`
    })
    .join(',')
}

/** Build the light-theme rules for one stylesheet. */
export function buildLightCss(css: string, from?: string): string {
  const root = postcss.parse(css, { from })
  const out = postcss.root()
  root.walkRules((rule) => {
    // Skip keyframe steps (from/to/50%).
    if (rule.parent?.type === 'atrule' && /keyframes$/i.test((rule.parent as postcss.AtRule).name)) return
    // Hand-written light-theme rules are already right; converting them again
    // would produce a matching "html[data-theme=light][data-theme=light]" rule.
    if (rule.selector.includes('data-theme')) return
    const decls: postcss.Declaration[] = []
    rule.each((node) => {
      if (node.type !== 'decl' || SKIP_PROPS.test(node.prop)) return
      const v = convertValue(node.value, roleForProp(node.prop))
      if (v) decls.push(postcss.decl({ prop: node.prop, value: v, important: node.important }))
    })
    if (!decls.length) return
    const scoped = postcss.rule({ selector: scopeSelector(rule.selector) })
    decls.forEach((d) => scoped.append(d))
    // Re-wrap in the same @media / @supports chain.
    let target: postcss.Container = out
    const chain: postcss.AtRule[] = []
    for (let p = rule.parent; p && p.type === 'atrule'; p = p.parent) chain.unshift(p as postcss.AtRule)
    for (const at of chain) {
      if (!/^(media|supports)$/i.test(at.name)) return
      const wrapper = postcss.atRule({ name: at.name, params: at.params })
      target.append(wrapper)
      target = wrapper
    }
    target.append(scoped)
  })
  return out.toString()
}

// ── readable text: no font sizes below 9px ──────────────────────────────────
/**
 * The original design used 6–9px text in many places, which is hard to read
 * on phones and kitchen screens. Raise small sizes while keeping their order:
 * 6px→9, 7px→9.5, 8px→10, 9px→10.5 (anything ≥10px is unchanged).
 */
export function readablePx(px: number): number {
  if (px >= 10 || px <= 0) return px
  return Math.max(9, 9 + (px - 6) * 0.5)
}

const FONT_PX_RE = /(^|[\s/,(])(\d*\.?\d+)px\b/g

/** Raise small px sizes in font-size and the size part of the font shorthand. */
export function readableFonts(css: string, from?: string): string {
  const root = postcss.parse(css, { from })
  let changed = false
  root.walkDecls((decl) => {
    if (decl.prop !== 'font-size' && decl.prop !== 'font') return
    // In the shorthand only the size token (before an optional "/line-height") is a font size.
    const value = decl.prop === 'font'
      ? decl.value.replace(/(^|\s)(\d*\.?\d+)px(?=\s*\/|\s+['"a-zA-Z])/, (_m, pre, n) => `${pre}${readablePx(Number(n))}px`)
      : decl.value.replace(FONT_PX_RE, (_m, pre, n) => `${pre}${readablePx(Number(n))}px`)
    if (value !== decl.value) { decl.value = value; changed = true }
  })
  return changed ? root.toString() : css
}

export function lightThemePlugin(): Plugin {
  return {
    name: 'restroflow-light-theme',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0]!.replace(/\\/g, '/')
      if (!file.endsWith('.css') || !file.includes('/src/') || id.includes('?')) return null
      const readable = readableFonts(code, file)
      if (file.endsWith('/light-theme.css')) return readable === code ? null : { code: readable, map: null }
      const light = buildLightCss(readable, file)
      if (!light.trim()) return readable === code ? null : { code: readable, map: null }
      return { code: `${readable}\n/* generated light theme */\n${light}`, map: null }
    },
  }
}
