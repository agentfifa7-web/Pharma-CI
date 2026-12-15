import { useState } from 'react'
import { KeyRound, UserCheck } from 'lucide-react'
import { useStore } from '../store/useStore'
import { Button, Card, Input, Notice } from './ui'
import { syncOnce } from '../lib/syncEngine'
import AccountForm from './AccountForm'
import { normalizeCiPhone } from '../lib/phone'

/**
 * Accès de ce téléphone aux missions partagées.
 *  - Agent : connexion avec son compte (numéro + mot de passe) ; première fois, le code d'activation remis par PHARMA CI.
 *  - Admin : l'administratrice connectée voit les agents et missions de tous les téléphones.
 */
export default function AccessCard({ code, error, admin }: { code: string; error?: string; admin?: boolean }) {
  const account = useStore((s) => s.account)
  const setAgentCode = useStore((s) => s.setAgentCode)
  const signOut = useStore((s) => s.signOut)
  const [draft, setDraft] = useState('')
  const viaAccount = !!account && code === account.token

  if (code && !error) {
    return (
      <Notice tone="green" icon={viaAccount ? <UserCheck size={16} /> : <KeyRound size={16} />} className="mb-4">
        {viaAccount
          ? <>Connecté : <b>{account.user.name}</b> ({normalizeCiPhone(account.user.phone) ?? account.user.phone}). </>
          : null}
        {admin ? 'Agents et missions de tous les téléphones.' : 'Ce téléphone reçoit les missions des patients.'}{' '}
        {viaAccount
          ? <button onClick={() => void signOut()} className="font-semibold underline">Se déconnecter</button>
          : <button onClick={() => setAgentCode('')} className="font-semibold underline">{admin ? 'Changer' : 'Passer à la connexion par compte'}</button>}
      </Notice>
    )
  }

  // Administration : connectée par AdminGate (son compte sert aussi d'accès aux missions). Ancien code seulement en secours.
  if (admin) {
    return (
      <Card className="mb-4 border-accent-300">
        <p className="flex items-center gap-2 font-bold"><KeyRound size={18} className="text-accent-600" /> Accès aux missions partagées</p>
        <p className="mt-1 text-sm text-slate-600">Reconnectez-vous (bouton de déconnexion en haut, puis connexion) ou saisissez le code administrateur.</p>
        {error && <p className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
        <div className="mt-3 flex gap-2">
          <Input className="flex-1" type="password" autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Code administrateur" />
          <Button disabled={!draft.trim()} onClick={() => { setAgentCode(draft); setDraft(''); void syncOnce() }}>Valider</Button>
        </div>
      </Card>
    )
  }

  return (
    <div className="mb-4">
      {error && <Notice tone="red" className="mb-3">{error}</Notice>}
      <AccountForm
        modes={['login', 'activate-agent']}
        requireRole="agent"
        title="Connexion agent PHARMA CI"
        intro="Connectez-vous avec votre numéro de téléphone et votre mot de passe. Première fois : onglet « Première connexion » avec le code d'activation remis par PHARMA CI (il ne sert qu'une fois)."
      />
    </div>
  )
}
