import { CGST_RATE, SGST_RATE, gstBreakdown } from '../../utils/tax'
import { formatCurrency } from '../../utils/format'

/**
 * Bill breakdown for a GST-inclusive total: item value, CGST, SGST, total.
 * `rowClass` / `totalClass` let each screen reuse its own row styles.
 */
export function GstBreakdownRows({
  totalPaise,
  rowClass,
  totalClass,
  totalLabel = 'Total',
  note = true,
}: {
  totalPaise: number
  rowClass: string
  totalClass?: string
  totalLabel?: string
  note?: boolean
}) {
  const b = gstBreakdown(totalPaise)
  const money = (p: number) => formatCurrency(p / 100)
  return <>
    <div className={rowClass}><span>Item value</span><strong>{money(b.itemValue)}</strong></div>
    <div className={rowClass}><span>CGST ({CGST_RATE}%)</span><strong>{money(b.cgst)}</strong></div>
    <div className={rowClass}><span>SGST ({SGST_RATE}%)</span><strong>{money(b.sgst)}</strong></div>
    <div className={totalClass ?? rowClass}><span>{totalLabel}</span><strong>{money(b.total)}</strong></div>
    {note && <small style={{ display: 'block', marginTop: 4, opacity: 0.7, fontSize: 10 }}>Menu prices include GST. Taxes are shown for your information.</small>}
  </>
}
