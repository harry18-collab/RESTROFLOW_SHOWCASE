/**
 * Kitchen Order Ticket (KOT) slips for thermal printers.
 *
 * The slip is plain HTML sized for 58 mm or 80 mm paper and printed from a
 * hidden iframe with the browser's print function, so any printer installed on
 * the kitchen computer works (USB, network or Bluetooth thermal printers).
 *
 * Silent printing: browsers show a print dialog unless Chrome/Edge is started
 * with the --kiosk-printing flag, which prints straight to the default printer.
 *
 * Every value is HTML-escaped: customer notes are untrusted input.
 */

import type { KotPrintDTO, OrderType } from './api'

export type PaperWidth = '58' | '80'

export interface KotStationSettings {
  /** This device prints new KOTs automatically */
  enabled: boolean
  paper: PaperWidth
  copies: 1 | 2
}

export const DEFAULT_KOT_SETTINGS: KotStationSettings = { enabled: false, paper: '80', copies: 1 }

/** Fired on window when this device's KOT settings change. */
export const KOT_SETTINGS_EVENT = 'restroflow:kot-settings'
/** Fired on window after the print station printed or failed. detail: KotStationStatus */
export const KOT_STATUS_EVENT = 'restroflow:kot-status'

export interface KotStationStatus {
  lastPrintedKotId?: string
  lastPrintedOrderId?: string
  lastPrintedKot?: number
  lastPrintedAt?: string
  error?: string
}

function settingsKey(restaurantId: string, branchId: string | undefined) {
  return `rf-kot-station:${restaurantId}:${branchId ?? 'all'}`
}

export function readKotSettings(restaurantId: string, branchId: string | undefined): KotStationSettings {
  try {
    const raw = localStorage.getItem(settingsKey(restaurantId, branchId))
    if (!raw) return DEFAULT_KOT_SETTINGS
    const parsed = JSON.parse(raw) as Partial<KotStationSettings>
    return {
      enabled: parsed.enabled === true,
      paper: parsed.paper === '58' ? '58' : '80',
      copies: parsed.copies === 2 ? 2 : 1,
    }
  } catch {
    return DEFAULT_KOT_SETTINGS
  }
}

export function writeKotSettings(restaurantId: string, branchId: string | undefined, settings: KotStationSettings): void {
  try {
    localStorage.setItem(settingsKey(restaurantId, branchId), JSON.stringify(settings))
  } catch {
    /* storage unavailable (private mode): settings last for this page only */
  }
  window.dispatchEvent(new CustomEvent(KOT_SETTINGS_EVENT))
}

export function orderTypeLabel(type: OrderType): string {
  return type === 'DINE_IN' ? 'DINE-IN' : type === 'TAKEAWAY' ? 'PACK / PARCEL' : 'DELIVERY'
}

/** "Table 7" for label "7", but "Table 1" (not "Table Table 1") when the label already says it. */
export function tableText(label: string): string {
  return /^table\b/i.test(label.trim()) ? label.trim() : `Table ${label.trim()}`
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** "25 Dec, 1:39 pm" — the moment a slip is printed. */
export function formatPrintTime(date: Date | string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(date))
  } catch {
    return String(date)
  }
}

/** Short type label for the slip. */
function slipTypeLabel(type: OrderType): string {
  return type === 'DINE_IN' ? 'DINE IN' : type === 'TAKEAWAY' ? 'PACK' : 'DELIVERY'
}

/**
 * Full HTML document for one slip. Shows only what the kitchen needs:
 * token number, table number, type (Dine in / Pack) and the order items
 * (each with its add-ons and the customer's note for that item).
 */
export function kotSlipHtml(kot: KotPrintDTO, paper: PaperWidth): string {
  const width = paper === '58' ? 48 : 72 // printable width in mm
  const base = paper === '58' ? 13 : 15
  const { order } = kot
  const table = order.tableLabel ? tableText(order.tableLabel).replace(/^Table\s*/i, '') : '-'
  const printedAt = formatPrintTime(new Date())
  // Zomato/Swiggy orders: show the platform order number instead of a table
  const platform = order.source === 'ZOMATO' ? 'Zomato' : order.source === 'SWIGGY' ? 'Swiggy' : null

  const items = order.items.map((item) => `
    <tr><td class="qty">${esc(item.quantity)} x</td><td class="name">${esc(item.name)}${
      item.modifiers.map((m) => `<div class="sub">+ ${esc(m)}</div>`).join('')
    }${item.specialInstructions ? `<div class="sub">* ${esc(item.specialInstructions)}</div>` : ''}</td></tr>`).join('')

  return `<!doctype html><html><head><meta charset="utf-8"><title>Token ${esc(order.tokenNumber ?? '')}</title><style>
    @page { size: ${paper}mm auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body { width: ${width}mm; margin: 0 auto; padding: 3mm 0 8mm; font: ${base}px/1.3 "Courier New", ui-monospace, monospace; }
    .row { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; margin: 1mm 0; }
    .row small { font-size: ${base - 2}px; letter-spacing: 1px; }
    .row b { font-size: ${base * 2}px; line-height: 1.05; }
    .row .time { font-size: ${base + 1}px; }
    .row b.ext { font-size: ${base + 6}px; word-break: break-all; text-align: right; }
    .type { text-align: center; font-weight: 700; font-size: ${base + 6}px; border: 2px solid #000; padding: 1.5mm 1mm; margin: 2mm 0; letter-spacing: 1px; }
    hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
    table { width: 100%; border-collapse: collapse; }
    td { vertical-align: top; padding: 1.2mm 0; }
    td.qty { width: 11mm; font-weight: 700; font-size: ${base + 2}px; white-space: nowrap; }
    td.name { font-weight: 700; font-size: ${base + 2}px; word-break: break-word; }
    .sub { font-weight: 400; font-size: ${base - 1}px; }
  </style></head><body data-kot-slip="${esc(kot.id)}">
    <div class="row"><small>TOKEN</small><b>${order.tokenNumber == null ? '-' : esc(order.tokenNumber)}</b></div>
    ${platform
      ? `<div class="row"><small>${esc(platform.toUpperCase())}</small><b class="ext">#${esc(order.externalOrderId ?? '-')}</b></div>`
      : `<div class="row"><small>TABLE</small><b>${esc(table)}</b></div>`}
    <div class="row"><small>TIME</small><strong class="time">${esc(printedAt)}</strong></div>
    <div class="type">${esc(platform ? `${platform.toUpperCase()} · ${order.orderType === 'TAKEAWAY' ? 'PICKUP' : 'DELIVERY'}` : slipTypeLabel(order.orderType))}</div>
    <hr>
    <table>${items}</table>
    <hr>
  </body></html>`
}

/**
 * Print one slip through a hidden iframe. Resolves when the browser has
 * handed the page to the printer (or the dialog was closed).
 */
export function printKotSlip(kot: KotPrintDTO, paper: PaperWidth): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' })
    document.body.appendChild(frame)
    const cleanup = () => window.setTimeout(() => frame.remove(), 1_000)
    try {
      const doc = frame.contentDocument
      const win = frame.contentWindow
      if (!doc || !win) throw new Error('Printing is not available in this browser')
      doc.open()
      doc.write(kotSlipHtml(kot, paper))
      doc.close()
      // Give the slip a moment to lay out before printing.
      window.setTimeout(() => {
        try {
          win.focus()
          win.print() // blocks until the dialog closes; returns at once with --kiosk-printing
          cleanup()
          resolve()
        } catch (error) {
          cleanup()
          reject(error)
        }
      }, 150)
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

/** A sample slip for "Print test slip". */
export function sampleKot(restaurantName: string, branchName: string): KotPrintDTO {
  const now = new Date().toISOString()
  return {
    id: 'test', kotNumber: 0, businessDate: now.slice(0, 10), createdAt: now, printedAt: null, printCount: 1, duplicate: false,
    restaurantName, branchId: '', branchName,
    order: {
      id: 'test', orderNumber: 'TEST', tokenNumber: 0, externalOrderId: null, orderType: 'DINE_IN', source: 'POS', status: 'ACCEPTED',
      tableLabel: 'T1', customerName: 'Test print',
      specialInstructions: 'This is a test slip. No order was created.',
      items: [
        { name: 'Paneer Tikka', quantity: 2, modifiers: ['Extra mint chutney'], specialInstructions: 'Less spicy' },
        { name: 'Butter Naan', quantity: 4, modifiers: [], specialInstructions: null },
      ],
    },
  }
}
