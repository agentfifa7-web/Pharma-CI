import { useCallback, useEffect, useState } from 'react'
import { KeyRound, ShieldOff } from 'lucide-react'
import { useStore } from '../store/useStore'
import { createAccessCode, listAccessCodes, revokeAccessCode } from '../lib/sync'
import { dateTimeFr } from '../lib/format'
import type { AgentAccessCode } from '../types'
import { Button, Card, Input, Notice } from './ui'

/**
 * Codes personnels des agents (administration) : un code par agent, montré une seule fois à sa création.
 * Dès le premier code personnel créé, l'ancien code commun (AGENT_CODE) n'ouvre plus rien.
 */
export default function AgentCodes() {
  const adminCode = useStore((s) => s.adminCode)
  const [codes, setCodes] = useState<AgentAccessCode[]>([])
  const [shared, setShared] = useState(false)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [created, setCreated] = useState<{ name: string; code: string }>()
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
    setBusy(true)
    const res = await createAccessCode(adminCode, name.trim())
    setBusy(false)
    if ('error' in res) return setError(res.error)
    setCreated({ name: res.name, code: res.code })
    setName('')
    void load()
  }
  const revoke = async (c: AgentAccessCode) => {
    if (!window.confirm(`Désactiver le code de ${c.name} ? Il ne verra plus aucune mission sur son téléphone.`)) return
    if (!(await revokeAccessCode(adminCode, c.agentId))) return setError("Le service n'a pas pu désactiver ce code. Réessayez.")
    void load()
  }

  return (
    <Card className="mb-5">
      <p className="flex items-center gap-2 font-bold"><KeyRound size={18} className="text-accent-600" /> Codes d'activation des agents</p>
      <p className="mt-1 text-sm text-slate-600">
        Créez un code pour chaque agent et donnez-le-lui : dans l'espace Agent, onglet « Première connexion », il le saisit avec
        son numéro de téléphone et choisit son mot de passe. Le code ne sert qu'une fois ; ensuite l'agent se connecte avec son
        numéro et son mot de passe. Il ne voit que les missions libres (sans le nom, le téléphone ni l'adresse du patient) et
        les siennes. Si un agent s'en va, désactivez-le ici : il ne peut plus se connecter.
      </p>
      {shared && (
        <Notice tone="orange" className="mt-3">
          L'ancien code commun fonctionne encore. Il sera refusé dès que vous aurez créé le premier code personnel : créez un
          code pour chaque agent et donnez-le-lui avant.
        </Notice>
      )}
      {error && <p className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
      {created && (
        <div className="mt-3 rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <p className="text-sm text-emerald-900">Code d'activation de <b>{created.name}</b> (notez-le maintenant, il ne sera plus affiché) :</p>
          <p className="mt-1 font-mono text-2xl font-extrabold tracking-widest text-emerald-900 select-all">{created.code}</p>
          <button onClick={() => setCreated(undefined)} className="mt-2 text-xs font-semibold text-emerald-800 underline">J'ai noté le code</button>
        </div>
      )}
      <div className="mt-3 flex gap-2">
        <Input className="flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom de l'agent" aria-label="Nom de l'agent" />
        <Button disabled={busy || name.trim().length < 2} onClick={() => void create()}>Créer son code</Button>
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
