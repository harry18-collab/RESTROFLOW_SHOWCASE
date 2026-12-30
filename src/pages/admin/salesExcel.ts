/**
 * Sales & analytics → Excel (.xlsx). Built in the browser with ExcelJS, which is
 * loaded only when the button is pressed. Amounts are real numbers in rupees
 * (₹ format), dates are real Excel dates, so totals and filters work in Excel.
 *
 * Sheets: Summary, Daily, Weekly, Hourly, Channels, Status, Dishes, Orders, Order items.
 */

import type { ExportOrderRow, SalesReport } from '../../utils/api'
import { gstBreakdown } from '../../utils/tax'

const SOURCE: Record<string, string> = { QR: 'QR (customer)', POS: 'Counter (POS)', ZOMATO: 'Zomato', SWIGGY: 'Swiggy', PHONE: 'Phone' }
const TYPE: Record<string, string> = { DINE_IN: 'Dine-in', TAKEAWAY: 'Pack / takeaway', DELIVERY: 'Delivery' }
const STATUS: Record<string, string> = { NEW: 'Waiting to accept', ACCEPTED: 'Accepted', PREPARING: 'Preparing', READY: 'Ready', SERVED: 'Served', COMPLETED: 'Completed', CANCELLED: 'Cancelled', REJECTED: 'Rejected' }
const PAY: Record<string, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', ONLINE: 'Online', PLATFORM: 'Paid on platform' }
const RUPEE = '"₹"#,##0.00'
const rs = (paise: number) => Math.round(paise) / 100

function hourLabel(h: number) {
  const f = (x: number) => `${x % 12 === 0 ? 12 : x % 12}${x < 12 || x === 24 ? 'am' : 'pm'}`
  return `${f(h)}–${f(h + 1)}`
}
/** Excel shows the time as stored, so pass the local wall-clock time. */
const localDate = (iso: string | Date) => { const d = new Date(iso); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds())) }
const dayDate = (day: string) => new Date(`${day}T00:00:00Z`)

export async function buildSalesWorkbook(opts: {
  restaurantName: string
  branchName: string
  report: SalesReport
  orders: ExportOrderRow[]
  truncated: boolean
}): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs')
  const { report, orders } = opts
  const wb = new ExcelJS.Workbook()
  wb.creator = 'RestroFlow'
  wb.created = new Date()

  type Col = { header: string; key: string; width: number; money?: boolean; date?: 'day' | 'time'; pct?: boolean }
  const sheet = (name: string, cols: Col[], rows: Array<Record<string, unknown>>, total?: Record<string, unknown>) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
    ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width }))
    cols.forEach((c, i) => {
      const col = ws.getColumn(i + 1)
      if (c.money) col.numFmt = RUPEE
      if (c.date === 'day') col.numFmt = 'dd-mmm-yyyy'
      if (c.date === 'time') col.numFmt = 'dd-mmm-yyyy hh:mm AM/PM'
      if (c.pct) col.numFmt = '0.0%'
    })
    ws.addRows(rows)
    const head = ws.getRow(1)
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F7A5F' } }
    head.alignment = { vertical: 'middle' }
    head.height = 20
    if (total) {
      const r = ws.addRow(total)
      r.font = { bold: true }
      r.border = { top: { style: 'thin' } }
    }
    if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }
    return ws
  }

  // ── Summary ──
  const s = report.summary
  const sum = wb.addWorksheet('Summary')
  sum.columns = [{ width: 34 }, { width: 22 }, { width: 46 }]
  const title = sum.addRow([`${opts.restaurantName} · Sales & analytics`])
  title.font = { bold: true, size: 15, color: { argb: 'FF0F7A5F' } }
  sum.addRow([`${opts.branchName} · ${report.range.from} to ${report.range.to} (${report.range.days} day${report.range.days === 1 ? '' : 's'}) · time zone ${report.range.tz}`]).font = { color: { argb: 'FF5C6B64' } }
  sum.addRow([`Downloaded ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date())}`]).font = { color: { argb: 'FF5C6B64' } }
  sum.addRow([])
  const gst = gstBreakdown(s.totalSales)
  const lines: Array<[string, number | string, string?, boolean?]> = [
    ['Total sales', rs(s.totalSales), 'Accepted, prepared, served or completed orders', true],
    ['Orders sold', s.orders],
    ['Average order', rs(s.averageOrderValue), '', true],
    ['Items sold', s.itemsSold],
    ['Item value (excl. GST)', rs(gst.itemValue), 'Menu prices include GST', true],
    ['CGST 2.5%', rs(gst.cgst), '', true],
    ['SGST 2.5%', rs(gst.sgst), '', true],
    ['Cash collected', rs(report.collected.cash), 'Payments marked cash', true],
    ['Online collected', rs(report.collected.online), 'UPI, card, Zomato/Swiggy', true],
    ['Payments recorded', report.collected.payments],
    ['Waiting to accept', s.pendingOrders, `${(s.pendingValue / 100).toFixed(2)} not yet counted`],
    ['Cancelled / rejected', s.lostOrders, `${(s.lostValue / 100).toFixed(2)} lost`],
    ['Previous period sales', rs(report.previous.totalSales), `${report.previous.from} to ${report.previous.to} · ${report.previous.orders} orders`, true],
  ]
  for (const [label, value, note, money] of lines) {
    const r = sum.addRow([label, value, note ?? ''])
    r.getCell(1).font = { bold: true }
    if (money) r.getCell(2).numFmt = RUPEE
    r.getCell(3).font = { color: { argb: 'FF5C6B64' } }
  }
  if (opts.truncated) sum.addRow(['Note', '', 'The Orders sheet has the first 5,000 orders only. Export a shorter range for the rest.']).font = { color: { argb: 'FFB45309' } }

  // ── Trends ──
  const money = (rows: Array<{ sales: number }>) => rows.reduce((a, r) => a + r.sales, 0)
  const count = (rows: Array<{ orders: number }>) => rows.reduce((a, r) => a + r.orders, 0)
  sheet('Daily', [{ header: 'Date', key: 'd', width: 15, date: 'day' }, { header: 'Orders', key: 'o', width: 10 }, { header: 'Sales', key: 's', width: 15, money: true }],
    report.daily.map((d) => ({ d: dayDate(d.date), o: d.orders, s: rs(d.sales) })), { d: 'Total', o: count(report.daily), s: rs(money(report.daily)) })
  sheet('Weekly', [{ header: 'Week starting (Mon)', key: 'd', width: 20, date: 'day' }, { header: 'Orders', key: 'o', width: 10 }, { header: 'Sales', key: 's', width: 15, money: true }],
    report.weekly.map((w) => ({ d: dayDate(w.weekStart), o: w.orders, s: rs(w.sales) })), { d: 'Total', o: count(report.weekly), s: rs(money(report.weekly)) })
  const hourly = Array.from({ length: 24 }, (_, h) => report.hourly.find((x) => x.hour === h) ?? { hour: h, orders: 0, sales: 0 })
  sheet('Hourly', [{ header: 'Hour', key: 'h', width: 14 }, { header: 'Orders', key: 'o', width: 10 }, { header: 'Sales', key: 's', width: 15, money: true }],
    hourly.map((h) => ({ h: hourLabel(h.hour), o: h.orders, s: rs(h.sales) })), { h: 'Total', o: count(hourly), s: rs(money(hourly)) })

  // ── Channels and status ──
  const totalSales = s.totalSales || 1
  const ch = sheet('Channels', [{ header: 'Group', key: 'g', width: 14 }, { header: 'Channel / type', key: 'c', width: 20 }, { header: 'Orders', key: 'o', width: 10 }, { header: 'Sales', key: 's', width: 15, money: true }, { header: 'Share', key: 'p', width: 10, pct: true }], [
    ...report.bySource.map((x) => ({ g: 'Order source', c: SOURCE[x.source] ?? x.source, o: x.orders, s: rs(x.sales), p: x.sales / totalSales })),
    ...report.byOrderType.map((x) => ({ g: 'Order type', c: TYPE[x.orderType] ?? x.orderType, o: x.orders, s: rs(x.sales), p: x.sales / totalSales })),
  ])
  ch.getColumn(5).numFmt = '0.0%'
  sheet('Status', [{ header: 'Status', key: 's', width: 20 }, { header: 'Orders', key: 'o', width: 10 }, { header: 'Value', key: 'v', width: 15, money: true }],
    report.byStatus.map((x) => ({ s: STATUS[x.status] ?? x.status, o: x.orders, v: rs(x.value) })), { s: 'Total', o: report.byStatus.reduce((a, x) => a + x.orders, 0), v: rs(report.byStatus.reduce((a, x) => a + x.value, 0)) })

  // ── Dishes ──
  const soldTotal = report.items.reduce((a, x) => a + x.sales, 0) || 1
  sheet('Dishes', [{ header: 'Dish', key: 'n', width: 36 }, { header: 'Category', key: 'c', width: 20 }, { header: 'Qty sold', key: 'q', width: 10 }, { header: 'Orders', key: 'o', width: 10 }, { header: 'Sales', key: 's', width: 15, money: true }, { header: 'Share', key: 'p', width: 10, pct: true }, { header: 'On menu', key: 'a', width: 10 }],
    report.items.map((x) => ({ n: x.name, c: x.category ?? '', q: x.quantity, o: x.orders, s: rs(x.sales), p: x.sales / soldTotal, a: x.isActive ? 'Yes' : 'No' })),
    { n: 'Total', q: report.items.reduce((a, x) => a + x.quantity, 0), s: rs(report.items.reduce((a, x) => a + x.sales, 0)) })

  // ── Orders and items ──
  const live = orders.filter((o) => o.status !== 'CANCELLED' && o.status !== 'REJECTED')
  sheet('Orders', [
    { header: 'Date & time', key: 't', width: 20, date: 'time' }, { header: 'Order no.', key: 'n', width: 12 }, { header: 'Token', key: 'k', width: 8 },
    { header: 'Branch', key: 'b', width: 16 }, { header: 'Source', key: 'src', width: 15 }, { header: 'Platform order ID', key: 'x', width: 18 },
    { header: 'Type', key: 'ty', width: 15 }, { header: 'Table', key: 'tb', width: 10 }, { header: 'Status', key: 'st', width: 16 },
    { header: 'Customer', key: 'c', width: 22 }, { header: 'Phone', key: 'ph', width: 15 }, { header: 'Entered by', key: 'e', width: 18 },
    { header: 'Items', key: 'i', width: 8 }, { header: 'Menu value', key: 'sub', width: 13, money: true }, { header: 'Discount', key: 'dis', width: 11, money: true },
    { header: 'Total', key: 'tot', width: 13, money: true }, { header: 'Item value (excl. GST)', key: 'iv', width: 15, money: true },
    { header: 'CGST 2.5%', key: 'cg', width: 11, money: true }, { header: 'SGST 2.5%', key: 'sg', width: 11, money: true },
    { header: 'Payment', key: 'ps', width: 11 }, { header: 'Paid by', key: 'pm', width: 16 }, { header: 'Paid at', key: 'pa', width: 20, date: 'time' },
    { header: 'Confirmed by', key: 'pc', width: 16 }, { header: 'Cancel reason', key: 'cr', width: 24 },
  ], orders.map((o) => {
    const g = gstBreakdown(o.total)
    return {
      t: localDate(o.createdAt), n: o.orderNumber, k: o.tokenNumber ?? '', b: o.branchName, src: SOURCE[o.source] ?? o.source, x: o.externalOrderId ?? '',
      ty: TYPE[o.orderType] ?? o.orderType, tb: o.tableLabel ?? '', st: STATUS[o.status] ?? o.status, c: o.customerName, ph: o.customerPhone ?? '',
      e: o.enteredBy ?? (o.source === 'QR' ? 'Customer (QR)' : ''), i: o.itemCount, sub: rs(o.subtotal), dis: rs(o.discount), tot: rs(o.total),
      iv: rs(g.itemValue), cg: rs(g.cgst), sg: rs(g.sgst), ps: o.paymentStatus === 'PAID' ? 'Paid' : 'Not paid', pm: o.paymentMethod ? PAY[o.paymentMethod] ?? o.paymentMethod : '',
      pa: o.paidAt ? localDate(o.paidAt) : '', pc: o.paymentConfirmedBy ?? '', cr: o.cancellationReason ?? '',
    }
  }), { t: 'Total (excl. cancelled)', i: live.reduce((a, o) => a + o.itemCount, 0), sub: rs(live.reduce((a, o) => a + o.subtotal, 0)), dis: rs(live.reduce((a, o) => a + o.discount, 0)), tot: rs(live.reduce((a, o) => a + o.total, 0)) })

  sheet('Order items', [
    { header: 'Date & time', key: 't', width: 20, date: 'time' }, { header: 'Order no.', key: 'n', width: 12 }, { header: 'Status', key: 'st', width: 16 },
    { header: 'Dish', key: 'd', width: 34 }, { header: 'Add-ons', key: 'm', width: 26 }, { header: 'Qty', key: 'q', width: 7 },
    { header: 'Unit price', key: 'u', width: 12, money: true }, { header: 'Line total', key: 'l', width: 13, money: true },
  ], orders.flatMap((o) => o.items.map((i) => ({ t: localDate(o.createdAt), n: o.orderNumber, st: STATUS[o.status] ?? o.status, d: i.name, m: i.modifiers.join(', '), q: i.quantity, u: rs(i.unitPrice), l: rs(i.lineTotal) }))))

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
