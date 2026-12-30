import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { AlertCircle, KeyRound, Loader2, Pencil, Plus, Power, RefreshCw, Save, Users, X } from 'lucide-react'
import { useRestaurant } from '../../context/RestaurantContext'
import { PasswordInput } from '../../components/common/PasswordInput'
import {
  ApiError,
  createStaff,
  deactivateStaff,
  listStaff,
  reactivateStaff,
  resetStaffPassword,
  updateStaff,
} from '../../utils/api'
import type { StaffMemberDTO, StaffRole } from '../../utils/api'

const ROLE_OPTIONS: Array<{ value: StaffRole; label: string }> = [
  { value: 'MANAGER', label: 'Manager' },
  { value: 'CASHIER', label: 'Cashier' },
  { value: 'WAITER', label: 'Waiter' },
  { value: 'KITCHEN_STAFF', label: 'Kitchen Staff' },
]

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  RESTAURANT_ADMIN: 'Restaurant Admin',
  MANAGER: 'Manager',
  CASHIER: 'Cashier',
  WAITER: 'Waiter',
  KITCHEN_STAFF: 'Kitchen Staff',
}

/** Must match STAFF_MIN_PASSWORD_LENGTH in backend/src/utils/password-policy.ts */
const MIN_PASSWORD = 8
const MAX_PASSWORD = 128

/** Mirrors the server policy for instant feedback. The server is authoritative. */
function passwordProblems(password: string, email: string): string[] {
  const problems: string[] = []
  if (password.length < MIN_PASSWORD) problems.push(`At least ${MIN_PASSWORD} characters`)
  if (password.length > MAX_PASSWORD) problems.push(`At most ${MAX_PASSWORD} characters`)
  if (password !== password.trim()) problems.push('No leading or trailing spaces')
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length
  if (classes < 3) problems.push('Use 3 of: lowercase, uppercase, digit, symbol')
  const local = email.trim().split('@')[0] ?? ''
  if (local.length >= 3 && password.toLowerCase().includes(local.toLowerCase())) {
    problems.push('Must not contain the email name')
  }
  return problems
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) return 'Unable to reach the server. Check your connection and try again.'
    if (error.details?.length) return error.details.map((d) => d.message).join('. ')
    return error.message
  }
  return fallback
}

interface CreateForm { name: string; email: string; password: string; confirm: string; role: StaffRole; branchId: string }
interface EditForm { member: StaffMemberDTO; name: string; role: StaffRole; branchId: string }
interface ResetForm { member: StaffMemberDTO; password: string; confirm: string }

export function AdminStaffPage() {
  const { activeRestaurant, branches } = useRestaurant()
  const restaurantId = activeRestaurant?.id ?? null
  const activeBranches = useMemo(() => branches.filter((b) => b.isActive), [branches])

  const [staff, setStaff] = useState<StaffMemberDTO[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [createForm, setCreateForm] = useState<CreateForm | null>(null)
  const [editForm, setEditForm] = useState<EditForm | null>(null)
  const [resetForm, setResetForm] = useState<ResetForm | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const load = useCallback(async () => {
    if (!restaurantId) return
    setIsLoading(true)
    setError(null)
    try {
      setStaff(await listStaff(restaurantId))
    } catch (err) {
      setError(errorMessage(err, 'Failed to load staff'))
    } finally {
      setIsLoading(false)
    }
  }, [restaurantId])

  useEffect(() => { void load() }, [load])

  function replaceMember(member: StaffMemberDTO) {
    setStaff((list) => {
      const exists = list.some((m) => m.id === member.id)
      return exists ? list.map((m) => (m.id === member.id ? member : m)) : [...list, member]
    })
  }

  function openCreate() {
    setFormError(null)
    setCreateForm({ name: '', email: '', password: '', confirm: '', role: 'WAITER', branchId: activeBranches[0]?.id ?? '' })
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!restaurantId || !createForm) return
    const problems = passwordProblems(createForm.password, createForm.email)
    if (problems.length) return setFormError(`Password: ${problems.join('. ')}.`)
    if (createForm.password !== createForm.confirm) return setFormError('Passwords do not match.')
    if (!createForm.branchId) return setFormError('Select a branch.')

    setIsSaving(true)
    setFormError(null)
    try {
      const member = await createStaff(restaurantId, {
        name: createForm.name.trim(),
        email: createForm.email.trim(),
        password: createForm.password,
        role: createForm.role,
        branchId: createForm.branchId,
      })
      replaceMember(member)
      setCreateForm(null)
      setNotice(`Account created for ${member.email}. Share the password with them directly; they sign in at /staff/login.`)
    } catch (err) {
      setFormError(
        err instanceof ApiError && err.status === 409
          ? 'An account with this email already exists. Use a different email.'
          : errorMessage(err, 'Failed to create staff account')
      )
    } finally {
      setIsSaving(false)
    }
  }

  function openEdit(member: StaffMemberDTO) {
    setFormError(null)
    const role = ROLE_OPTIONS.some((r) => r.value === member.role) ? (member.role as StaffRole) : 'WAITER'
    setEditForm({ member, name: member.name, role, branchId: member.branchId ?? activeBranches[0]?.id ?? '' })
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!restaurantId || !editForm) return
    setIsSaving(true)
    setFormError(null)
    try {
      const member = await updateStaff(restaurantId, editForm.member.id, {
        name: editForm.name.trim(),
        role: editForm.role,
        branchId: editForm.branchId,
      })
      replaceMember(member)
      setEditForm(null)
      setNotice(`Updated ${member.name}.`)
    } catch (err) {
      setFormError(errorMessage(err, 'Failed to update staff member'))
    } finally {
      setIsSaving(false)
    }
  }

  function openReset(member: StaffMemberDTO) {
    setFormError(null)
    setResetForm({ member, password: '', confirm: '' })
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!restaurantId || !resetForm) return
    const problems = passwordProblems(resetForm.password, resetForm.member.email)
    if (problems.length) return setFormError(`Password: ${problems.join('. ')}.`)
    if (resetForm.password !== resetForm.confirm) return setFormError('Passwords do not match.')

    setIsSaving(true)
    setFormError(null)
    try {
      await resetStaffPassword(restaurantId, resetForm.member.id, resetForm.password)
      setNotice(`Password reset for ${resetForm.member.email}. They were signed out everywhere.`)
      setResetForm(null)
    } catch (err) {
      setFormError(errorMessage(err, 'Failed to reset password'))
    } finally {
      setIsSaving(false)
    }
  }

  async function toggleActive(member: StaffMemberDTO) {
    if (!restaurantId) return
    if (member.isActive && !window.confirm(`Deactivate ${member.name}? They will be signed out immediately.`)) return
    setBusyId(member.id)
    setError(null)
    try {
      const updated = member.isActive
        ? await deactivateStaff(restaurantId, member.id)
        : await reactivateStaff(restaurantId, member.id)
      replaceMember(updated)
      setNotice(updated.isActive ? `${updated.name} can sign in again.` : `${updated.name} was deactivated and signed out.`)
    } catch (err) {
      setError(errorMessage(err, 'Failed to update account status'))
    } finally {
      setBusyId(null)
    }
  }

  const closeForms = () => { if (!isSaving) { setCreateForm(null); setEditForm(null); setResetForm(null); setFormError(null) } }

  if (!restaurantId) {
    return <>
      <Header />
      <div className="portal-loading-state"><Loader2 className="portal-spin" size={24} /><span>Loading restaurant...</span></div>
    </>
  }

  return <>
    <Header action={<div className="portal-header-actions">
      <button className="portal-secondary-button" onClick={() => void load()} disabled={isLoading}><RefreshCw size={14} className={isLoading ? 'portal-spin' : ''} /> Refresh</button>
      <button className="portal-primary-button" onClick={openCreate} disabled={activeBranches.length === 0}><Plus size={15} /> Add staff</button>
    </div>} />

    {notice && <div className="portal-callout"><span className="portal-callout-dot" />{notice}<button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" style={{ marginLeft: 'auto', padding: 4, border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer' }}><X size={14} /></button></div>}
    {error && <div className="portal-error-banner"><AlertCircle size={16} /><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss error"><X size={14} /></button></div>}
    {activeBranches.length === 0 && !isLoading && <div className="portal-callout"><span className="portal-callout-dot" />Create an active branch before adding staff.</div>}

    <section className="portal-panel">
      <div className="portal-panel-toolbar"><div><strong>Team members</strong><small>{staff.length} account{staff.length === 1 ? '' : 's'} in {activeRestaurant?.name}</small></div></div>
      {isLoading && staff.length === 0 ? (
        <div className="portal-loading-state"><Loader2 className="portal-spin" size={24} /><span>Loading staff...</span></div>
      ) : staff.length === 0 ? (
        <div className="portal-empty"><Users /><strong>No staff accounts yet</strong><span>Use "Add staff" to create an account for a team member.</span></div>
      ) : (
        <div className="portal-table-scroll">
          <table className="portal-data-table">
            <thead><tr><th>NAME</th><th>EMAIL</th><th>ROLE</th><th>BRANCH</th><th>STATUS</th><th>ACTIONS</th></tr></thead>
            <tbody>
              {staff.map((m) => {
                const manageable = !m.isAdmin && !m.isSelf
                return <tr key={m.id}>
                  <td><strong>{m.name}</strong>{m.isSelf && <small>You</small>}</td>
                  <td>{m.email}</td>
                  <td>{m.role ? ROLE_LABELS[m.role] ?? m.role : '—'}</td>
                  <td>{m.branchName ?? '—'}</td>
                  <td><span className={`portal-status-pill ${m.isActive ? 'portal-status-completed' : 'portal-status-cancelled'}`}>{m.isActive ? 'Active' : 'Inactive'}</span></td>
                  <td>
                    {manageable ? <div className="portal-filter-row">
                      <button className="portal-secondary-button" onClick={() => openEdit(m)} disabled={busyId === m.id}><Pencil size={13} /> Edit</button>
                      <button className="portal-secondary-button" onClick={() => openReset(m)} disabled={busyId === m.id}><KeyRound size={13} /> Reset password</button>
                      <button className={`portal-secondary-button${m.isActive ? ' portal-danger-action' : ''}`} onClick={() => void toggleActive(m)} disabled={busyId === m.id}>
                        {busyId === m.id ? <Loader2 size={13} className="portal-spin" /> : <Power size={13} />} {m.isActive ? 'Deactivate' : 'Reactivate'}
                      </button>
                    </div> : <small>{m.isAdmin ? 'Administrator' : ''}</small>}
                  </td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>

    {createForm && <div className="portal-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeForms()}>
      <form className="portal-form-card" onSubmit={submitCreate}>
        <button className="portal-modal-close" type="button" onClick={closeForms} aria-label="Close" disabled={isSaving}><X size={17} /></button>
        <span className="portal-page-eyebrow">STAFF · NEW ACCOUNT</span>
        <h2>Add a staff member</h2>
        {formError && <div className="portal-error-banner" role="alert"><AlertCircle size={16} /><span>{formError}</span></div>}
        <label className="portal-field">Full name<input required maxLength={255} value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} disabled={isSaving} autoComplete="off" /></label>
        <label className="portal-field">Email<input required type="email" maxLength={254} value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} disabled={isSaving} autoComplete="off" /></label>
        <label className="portal-field">Password<PasswordInput required maxLength={MAX_PASSWORD} value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} disabled={isSaving} autoComplete="new-password" /><small>{MIN_PASSWORD}+ characters with 3 of: lowercase, uppercase, digit, symbol.</small></label>
        <label className="portal-field">Confirm password<PasswordInput required maxLength={MAX_PASSWORD} value={createForm.confirm} onChange={(e) => setCreateForm({ ...createForm, confirm: e.target.value })} disabled={isSaving} autoComplete="new-password" /></label>
        <label className="portal-field">Role<select value={createForm.role} onChange={(e) => setCreateForm({ ...createForm, role: e.target.value as StaffRole })} disabled={isSaving}>{ROLE_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
        <label className="portal-field">Branch<select required value={createForm.branchId} onChange={(e) => setCreateForm({ ...createForm, branchId: e.target.value })} disabled={isSaving}>{activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <button className="portal-primary-button" type="submit" disabled={isSaving}>{isSaving ? <><Loader2 size={15} className="portal-spin" /> Creating...</> : <><Save size={15} /> Create account</>}</button>
      </form>
    </div>}

    {editForm && <div className="portal-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeForms()}>
      <form className="portal-form-card" onSubmit={submitEdit}>
        <button className="portal-modal-close" type="button" onClick={closeForms} aria-label="Close" disabled={isSaving}><X size={17} /></button>
        <span className="portal-page-eyebrow">STAFF · {editForm.member.email}</span>
        <h2>Edit staff member</h2>
        {formError && <div className="portal-error-banner" role="alert"><AlertCircle size={16} /><span>{formError}</span></div>}
        <label className="portal-field">Full name<input required maxLength={255} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} disabled={isSaving} /></label>
        <label className="portal-field">Role<select value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value as StaffRole })} disabled={isSaving}>{ROLE_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
        <label className="portal-field">Branch<select required value={editForm.branchId} onChange={(e) => setEditForm({ ...editForm, branchId: e.target.value })} disabled={isSaving}>
          {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          {editForm.branchId && !activeBranches.some((b) => b.id === editForm.branchId) && <option value={editForm.branchId}>{editForm.member.branchName ?? 'Current branch'} (inactive)</option>}
        </select></label>
        <button className="portal-primary-button" type="submit" disabled={isSaving}>{isSaving ? <><Loader2 size={15} className="portal-spin" /> Saving...</> : <><Save size={15} /> Save changes</>}</button>
      </form>
    </div>}

    {resetForm && <div className="portal-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeForms()}>
      <form className="portal-form-card" onSubmit={submitReset}>
        <button className="portal-modal-close" type="button" onClick={closeForms} aria-label="Close" disabled={isSaving}><X size={17} /></button>
        <span className="portal-page-eyebrow">STAFF · {resetForm.member.email}</span>
        <h2>Reset password</h2>
        <p>The staff member will be signed out of every device. Share the new password with them directly.</p>
        {formError && <div className="portal-error-banner" role="alert"><AlertCircle size={16} /><span>{formError}</span></div>}
        <label className="portal-field">New password<PasswordInput required maxLength={MAX_PASSWORD} value={resetForm.password} onChange={(e) => setResetForm({ ...resetForm, password: e.target.value })} disabled={isSaving} autoComplete="new-password" /><small>{MIN_PASSWORD}+ characters with 3 of: lowercase, uppercase, digit, symbol.</small></label>
        <label className="portal-field">Confirm new password<PasswordInput required maxLength={MAX_PASSWORD} value={resetForm.confirm} onChange={(e) => setResetForm({ ...resetForm, confirm: e.target.value })} disabled={isSaving} autoComplete="new-password" /></label>
        <button className="portal-primary-button" type="submit" disabled={isSaving}>{isSaving ? <><Loader2 size={15} className="portal-spin" /> Resetting...</> : <><KeyRound size={15} /> Reset password</>}</button>
      </form>
    </div>}
  </>
}

function Header({ action }: { action?: ReactNode }) {
  return <header className="portal-page-heading"><div><span className="portal-page-eyebrow">ADMIN · PEOPLE</span><h1>Staff & permissions</h1><p>Create staff accounts, assign a role and branch, and control access. Staff sign in at /staff/login.</p></div>{action}</header>
}
