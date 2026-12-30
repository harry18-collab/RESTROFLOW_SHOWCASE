/**
 * GST shown on bills. Menu prices already INCLUDE GST, so the customer pays the
 * menu total; this only splits that total into item value + CGST + SGST.
 *
 *   item value = total / (1 + 5%)     CGST = 2.5% of item value     SGST = 2.5%
 *
 * Amounts are in paise. Rounding puts any leftover paisa on SGST so the three
 * parts always add up exactly to the total.
 */

export const CGST_RATE = 2.5
export const SGST_RATE = 2.5
const TOTAL_RATE = CGST_RATE + SGST_RATE

export interface GstBreakdown {
  itemValue: number
  cgst: number
  sgst: number
  total: number
}

export function gstBreakdown(totalPaise: number): GstBreakdown {
  const total = Math.max(0, Math.round(totalPaise))
  const itemValue = Math.round((total * 100) / (100 + TOTAL_RATE))
  const tax = total - itemValue
  const cgst = Math.floor(tax / 2)
  return { itemValue, cgst, sgst: tax - cgst, total }
}
