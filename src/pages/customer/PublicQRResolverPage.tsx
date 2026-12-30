import { useEffect, useState } from 'react'
import { AlertCircle, LoaderCircle, UtensilsCrossed } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { CustomerLayout } from '../../layouts/CustomerLayout'
import { resolvePublicQR } from '../../utils/api'
import type { PublicQRResolution } from '../../utils/api'
import { ApiError } from '../../utils/api'
import './customer-menu.css'
import './customer-live.css'

function isValidResolution(value: PublicQRResolution): boolean {
  if (!value || typeof value.restaurant?.slug !== 'string' || !value.restaurant.slug.trim()) return false
  if (typeof value.restaurant.name !== 'string' || !value.restaurant.name.trim()) return false
  if (typeof value.branch?.id !== 'string' || !value.branch.id.trim() || typeof value.branch.name !== 'string') return false
  if (typeof value.table?.label !== 'string' || !value.table.label.trim() || typeof value.menuUrl !== 'string') return false
  try {
    const returned = new URL(value.menuUrl, window.location.origin)
    const expected = `/menu/${encodeURIComponent(value.restaurant.slug)}/${encodeURIComponent(value.branch.id)}`
    return returned.pathname === expected
  } catch { return false }
}

export function PublicQRResolverPage() {
  const { token = '' } = useParams<{ token: string }>()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let current = true
    if (!token) { setError('This QR code is missing its token. Please scan a current restaurant QR code.'); setLoading(false); return }
    setLoading(true)
    resolvePublicQR(token).then((resolution) => {
      if (!current) return
      if (!isValidResolution(resolution)) {
        setError('The QR code response could not be validated. Please scan a current restaurant QR code.')
        setLoading(false)
        return
      }
      // The backend menuUrl's second segment is branch.id; the table identity
      // is represented by table.label in the resolver and retained via qrToken.
      const route = `/menu/${encodeURIComponent(resolution.restaurant.slug)}/${encodeURIComponent(resolution.branch.id)}?qrToken=${encodeURIComponent(token)}`
      navigate(route, { replace: true })
    }).catch((cause: unknown) => {
      if (!current) return
      setError(cause instanceof ApiError && cause.status === 404
        ? 'This QR code is invalid, expired, deactivated, or has been replaced. Ask staff for the current code.'
        : cause instanceof ApiError ? cause.message : 'The QR code could not be checked. Please try again.')
      setLoading(false)
    })
    return () => { current = false }
  }, [token, navigate])

  return <CustomerLayout><main className="customer-qr-entry"><div className="customer-qr-entry-card"><span className="customer-qr-entry-mark"><UtensilsCrossed size={20}/></span><span className="menu-section-eyebrow">RESTROFLOW GUEST MENU</span><h1>{loading ? 'Opening your table menu' : 'This QR code cannot be opened'}</h1>{loading ? <p><LoaderCircle size={16} className="customer-qr-spin"/> Checking the current restaurant and table…</p> : <div role="alert" className="customer-qr-entry-error"><AlertCircle size={17}/><span>{error}</span></div>}</div></main></CustomerLayout>
}
