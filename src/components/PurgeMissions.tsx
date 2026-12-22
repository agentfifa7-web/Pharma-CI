import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useStore } from '../store/useStore'
import { purgeAccounts } from '../lib/auth'
import { Button, Card, Input, Notice } from './ui'

/** Admin → Missions : efface toutes les commandes (et signalements au support) sur le service et sur tous les téléphones. */
export default function PurgeMissions() {
  const adminCode = useStore((s) => s.adminCode)
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>()
  if (!adminCode) return null

  const run = async () => {
    setBusy(true)
    const r = await purgeAccounts(adminCode, true, false)
    setBusy(false)
    setWord('')
    if (!r.ok) return setMsg({ ok: false, text: r.error })
    useStore.getState().dropMissions((m) => !!m.remote)
    setMsg({ ok: true, text: `C'est fait : ${r.missions} mission(s) et ${r.tickets} signalement(s) effacés. Les téléphones des patients et des agents les retirent dans la minute qui suit.` })
  }

  return (
    <Card className="mt-6 border-red-200">
      <p className="flex items-center gap-2 font-bold text-red-700"><Trash2 size={18} /> Effacer toutes les missions</p>
      <p className="mt-1 text-sm text-slate-600">
        Supprime définitivement toutes les missions (commandes) et tous les signalements au support, sur le service et sur les
        téléphones. Les comptes ne sont pas touchés. Cette action ne peut pas être annulée.
      </p>
      {msg && <Notice tone={msg.ok ? 'green' : 'red'} className="mt-3">{msg.text}</Notice>}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input className="flex-1" value={word} onChange={(e) => setWord(e.target.value)} placeholder="Tapez EFFACER pour confirmer" aria-label="Confirmation de l'effacement des missions" />
        <Button variant="danger" disabled={busy || word.trim().toUpperCase() !== 'EFFACER'} onClick={() => void run()}><Trash2 size={14} /> Effacer les missions</Button>
      </div>
    </Card>
  )
}
