import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { KeyRound, LogOut, UserCheck } from 'lucide-react'
import { useStore } from '../store/useStore'
import { changePassword, ROLE_LABEL } from '../lib/auth'
import { normalizeCiPhone } from '../lib/phone'
import { Badge, Button, Card, Input } from './ui'

/** Compte connecté sur ce téléphone : qui, déconnexion, changement de mot de passe. */
export default function AccountCard({ className }: { className?: string }) {
  const account = useStore((s) => s.account)
  const signOut = useStore((s) => s.signOut)
  const navigate = useNavigate()
  const [pwOpen, setPwOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>()
  const [busy, setBusy] = useState(false)
  if (!account) return null
  const { user } = account

  const savePassword = async () => {
    if (next.length < 6) return setMsg({ ok: false, text: 'Le nouveau mot de passe doit contenir au moins 6 caractères.' })
    setBusy(true)
    const r = await changePassword(account.token, current, next)
    setBusy(false)
    if (!r.ok) return setMsg({ ok: false, text: r.error })
    setMsg({ ok: true, text: 'Mot de passe changé. Vos autres appareils devront se reconnecter.' })
    setCurrent('')
    setNext('')
    setPwOpen(false)
  }

  return (
    <Card className={className}>
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-50 text-brand-600"><UserCheck size={20} /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{user.name}</p>
          <p className="text-sm text-slate-500">{normalizeCiPhone(user.phone) ?? user.phone} · <Badge tone={user.role === 'admin' ? 'red' : user.role === 'agent' ? 'orange' : 'green'}>{ROLE_LABEL[user.role]}</Badge></p>
        </div>
        <Button variant="outline" size="sm" onClick={() => { void signOut(); navigate('/connexion') }}><LogOut size={14} /> Se déconnecter</Button>
      </div>
      {msg && <p className={`mt-2 text-sm font-semibold ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}
      {pwOpen ? (
        <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void savePassword() }}>
          <Input label="Mot de passe actuel" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          <Input label="Nouveau mot de passe" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          <Button type="submit" disabled={busy || !current || !next}>Changer</Button>
        </form>
      ) : (
        <button onClick={() => { setPwOpen(true); setMsg(undefined) }} className="mt-3 flex items-center gap-1 text-sm font-semibold text-brand-600 hover:underline"><KeyRound size={14} /> Changer mon mot de passe</button>
      )}
    </Card>
  )
}
