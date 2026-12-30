/**
 * UPI payment links (NPCI "upi://pay" deep links) for paying a restaurant's
 * merchant UPI ID directly from the customer's UPI app. No gateway is involved,
 * so the app cannot see whether the payment succeeded: staff confirm it.
 *
 * Parameters: pa = payee UPI ID, pn = payee name, am = amount in rupees
 * (2 decimals), cu = INR, tn = note shown to both sides (we put the token).
 */

export interface UpiLinkInput {
  payeeAddress: string
  payeeName: string
  amountInSmallestUnit: number
  note: string
}

/** Rupees with 2 decimals, e.g. 42000 paise → "420.00". */
export function upiAmount(amountInSmallestUnit: number): string {
  return (Math.max(0, Math.round(amountInSmallestUnit)) / 100).toFixed(2)
}

/** Keep the note short and plain: some UPI apps reject long or unusual notes. */
function cleanNote(note: string): string {
  return note.replace(/[^\p{L}\p{N} #.-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 50)
}

/** The query part shared by every UPI link: pa=…&pn=…&am=…&cu=INR&tn=… */
export function buildUpiQuery({ payeeAddress, payeeName, amountInSmallestUnit, note }: UpiLinkInput): string {
  const enc = (value: string) => encodeURIComponent(value)
  // Keep "@" readable in the UPI ID (as in NPCI examples); spaces become %20, never "+".
  const pa = enc(payeeAddress).replace(/%40/g, '@')
  return `pa=${pa}&pn=${enc(payeeName.slice(0, 60))}&am=${upiAmount(amountInSmallestUnit)}&cu=INR&tn=${enc(cleanNote(note))}`
}

/** Generic link: the phone decides which app opens (on some phones that is WhatsApp). */
export function buildUpiLink(input: UpiLinkInput): string {
  return `upi://pay?${buildUpiQuery(input)}`
}

export type Platform = 'android' | 'ios' | 'desktop'

export function detectPlatform(): Platform {
  if (typeof navigator === 'undefined') return 'desktop'
  const ua = navigator.userAgent
  if (/Android/i.test(ua)) return 'android'
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  return /Mobile/i.test(ua) ? 'android' : 'desktop'
}

/** UPI apps only open from phones; on laptops/desktops we show the QR code instead. */
export function isProbablyMobile(): boolean {
  return detectPlatform() !== 'desktop'
}

/**
 * Popular UPI apps. Android: open that exact app by package name (so the phone
 * does not hand the payment to WhatsApp or another app). iPhone: the app's own
 * link scheme. Sources: Google Pay India developer docs; upi-intents app registry.
 */
export const UPI_APPS = [
  { id: 'gpay', label: 'Google Pay', androidPackage: 'com.google.android.apps.nbu.paisa.user', iosPrefix: 'gpay://upi/pay?' },
  { id: 'phonepe', label: 'PhonePe', androidPackage: 'com.phonepe.app', iosPrefix: 'phonepe://pay?' },
  { id: 'paytm', label: 'Paytm', androidPackage: 'net.one97.paytm', iosPrefix: 'paytmmp://pay?' },
  { id: 'bhim', label: 'BHIM', androidPackage: 'in.org.npci.upiapp', iosPrefix: 'bhim://upi/pay?' },
] as const

export type UpiAppId = (typeof UPI_APPS)[number]['id']

/**
 * Link that opens one specific UPI app. On Android, if the app is not installed
 * Chrome comes back to `returnUrl` instead of opening the Play Store.
 */
export function buildAppLink(appId: UpiAppId, input: UpiLinkInput, platform: Platform, returnUrl: string): string {
  const app = UPI_APPS.find((a) => a.id === appId)!
  const query = buildUpiQuery(input)
  if (platform === 'ios') return `${app.iosPrefix}${query}`
  return `intent://pay?${query}#Intent;scheme=upi;package=${app.androidPackage};S.browser_fallback_url=${encodeURIComponent(returnUrl)};end`
}
