/**
 * "Pay by UPI" card on the guest order page (UPI link, no gateway).
 *
 * The guest picks their UPI app (opened directly, so the phone cannot hand the
 * payment to WhatsApp), or saves the QR and scans it from the gallery, or pays
 * to the UPI ID by hand. Then they tap "I have paid". That only tells the staff
 * to check; the order shows PAID when staff confirm the money arrived.
 */

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { CheckCircle2, ChevronDown, Clock3, Copy, Download, LoaderCircle, Smartphone } from 'lucide-react'
import type { PublicOrderTrackingDTO } from '../../utils/api'
import { UPI_APPS, buildAppLink, buildUpiLink, detectPlatform, upiAmount } from '../../utils/upi'

interface Props {
  order: PublicOrderTrackingDTO
  onClaim: () => Promise<void>
}

export function UpiPayCard({ order, onClaim }: Props) {
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState<'' | 'id' | 'amount'>('')
  const [opened, setOpened] = useState(false)
  const [claiming, setClaiming] = useState(false)
  const [error, setError] = useState('')
  const [showHelp, setShowHelp] = useState(false)
  const upi = order.upi
  const note = `Token ${order.tokenNumber ?? order.orderNumber} ${order.orderNumber}`
  const input = upi ? { payeeAddress: upi.payeeAddress, payeeName: upi.payeeName, amountInSmallestUnit: order.totalInSmallestUnit, note } : null
  const link = input ? buildUpiLink(input) : ''
  const platform = detectPlatform()
  const mobile = platform !== 'desktop'
  const returnUrl = typeof window === 'undefined' ? '' : window.location.href

  useEffect(() => {
    if (!link) return
    let cancelled = false
    QRCode.toDataURL(link, { width: 320, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => { if (!cancelled) setQr(url) })
      .catch(() => { if (!cancelled) setQr('') })
    return () => { cancelled = true }
  }, [link])

  if (!upi || !input || order.status === 'CANCELLED' || order.status === 'REJECTED') return null

  if (order.paymentStatus === 'PAID') {
    return (
      <section className="upi-pay-card upi-pay-done" aria-live="polite">
        <CheckCircle2 size={22}/>
        <div><strong>Payment received</strong><span>The restaurant confirmed your payment. Thank you!</span></div>
      </section>
    )
  }

  async function copy(text: string, what: 'id' | 'amount') {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      window.setTimeout(() => setCopied(''), 2000)
    } catch { /* clipboard blocked: the value is visible to copy by hand */ }
  }

  async function claim() {
    setClaiming(true)
    setError('')
    try {
      await onClaim()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send. Please tell the staff you have paid.')
    } finally {
      setClaiming(false)
    }
  }

  const amountText = upiAmount(order.totalInSmallestUnit)
  const amount = `₹${amountText}`
  const claimed = Boolean(order.upiClaimedAt)

  return (
    <section className="upi-pay-card" aria-labelledby="upi-pay-title">
      <div className="upi-pay-head">
        <span className="upi-pay-icon"><Smartphone size={18}/></span>
        <div>
          <h2 id="upi-pay-title">Pay {amount} by UPI</h2>
          <p>Pay now or after your meal, from any UPI app.</p>
        </div>
      </div>

      {claimed ? (
        <div className="upi-pay-waiting" role="status">
          <Clock3 size={16}/>
          <span><strong>Waiting for the restaurant to confirm</strong> They check the payment in their UPI app. This page will show <b>Payment received</b> when done. Please don&apos;t pay again.</span>
        </div>
      ) : (
        <>
          {mobile && <>
            <p className="upi-pay-step">Choose your UPI app</p>
            <div className="upi-app-grid">
              {UPI_APPS.map((app) => (
                <a key={app.id} className={`upi-app-button upi-app-${app.id}`} href={buildAppLink(app.id, input, platform, returnUrl)} onClick={() => setOpened(true)}>
                  {app.label}
                </a>
              ))}
              <a className="upi-app-button upi-app-other" href={link} onClick={() => setOpened(true)}>Other UPI app</a>
            </div>
          </>}

          <div className="upi-pay-grid">
            {qr && <div className="upi-pay-qr-wrap">
              <img className="upi-pay-qr" src={qr} alt={`UPI QR code to pay ${amount} to ${upi.payeeName}`} width={180} height={180}/>
              {mobile && <a className="upi-pay-copy" href={qr} download={`pay-${upi.payeeName.replace(/[^\w-]+/g, '-')}-${amountText}.png`}><Download size={12}/> Save QR</a>}
            </div>}
            <div className="upi-pay-details">
              <span><small>Pay to</small><strong>{upi.payeeName}</strong></span>
              <span><small>UPI ID</small><strong className="upi-pay-id">{upi.payeeAddress}</strong>
                <button type="button" className="upi-pay-copy" onClick={() => void copy(upi.payeeAddress, 'id')}><Copy size={12}/> {copied === 'id' ? 'Copied' : 'Copy UPI ID'}</button>
              </span>
              <span><small>Amount</small><strong>{amount}</strong>
                <button type="button" className="upi-pay-copy" onClick={() => void copy(amountText, 'amount')}><Copy size={12}/> {copied === 'amount' ? 'Copied' : 'Copy amount'}</button>
              </span>
              <span><small>Note / remark</small><strong>{note}</strong></span>
            </div>
          </div>
          <p className="upi-pay-hint">{mobile ? 'Scan this QR from another phone, or use the options below.' : 'Scan this QR code with any UPI app on your phone.'} Please pay the exact amount.</p>

          <button type="button" className="upi-help-toggle" aria-expanded={showHelp} onClick={() => setShowHelp((v) => !v)}>
            App showed an error or opened the wrong app? <ChevronDown size={14}/>
          </button>
          {showHelp && (
            <ol className="upi-help-steps">
              <li><strong>Pay to the UPI ID:</strong> copy the UPI ID above, open your UPI app, choose <em>Pay to UPI ID / Pay contacts</em>, paste it, enter <strong>{amount}</strong> and the note <strong>{note}</strong>.</li>
              {mobile && <li><strong>Or scan from your gallery:</strong> tap <em>Save QR</em>, open Google Pay or PhonePe, tap <em>Scan</em>, then pick the saved picture.</li>}
              <li>Then come back here and tap <strong>I have paid</strong>.</li>
            </ol>
          )}

          <button type="button" className={`upi-claim-button${opened ? ' upi-claim-button-ready' : ''}`} disabled={claiming} onClick={() => void claim()}>
            {claiming ? <LoaderCircle size={15} className="customer-qr-spin"/> : <CheckCircle2 size={15}/>} I have paid
          </button>
          {error && <p className="customer-live-error" role="alert">{error}</p>}
        </>
      )}
    </section>
  )
}
