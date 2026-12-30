/**
 * KotPrintStation
 *
 * Runs in the background of the Admin/Staff portal on a device that was set
 * up as a "KOT printer" (Kitchen screen → KOT printer). It prints every new
 * kitchen ticket automatically:
 *
 *   1. checks the server for unprinted tickets when orders change (live
 *      updates) and every 15 s as a safety net;
 *   2. claims each ticket (the server lets only one device claim it, so two
 *      kitchen computers never print the same ticket twice);
 *   3. prints the slip on this computer's default printer.
 *
 * Tickets made while this device was off are printed when it comes back
 * (up to 12 hours old). Settings are stored per device in localStorage.
 */

import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { useNotificationStore } from '../../context/NotificationContext'
import type { NotificationPortal } from '../../context/NotificationContext'
import { claimKot, getPendingKots } from '../../utils/api'
import { KOT_SETTINGS_EVENT, KOT_STATUS_EVENT, printKotSlip, readKotSettings } from '../../utils/kotPrint'
import type { KotStationStatus } from '../../utils/kotPrint'
import { ORDERS_CHANGED_EVENT } from '../common/OrderLiveUpdates'
import { playKitchenBell } from '../../utils/alerts'

const SAFETY_CHECK_MS = 15_000

function report(status: KotStationStatus) {
  window.dispatchEvent(new CustomEvent<KotStationStatus>(KOT_STATUS_EVENT, { detail: status }))
}

export function KotPrintStation() {
  const { isAuthenticated } = useAuth()
  const { activeRestaurant, activeBranch } = useRestaurant()
  const restaurantId = isAuthenticated ? activeRestaurant?.id ?? null : null
  const branchId = activeBranch?.id
  const running = useRef(false)
  const again = useRef(false)
  const { notify } = useNotificationStore()
  const { pathname } = useLocation()
  const portal: NotificationPortal = pathname.startsWith('/admin') ? 'admin' : 'staff'
  const live = useRef({ notify, portal, kitchenPage: '/staff/kitchen' })
  live.current = { notify, portal, kitchenPage: portal === 'admin' ? '/admin/orders' : '/staff/kitchen' }

  useEffect(() => {
    if (!restaurantId) return
    let cancelled = false

    async function drain() {
      if (cancelled || !restaurantId) return
      const settings = readKotSettings(restaurantId, branchId)
      if (!settings.enabled) return
      if (running.current) { again.current = true; return }
      running.current = true
      try {
        do {
          again.current = false
          const { kots } = await getPendingKots(restaurantId, branchId)
          for (const pending of kots) {
            if (cancelled) return
            const { claimed, kot } = await claimKot(restaurantId, pending.id)
            if (!claimed) continue // another kitchen device is printing it
            playKitchenBell() // the kitchen hears every new ticket, whoever is signed in here
            try {
              for (let copy = 0; copy < settings.copies; copy += 1) {
                await printKotSlip(kot, settings.paper)
              }
              report({ lastPrintedKotId: kot.id, lastPrintedOrderId: kot.order.id, lastPrintedKot: kot.kotNumber, lastPrintedAt: kot.printedAt ?? new Date().toISOString() })
            } catch (cause) {
              // The ticket is marked printed on the server, so tell the kitchen to reprint it.
              const message = cause instanceof Error ? cause.message : 'Printing failed'
              report({ error: `KOT ${kot.kotNumber} did not print: ${message}` })
              live.current.notify({ portal: live.current.portal, level: 'error', title: `KOT ${kot.kotNumber} did not print`, message: `Token ${kot.order.tokenNumber ?? '-'} · check the printer, then press Reprint KOT on the Kitchen screen`, navigateTo: live.current.kitchenPage })
            }
          }
        } while (again.current && !cancelled)
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'Could not reach the server'
        report({ error: `Could not fetch kitchen tickets: ${message}` })
      } finally {
        running.current = false
      }
    }

    const onChange = () => void drain()
    void drain()
    const timer = window.setInterval(onChange, SAFETY_CHECK_MS)
    window.addEventListener(ORDERS_CHANGED_EVENT, onChange)
    window.addEventListener(KOT_SETTINGS_EVENT, onChange)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener(ORDERS_CHANGED_EVENT, onChange)
      window.removeEventListener(KOT_SETTINGS_EVENT, onChange)
    }
  }, [restaurantId, branchId])

  return null
}
