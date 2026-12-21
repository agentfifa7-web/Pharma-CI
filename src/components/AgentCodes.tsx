import { useCallback, useEffect, useState } from 'react'
import { KeyRound, ShieldOff } from 'lucide-react'
import { useStore } from '../store/useStore'
import { listAccessCodes, revokeAccessCode } from '../lib/sync'
import { createAccount } from '../lib/auth'
import { CI_PHONE_HINT, normalizeCiPhone } from '../lib/phone'
import { dateTimeFr } from '../lib/format'
import type { AgentAccessCode } from '../types'
import { Button, Card, Input, Notice } from './ui'

/**
 * Comptes des agents (administration) : l'administratrice crée le compte de chaque agent (nom + numéro) ; le service
 * donne un mot de passe provisoire, montré une seule fois, que l'agent change ensuite dans son profil.
 * Désactiver un agent ici coupe son accès. Dès le premier agent créé, l'ancien code commun (AGENT_CODE) n'ouvre plus rien.
 */
export default function AgentCodes() {
  const adminCode = useStore((s) => s.adminCode)
  const [codes, setCodes] = useState<AgentAccessCode[]>([])
  const [shared, setShared] = useState(false)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [created, setCreated] = useState<{ name: string; phone: string; password: string }>()
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!adminCode) return
    const res = await listAccessCodes(adminCode)
    if ('error' in res) setError(res.error)
    else {
      setError('')
      setCodes(res.codes)
      setShared(res.sharedCodeAccepted)
    }
  }, [adminCode])
  useEffect(() => { void load() }, [load])

  if (!adminCode) return null

  const create = async () => {
    if (!normalizeCiPhone(phone)) return setError(CI_PHONE_HINT)
    setBusy(true)
    const res = await createAccount(adminCode, 'agent', name.trim(), phone)
    setBusy(false)
    if (!res.ok) return setError(res.error)
    setError('')
    setCreated({ name: res.user.name, phone: normalizeCiPhone(res.user.phone) ?? res.user.phone, password: res.temporaryPassword })
    setName('')
    setPhone('')
    void load()
  }
  const revoke = async (c: AgentAccessCode) => {
    if (!window.confirm(`Désactiver l'agent ${c.name} ? Il ne pourra plus se connecter ni voir de mission.`)) return
    if (!(await revokeAccessCode(adminCode, c.agentId))) return setError("Le service n'a pas pu désactiver cet agent. Réessayez.")
    void load()
  }

  return (
    <Card className="mb-5">
      <p className="flex items-center gap-2 font-bold"><KeyRound size={18} className="text-accent-600" /> Comptes des agents</p>
      <p className="mt-1 text-sm text-slate-600">
        C'est vous qui créez le compte de chaque agent : son nom et son numéro de téléphone. PHARMA CI donne un mot de passe
        provisoire : donnez-le à l'agent avec son numéro. Il se connecte dans l'espace Agent, puis change son mot de passe dans
        « Mon compte ». Il ne voit que les missions libres (sans le nom, le téléphone ni l'adresse du patient) et les siennes.
        Si un agent s'en va, désactivez-le ici : il ne peut plus se connecter.
      </p>
      {shared && (
        <Notice tone="orange" className="mt-3">
          L'ancien code commun fonctionne encore. Il sera refusé dès que vous aurez créé le premier compte agent : créez un
          compte pour chaque agent et donnez-lui ses informations de connexion avant.
        </Notice>
      )}
      {error && <p className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
      {created && (
        <div className="mt-3 rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <p className="text-sm text-emerald-900">Compte de <b>{created.name}</b> créé. Donnez-lui ces informations (le mot de passe ne sera plus affiché) :</p>
          <p className="mt-1 text-sm text-emerald-900">Numéro : <b>{created.phone}</b></p>
          <p className="text-sm text-emerald-900">Mot de passe provisoire :</p>
          <p className="font-mono text-2xl font-extrabold tracking-widest text-emerald-900 select-all">{created.password}</p>
          <p className="mt-1 text-xs text-emerald-800">Adresse : www.pharma-ci.org/agent</p>
          <button onClick={() => setCreated(undefined)} className="mt-2 text-xs font-semibold text-emerald-800 underline">J'ai noté</button>
        </div>
      )}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Input className="flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom de l'agent" aria-label="Nom de l'agent" />
        <Input className="flex-1" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Son numéro (07 08 09 10 11)" aria-label="Numéro de l'agent" />
        <Button disabled={busy || name.trim().length < 2 || !phone.trim()} onClick={() => void create()}>Créer son compte</Button>
      </div>
      {codes.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100">
          {codes.map((c) => (
            <li key={c.agentId} className="flex items-center gap-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{c.name}</p>
                <p className="text-xs text-slate-500">Créé le {dateTimeFr(c.createdAt)}{c.revokedAt ? ` · désactivé le ${dateTimeFr(c.revokedAt)}` : ''}</p>
              </div>
              {c.active ? (
                <button onClick={() => void revoke(c)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"><ShieldOff size={14} /> Désactiver</button>
              ) : (
                <span className="text-xs font-semibold text-slate-500">Désactivé</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
