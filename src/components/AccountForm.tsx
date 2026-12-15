import { useState } from 'react'
import { Eye, EyeOff, KeyRound, LogIn, UserPlus } from 'lucide-react'
import { useStore } from '../store/useStore'
import { activate, login, logoutRemote, register, ROLE_LABEL, type Account, type AccountRole } from '../lib/auth'
import { CI_PHONE_HINT, normalizeCiPhone } from '../lib/phone'
import { syncOnce } from '../lib/syncEngine'
import { Button, Card, Input, cx } from './ui'

/**
 * Formulaire de connexion commun aux trois espaces :
 *  - login          : numéro de téléphone + mot de passe (patients, agents, administration)
 *  - register       : création d'un compte patient
 *  - activate-agent : première connexion d'un agent, avec le code d'activation remis par l'administration
 *  - activate-admin : création du compte administrateur, avec le code administrateur (ADMIN_CODE)
 */
export type AccountMode = 'login' | 'register' | 'activate-agent' | 'activate-admin'

const TAB: Record<AccountMode, { label: string; icon: React.ReactNode }> = {
  login: { label: 'Se connecter', icon: <LogIn size={16} /> },
  register: { label: 'Créer un compte', icon: <UserPlus size={16} /> },
  'activate-agent': { label: 'Première connexion', icon: <KeyRound size={16} /> },
  'activate-admin': { label: 'Créer le compte admin', icon: <KeyRound size={16} /> },
}

export default function AccountForm({
  modes,
  requireRole,
  title,
  intro,
  onDone,
}: {
  modes: AccountMode[]
  /** Espace réservé (agent ou administration) : un autre type de compte est refusé. */
  requireRole?: AccountRole
  title?: string
  intro?: string
  onDone?: (account: Account) => void
}) {
  const signIn = useStore((s) => s.signIn)
  const [mode, setMode] = useState<AccountMode>(modes[0]!)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const creating = mode !== 'login'
  const phoneOk = !!normalizeCiPhone(phone)

  const submit = async () => {
    setError('')
    if (!phoneOk) return setError(CI_PHONE_HINT)
    if (creating && password.length < 6) return setError('Choisissez un mot de passe d’au moins 6 caractères.')
    if (creating && password !== confirm) return setError('Les deux mots de passe ne sont pas identiques.')
    if ((mode === 'register' || mode === 'activate-admin') && name.trim().length < 2) return setError('Indiquez votre nom.')
    if (mode.startsWith('activate') && !code.trim()) return setError(mode === 'activate-agent' ? "Saisissez le code d'activation remis par PHARMA CI." : 'Saisissez le code administrateur.')
    setBusy(true)
    const res =
      mode === 'login'
        ? await login(phone, password)
        : mode === 'register'
          ? await register(name.trim(), phone, password)
          : await activate(mode === 'activate-agent' ? 'agent' : 'admin', code.trim(), name.trim(), phone, password)
    setBusy(false)
    if (!res.ok) return setError(res.error)
    const account = { token: res.token, user: res.user }
    if (requireRole && account.user.role !== requireRole) {
      void logoutRemote(account.token)
      return setError(
        requireRole === 'agent'
          ? `Ce numéro a un compte ${ROLE_LABEL[account.user.role].toLowerCase()}, pas un compte agent. Première connexion d'un agent : onglet « Première connexion » avec le code remis par PHARMA CI.`
          : "Ce compte n'est pas un compte administrateur.",
      )
    }
    signIn(account)
    setPassword('')
    setConfirm('')
    setCode('')
    void syncOnce()
    onDone?.(account)
  }

  return (
    <Card>
      {title && <p className="text-lg font-bold">{title}</p>}
      {intro && <p className="mt-1 text-sm text-slate-600">{intro}</p>}
      {modes.length > 1 && (
        <div className="mt-3 flex rounded-xl bg-slate-100 p-1 text-sm font-semibold">
          {modes.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => { setMode(m); setError('') }}
              className={cx('flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2', mode === m ? 'bg-white text-ink shadow-sm' : 'text-slate-500')}
            >
              {TAB[m].icon}{TAB[m].label}
            </button>
          ))}
        </div>
      )}
      <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        {mode === 'activate-agent' && (
          <Input label="Code d'activation (remis par PHARMA CI)" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoComplete="off" placeholder="Ex. K7PQ3ZM9XR" />
        )}
        {mode === 'activate-admin' && (
          <Input label="Code administrateur" type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
        )}
        {creating && (
          <Input label={mode === 'activate-agent' ? 'Votre nom complet (facultatif)' : 'Votre nom complet'} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Ex. Awa Koné" />
        )}
        <div>
          <Input label="Numéro de téléphone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="07 08 09 10 11" />
          {phone && !phoneOk && <p className="mt-1 text-xs text-slate-500">{CI_PHONE_HINT}</p>}
        </div>
        <div className="relative">
          <Input
            label={creating ? 'Choisissez un mot de passe (6 caractères au moins)' : 'Mot de passe'}
            type={show ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={creating ? 'new-password' : 'current-password'}
          />
          <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-3 bottom-2.5 text-slate-400" aria-label={show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}>
            {show ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {creating && (
          <Input label="Retapez le mot de passe" type={show ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        )}
        {error && <p className="text-sm font-semibold text-red-600">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? 'Un instant…' : TAB[mode].label}
        </Button>
        {mode === 'login' && (
          <p className="text-xs text-slate-500">
            Mot de passe oublié ? Contactez le support PHARMA CI (menu « Contacter le support ») : l'administration vous donnera un mot de passe provisoire.
          </p>
        )}
      </form>
    </Card>
  )
}
