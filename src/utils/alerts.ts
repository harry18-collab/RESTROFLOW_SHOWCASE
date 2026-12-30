/**
 * Alert helpers shared by the portals and the customer tracking page:
 * a short chime (Web Audio, no sound file) and browser (system) notifications.
 *
 * Browsers only allow sound after the user has interacted with the page, and
 * only show system notifications after the user grants permission from a
 * click. Both helpers fail silently when unavailable.
 */

let audioContext: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  audioContext ??= new Ctor()
  return audioContext
}

/** True when the browser will actually play sound (the page was clicked since it loaded). */
export function audioReady(): boolean {
  return audioContext?.state === 'running'
}

/** Allow sound. Must run from a click/tap; called automatically on the first tap. */
export function unlockAudio(): void {
  try {
    const ctx = getAudioContext()
    if (ctx && ctx.state === 'suspended') void ctx.resume()
  } catch {
    /* audio unavailable */
  }
}

if (typeof document !== 'undefined') {
  const unlockOnce = () => {
    unlockAudio()
    document.removeEventListener('pointerdown', unlockOnce)
    document.removeEventListener('keydown', unlockOnce)
  }
  document.addEventListener('pointerdown', unlockOnce)
  document.addEventListener('keydown', unlockOnce)
}

/** Play tones one after another; `null` is a pause of the same length. */
function playTones(tones: Array<number | null>, spacing: number, volume: number, wave: OscillatorType = 'sine'): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()
    tones.forEach((frequency, index) => {
      if (frequency === null) return
      const start = ctx.currentTime + index * spacing
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = wave
      osc.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + spacing - 0.02)
      osc.connect(gain).connect(ctx.destination)
      osc.start(start)
      osc.stop(start + spacing - 0.01)
    })
  } catch {
    /* audio unavailable */
  }
}

/** Two-tone chime. `urgent` plays three tones (used for new orders). */
export function playChime(urgent = false): void {
  playTones(urgent ? [880, 1175, 880] : [784, 1047], 0.18, 0.25)
}

/**
 * Loud kitchen bell for a new ticket: a three-tone ring repeated three times
 * (about 2 seconds), easy to hear over a busy kitchen.
 */
let lastBellAt = 0

export function playKitchenBell(): void {
  // Several parts of the page can react to the same order; ring once.
  const now = Date.now()
  if (now - lastBellAt < 2_500) return
  lastBellAt = now
  const ring = [988, 1319, 1568]
  playTones([...ring, null, ...ring, null, ...ring], 0.16, 0.5, 'triangle')
}

export type SystemNotificationState = 'unsupported' | 'default' | 'granted' | 'denied'

export function systemNotificationState(): SystemNotificationState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  return Notification.permission as SystemNotificationState
}

/** Must be called from a click handler. */
export async function requestSystemNotifications(): Promise<SystemNotificationState> {
  if (systemNotificationState() === 'unsupported') return 'unsupported'
  try {
    return (await Notification.requestPermission()) as SystemNotificationState
  } catch {
    return systemNotificationState()
  }
}

/**
 * Show a system notification if permission was granted. By default only when
 * the tab is in the background (in-page toasts cover the foreground case).
 */
export function showSystemNotification(
  title: string,
  body: string,
  options: { tag?: string; onClick?: () => void; evenIfVisible?: boolean } = {}
): void {
  if (systemNotificationState() !== 'granted') return
  if (!options.evenIfVisible && document.visibilityState === 'visible') return
  try {
    const n = new Notification(title, { body, tag: options.tag, icon: '/favicon.ico' })
    n.onclick = () => {
      window.focus()
      options.onClick?.()
      n.close()
    }
  } catch {
    /* some mobile browsers only allow notifications from a service worker */
  }
}
