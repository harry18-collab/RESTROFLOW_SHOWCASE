import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Camera, ImagePlus, Loader2, Save, Trash2, X } from 'lucide-react'
import { ApiError, commitMenuImport, extractMenuFromPhoto, getMenuImportStatus } from '../../utils/api'
import type { MenuImportCommitResult } from '../../utils/api'

const MAX_PHOTOS = 10
const MAX_SIDE = 1800
const MAX_BASE64 = 3_800_000

interface Row {
  id: string
  include: boolean
  name: string
  description: string
  price: string
  category: string
  foodType: 'VEG' | 'NON_VEG'
  duplicate: boolean
  fromPhoto: number
}

interface Photo { id: string; file: File; url: string; status: 'waiting' | 'reading' | 'done' | 'error'; message?: string; found?: number }

/** Resize and re-encode a photo in the browser so it uploads fast and fits the server limit. */
async function compressPhoto(file: File): Promise<{ mimeType: string; data: string }> {
  const bitmap = await createImageBitmap(file).catch(() => null)
  const img: CanvasImageSource & { width: number; height: number } = bitmap ?? await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('This file is not a readable image'))
    el.src = URL.createObjectURL(file)
  })
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Your browser cannot process images')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  bitmap?.close()
  for (const quality of [0.85, 0.7, 0.55, 0.4]) {
    const data = canvas.toDataURL('image/jpeg', quality).split(',')[1] ?? ''
    if (data.length <= MAX_BASE64) return { mimeType: 'image/jpeg', data }
  }
  throw new Error('This photo is too large even after compression')
}

function describeError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.isNetworkError) return 'Unable to reach the server. Check your connection.'
    if (err.details?.length) return err.details.map((d) => d.message).join('. ')
    return err.message || fallback
  }
  return err instanceof Error ? err.message : fallback
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

export function MenuImportModal({ restaurantId, existingCategories, existingDishNames, onClose, onImported }: {
  restaurantId: string
  existingCategories: string[]
  existingDishNames: string[]
  onClose: () => void
  onImported: (result: MenuImportCommitResult) => void
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const busy = reading || saving

  useEffect(() => {
    getMenuImportStatus(restaurantId).then((s) => setEnabled(s.enabled)).catch((e) => { setEnabled(false); setError(describeError(e, 'Could not check menu import')) })
  }, [restaurantId])

  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), []) // eslint-disable-line react-hooks/exhaustive-deps

  const existingNames = useMemo(() => new Set(existingDishNames.map(key)), [existingDishNames])
  const categoryOptions = useMemo(() => [...new Set([...existingCategories, ...rows.map((r) => r.category).filter(Boolean)])].sort(), [existingCategories, rows])

  function addFiles(list: FileList | null) {
    if (!list) return
    const incoming = [...list].filter((f) => f.type.startsWith('image/'))
    setPhotos((prev) => [...prev, ...incoming.map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file), status: 'waiting' as const }))].slice(0, MAX_PHOTOS))
    setError(incoming.length < list.length ? 'Only image files can be read.' : null)
  }

  async function readPhotos() {
    setReading(true)
    setError(null)
    const seen = new Set(rows.map((r) => key(r.name)))
    for (let index = 0; index < photos.length; index++) {
      const photo = photos[index]!
      if (photo.status === 'done') continue
      setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, status: 'reading', message: undefined } : p)))
      try {
        const image = await compressPhoto(photo.file)
        const { items } = await extractMenuFromPhoto(restaurantId, image)
        const fresh: Row[] = []
        for (const item of items) {
          if (seen.has(key(item.name))) continue
          seen.add(key(item.name))
          const duplicate = item.duplicate || existingNames.has(key(item.name))
          fresh.push({
            id: crypto.randomUUID(),
            include: !duplicate && item.price !== null,
            name: item.name,
            description: item.description ?? '',
            price: item.price === null ? '' : String(item.price),
            category: item.category ?? '',
            foodType: item.foodType ?? 'VEG',
            duplicate,
            fromPhoto: index + 1,
          })
        }
        setRows((prev) => [...prev, ...fresh])
        setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, status: 'done', found: items.length } : p)))
      } catch (err) {
        setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, status: 'error', message: describeError(err, 'Could not read this photo') } : p)))
      }
    }
    setReading(false)
  }

  function update(id: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => {
      if (r.id !== id) return r
      const next = { ...r, ...patch }
      if (patch.name !== undefined) next.duplicate = existingNames.has(key(next.name))
      return next
    }))
  }

  const problems = (r: Row): string | null => {
    if (!r.name.trim()) return 'Enter a dish name'
    if (r.duplicate) return 'Already on your menu'
    if (r.price.trim() === '' || !Number.isFinite(Number(r.price)) || Number(r.price) < 0) return 'Enter a price'
    return null
  }
  const selected = rows.filter((r) => r.include)
  const blocked = selected.filter((r) => problems(r))

  async function save() {
    if (!selected.length) { setError('Select at least one dish to add.'); return }
    if (blocked.length) { setError(`Fix ${blocked.length} selected dish${blocked.length === 1 ? '' : 'es'} first (missing name or price, or already on the menu).`); return }
    setSaving(true)
    setError(null)
    try {
      const result = await commitMenuImport(restaurantId, selected.map((r) => ({
        name: r.name.trim(),
        description: r.description.trim() || null,
        priceInSmallestUnit: Math.round(Number(r.price) * 100),
        category: r.category.trim() || null,
        foodType: r.foodType,
      })))
      onImported(result)
    } catch (err) {
      setError(describeError(err, 'Could not add the dishes'))
    } finally {
      setSaving(false)
    }
  }

  const pending = photos.filter((p) => p.status !== 'done').length

  return (
    <div className="portal-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="portal-form-card" style={{ width: 'min(1100px, 100%)' }}>
        <button className="portal-modal-close" type="button" onClick={onClose} aria-label="Close" disabled={busy}><X size={17}/></button>
        <span className="portal-page-eyebrow">MENU · IMPORT FROM PHOTO</span>
        <h2>Add dishes from menu photos</h2>
        <p style={{ margin: '0 0 12px', color: 'var(--rf-muted)', fontSize: 11 }}>
          Take or upload clear photos of your printed menu (one page per photo). RestroFlow reads the dishes, prices, sections and veg/non-veg marks.
          Nothing is added until you review the list and click <strong>Add dishes</strong>.
        </p>

        {error && <div className="portal-error-banner" role="alert"><AlertCircle size={16}/><span>{error}</span></div>}
        {enabled === null && <div className="portal-loading-state" style={{ minHeight: 120 }}><Loader2 className="portal-spin" size={22}/></div>}
        {enabled === false && !error && (
          <div className="portal-error-banner" role="alert"><AlertCircle size={16}/><span>Menu photo import is not set up on this server yet. Add a GEMINI_API_KEY (or OPENAI_API_KEY) to the backend settings, then try again.</span></div>
        )}

        {enabled && <>
          <div className="portal-header-actions" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
            <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }}/>
            <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }}/>
            <button type="button" className="portal-secondary-button" onClick={() => fileInput.current?.click()} disabled={busy || photos.length >= MAX_PHOTOS}><ImagePlus size={14}/> Choose photos</button>
            <button type="button" className="portal-secondary-button" onClick={() => cameraInput.current?.click()} disabled={busy || photos.length >= MAX_PHOTOS}><Camera size={14}/> Take photo</button>
            <button type="button" className="portal-primary-button" onClick={() => void readPhotos()} disabled={busy || pending === 0}>
              {reading ? <><Loader2 size={14} className="portal-spin"/> Reading menu…</> : `Read ${pending || ''} photo${pending === 1 ? '' : 's'}`}
            </button>
            <small style={{ color: 'var(--rf-muted)', fontSize: 10 }}>Up to {MAX_PHOTOS} photos. Each takes about 5–20 seconds.</small>
          </div>

          {photos.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              {photos.map((p, i) => (
                <div key={p.id} style={{ width: 120, border: '1px solid var(--rf-border)', borderRadius: 8, padding: 6, fontSize: 9, color: 'var(--rf-muted)' }}>
                  <img src={p.url} alt={`Menu photo ${i + 1}`} style={{ width: '100%', height: 80, objectFit: 'cover', borderRadius: 5 }}/>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                    <span style={{ flex: 1 }}>
                      {p.status === 'waiting' && `Photo ${i + 1}`}
                      {p.status === 'reading' && <><Loader2 size={10} className="portal-spin"/> Reading…</>}
                      {p.status === 'done' && `${p.found} dish${p.found === 1 ? '' : 'es'} found`}
                      {p.status === 'error' && <span style={{ color: '#e8aaa0' }}>{p.message}</span>}
                    </span>
                    {p.status !== 'reading' && !busy && (
                      <button type="button" aria-label="Remove photo" onClick={() => { URL.revokeObjectURL(p.url); setPhotos((prev) => prev.filter((x) => x.id !== p.id)) }} style={{ border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer' }}><Trash2 size={11}/></button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {rows.length > 0 && <>
            <div className="portal-panel-toolbar" style={{ padding: '6px 0' }}>
              <div><strong>Review dishes</strong><small>{rows.length} read · {selected.length} selected · check names, prices and sections before adding</small></div>
              <div className="portal-header-actions">
                <button type="button" className="portal-secondary-button" disabled={busy} onClick={() => setRows((prev) => prev.map((r) => ({ ...r, include: !problems(r) })))}>Select all valid</button>
                <button type="button" className="portal-secondary-button" disabled={busy} onClick={() => setRows((prev) => prev.map((r) => ({ ...r, include: false })))}>Select none</button>
              </div>
            </div>
            <datalist id="menu-import-categories">{categoryOptions.map((c) => <option key={c} value={c}/>)}</datalist>
            <div className="portal-table-scroll" style={{ maxHeight: '46vh', overflow: 'auto' }}>
              <table className="portal-data-table">
                <thead><tr><th>ADD</th><th>DISH</th><th>SECTION</th><th>PRICE (₹)</th><th>TYPE</th><th>DESCRIPTION</th><th></th></tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const problem = problems(r)
                    return (
                      <tr key={r.id} style={r.include ? undefined : { opacity: 0.6 }}>
                        <td><input type="checkbox" aria-label={`Add ${r.name}`} checked={r.include} disabled={busy} onChange={(e) => update(r.id, { include: e.target.checked })}/></td>
                        <td><input value={r.name} maxLength={255} disabled={busy} onChange={(e) => update(r.id, { name: e.target.value })} style={{ width: 190 }}/>{problem && <small style={{ display: 'block', color: '#e8a36a' }}>{problem}</small>}</td>
                        <td><input list="menu-import-categories" value={r.category} maxLength={255} placeholder="Imported" disabled={busy} onChange={(e) => update(r.id, { category: e.target.value })} style={{ width: 140 }}/></td>
                        <td><input type="number" min="0" step="0.01" inputMode="decimal" value={r.price} placeholder="0" disabled={busy} onChange={(e) => update(r.id, { price: e.target.value })} style={{ width: 90 }}/></td>
                        <td><select value={r.foodType} disabled={busy} onChange={(e) => update(r.id, { foodType: e.target.value as Row['foodType'] })}><option value="VEG">Veg</option><option value="NON_VEG">Non-veg</option></select></td>
                        <td><input value={r.description} maxLength={1000} disabled={busy} onChange={(e) => update(r.id, { description: e.target.value })} style={{ width: 220 }}/></td>
                        <td><button type="button" aria-label={`Remove ${r.name}`} disabled={busy} onClick={() => setRows((prev) => prev.filter((x) => x.id !== r.id))} style={{ border: 0, background: 'transparent', color: 'var(--rf-muted)', cursor: 'pointer' }}><Trash2 size={13}/></button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p style={{ margin: '8px 0', color: 'var(--rf-muted)', fontSize: 10 }}>Sections that don't exist yet are created. Dishes without a section go to "Imported". Dishes already on your menu are not added again.</p>
            <button type="button" className="portal-primary-button" onClick={() => void save()} disabled={busy || selected.length === 0}>
              {saving ? <><Loader2 size={15} className="portal-spin"/> Adding…</> : <><Save size={15}/> Add {selected.length} dish{selected.length === 1 ? '' : 'es'}</>}
            </button>
          </>}
          {!reading && photos.some((p) => p.status === 'done') && rows.length === 0 && <div className="portal-empty"><strong>No dishes found</strong><span>Try a closer, well-lit photo of one menu page.</span></div>}
        </>}
      </div>
    </div>
  )
}
