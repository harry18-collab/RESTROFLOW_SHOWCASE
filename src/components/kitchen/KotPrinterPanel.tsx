/**
 * KOT printer setup for this device (shown on the Kitchen screen).
 * Settings are stored in this browser only, so each kitchen computer decides
 * for itself whether it prints. The background printing is KotPrintStation.
 */

import { useEffect, useState } from 'react'
import { BellRing, CheckCircle2, Info, Printer, TriangleAlert, Volume2, X } from 'lucide-react'
import { audioReady, playKitchenBell, unlockAudio } from '../../utils/alerts'
import {
  KOT_SETTINGS_EVENT,
  KOT_STATUS_EVENT,
  printKotSlip,
  readKotSettings,
  sampleKot,
  writeKotSettings,
} from '../../utils/kotPrint'
import type { KotStationSettings, KotStationStatus } from '../../utils/kotPrint'

interface Props {
  restaurantId: string
  restaurantName: string
  branchId: string | undefined
  branchName: string
  onClose: () => void
}

/** Live on/off state of this device's KOT printer, for the header button. */
export function useKotPrinterEnabled(restaurantId: string | undefined, branchId: string | undefined): boolean {
  const [enabled, setEnabled] = useState(() => (restaurantId ? readKotSettings(restaurantId, branchId).enabled : false))
  useEffect(() => {
    if (!restaurantId) { setEnabled(false); return }
    const sync = () => setEnabled(readKotSettings(restaurantId, branchId).enabled)
    sync()
    window.addEventListener(KOT_SETTINGS_EVENT, sync)
    return () => window.removeEventListener(KOT_SETTINGS_EVENT, sync)
  }, [restaurantId, branchId])
  return enabled
}

export function KotPrinterPanel({ restaurantId, restaurantName, branchId, branchName, onClose }: Props) {
  const [settings, setSettings] = useState<KotStationSettings>(() => readKotSettings(restaurantId, branchId))
  const [status, setStatus] = useState<KotStationStatus>({})
  const [soundOn, setSoundOn] = useState(audioReady())
  const [testError, setTestError] = useState('')

  useEffect(() => {
    const onStatus = (event: Event) => setStatus((event as CustomEvent<KotStationStatus>).detail ?? {})
    window.addEventListener(KOT_STATUS_EVENT, onStatus)
    const timer = window.setInterval(() => setSoundOn(audioReady()), 1_000)
    return () => {
      window.removeEventListener(KOT_STATUS_EVENT, onStatus)
      window.clearInterval(timer)
    }
  }, [])

  function update(next: Partial<KotStationSettings>) {
    const merged = { ...settings, ...next }
    setSettings(merged)
    writeKotSettings(restaurantId, branchId, merged)
  }

  async function testPrint() {
    setTestError('')
    try {
      await printKotSlip(sampleKot(restaurantName, branchName), settings.paper)
    } catch (cause) {
      setTestError(cause instanceof Error ? cause.message : 'Printing failed')
    }
  }

  function testSound() {
    unlockAudio()
    playKitchenBell()
    window.setTimeout(() => setSoundOn(audioReady()), 200)
  }

  return (
    <section className="kot-panel" aria-labelledby="kot-panel-title">
      <div className="kot-panel-head">
        <span className="kot-panel-icon"><Printer size={17} /></span>
        <div>
          <h2 id="kot-panel-title">KOT printer on this device</h2>
          <p>New kitchen tickets print automatically on this computer&apos;s default printer when an order is accepted.</p>
        </div>
        <button type="button" className="kot-panel-close" onClick={onClose} aria-label="Close KOT printer settings"><X size={16} /></button>
      </div>

      <div className="kot-panel-grid">
        <label className="kot-switch">
          <input type="checkbox" checked={settings.enabled} onChange={(event) => update({ enabled: event.target.checked })} />
          <span className="kot-switch-track"><i /></span>
          <span><strong>Print KOTs automatically</strong><small>{settings.enabled ? `On for ${branchName}` : 'Off on this device'}</small></span>
        </label>

        <div className="kot-field">
          <span>Paper width</span>
          <div className="kot-segment" role="group" aria-label="Paper width">
            {(['80', '58'] as const).map((paper) => (
              <button type="button" key={paper} aria-pressed={settings.paper === paper} className={settings.paper === paper ? 'kot-segment-active' : ''} onClick={() => update({ paper })}>{paper} mm</button>
            ))}
          </div>
        </div>

        <div className="kot-field">
          <span>Copies per ticket</span>
          <div className="kot-segment" role="group" aria-label="Copies per ticket">
            {([1, 2] as const).map((copies) => (
              <button type="button" key={copies} aria-pressed={settings.copies === copies} className={settings.copies === copies ? 'kot-segment-active' : ''} onClick={() => update({ copies })}>{copies}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="kot-panel-actions">
        <button type="button" className="kds-refresh-btn" onClick={() => void testPrint()}><Printer size={14} /> Print test slip</button>
        <button type="button" className="kds-refresh-btn" onClick={testSound}><Volume2 size={14} /> Test order bell</button>
        {status.lastPrintedKot !== undefined && !status.error && (
          <span className="kot-status kot-status-ok"><CheckCircle2 size={14} /> Printed KOT {status.lastPrintedKot}{status.lastPrintedAt ? ` at ${new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(status.lastPrintedAt))}` : ''}</span>
        )}
        {(status.error || testError) && <span className="kot-status kot-status-error"><TriangleAlert size={14} /> {testError || status.error}</span>}
      </div>

      {!soundOn && (
        <div className="kot-note kot-note-warn">
          <BellRing size={15} />
          <span>Sound is blocked by the browser on this screen. Start Chrome from the kitchen shortcut below so the bell rings on its own, or tap <strong>Test order bell</strong> once after opening this page.</span>
        </div>
      )}

      <div className="kot-note">
        <Info size={15} />
        <div>
          <strong>Kitchen computer setup: automatic printing and bell (recommended)</strong>
          <ol>
            <li>Install the thermal printer driver and set it as the <strong>default printer</strong> in Windows, with paper size {settings.paper} mm.</li>
            <li>Right-click the Chrome shortcut → Properties, and at the end of <strong>Target</strong> add: <code>--kiosk-printing --autoplay-policy=no-user-gesture-required</code></li>
            <li>Close every Chrome window, open Chrome from that shortcut, sign in, and leave this screen open.</li>
          </ol>
          <small><code>--kiosk-printing</code> prints straight to the default printer with no dialog. <code>--autoplay-policy=no-user-gesture-required</code> lets the order bell ring without anyone tapping the screen. Tickets made while this screen was closed print when it opens again (up to 12 hours old).</small>
        </div>
      </div>
    </section>
  )
}
