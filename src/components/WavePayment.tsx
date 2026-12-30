import { useEffect, useState } from 'react'
import { ExternalLink, Wallet } from 'lucide-react'
import type { Mission, PaymentSettings } from '../types'
import { useStore } from '../store/useStore'
import { getPaymentSettings } from '../lib/sync'
import { fcfa } from '../lib/format'
import { duePayment } from '../lib/pricing'
import { withDefaultWave } from '../data/wave'
import { Button, Card, Input, Notice } from './ui'

/**
 * Paiement Wave AVANT l'achat : le patient paie avec le QR code marchand de PHARMA CI, puis indique la référence
 * de sa transaction. PHARMA CI la vérifie dans Wave Business ; la mission part ensuite chez les agents.
 * Sert aussi à payer la différence quand la facture de la pharmacie dépasse l'estimation.
 */
export default function WavePayment({ mission: m }: { mission: Mission }) {
  const declarePayment = useStore((s) => s.declarePayment)
  const [settings, setSettings] = useState<PaymentSettings>()
  const [reference, setReference] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void getPaymentSettings().then((s) => setSettings(withDefaultWave(s))) }, [])

  const due = duePayment(m)
  const { amount } = due
  const extra = m.status === 'ecart_prix'
  const declared = !!due.reference && !due.refusedNote
  const send = async () => {
    setSending(true)
    setError('')
    const res = await declarePayment(m.id, reference)
    setSending(false)
    if (!res.ok) setError(`${res.error ?? 'Envoi impossible'}. Vérifiez votre connexion puis réessayez.`)
    else setReference('')
  }

  return (
    <Card className="mb-4 border-sky-300">
      <p className="flex items-center gap-2 text-lg font-extrabold"><Wallet size={20} className="text-sky-600" /> Payez {fcfa(amount)} par Wave</p>
      <p className="mt-1 text-sm text-slate-600">
        {extra
          ? <>C'est la <b>différence</b> entre la facture de la pharmacie et ce que vous avez déjà payé. Dès que PHARMA CI l'a vérifiée, l'agent vous livre.</>
          : <>Le paiement se fait <b>avant l'achat</b> des médicaments. Dès que PHARMA CI a vérifié votre paiement, la mission part chez les agents.</>}
      </p>

      {due.refusedNote && (
        <Notice tone="red" className="mt-3"><b>Paiement non trouvé.</b> {due.refusedNote}</Notice>
      )}

      {declared ? (
        <Notice tone="blue" className="mt-3">
          <b>Paiement en cours de vérification.</b> Référence envoyée : <span className="font-mono">{due.reference}</span>. Vous serez prévenu ici dès
          que PHARMA CI l'aura confirmé (en général en quelques minutes, aux heures d'ouverture).
        </Notice>
      ) : (
        <>
          <ol className="mt-3 space-y-3 text-sm">
            <li>
              <b>1.</b> Payez <b>{fcfa(amount)}</b> à PHARMA CI avec Wave.
              {settings === undefined ? (
                <p className="mt-2 text-xs text-slate-500">Chargement…</p>
              ) : (
                <>
                  {settings.waveLink && (
                    <>
                      <a href={settings.waveLink} target="_blank" rel="noreferrer" className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-3 text-base font-bold text-white shadow-md shadow-sky-500/25 hover:bg-sky-600">
                        🌊 Payer avec Wave sur ce téléphone <ExternalLink size={16} />
                      </a>
                      <p className="mt-1 text-center text-xs text-slate-500">L'application Wave s'ouvre : saisissez le montant de {fcfa(amount)} et validez.</p>
                    </>
                  )}
                  {settings.waveQr && (
                    <details className="mt-2" open={!settings.waveLink}>
                      <summary className="cursor-pointer text-center text-xs font-semibold text-sky-700">{settings.waveLink ? 'Ou scannez le QR code depuis un autre téléphone' : 'Scannez ce QR code avec Wave'}</summary>
                      <img src={settings.waveQr} alt="QR code Wave de PHARMA CI" className="mx-auto mt-2 w-56 max-w-full rounded-xl bg-white p-2 ring-1 ring-slate-200" />
                    </details>
                  )}
                  {!settings.waveLink && !settings.waveQr && (
                    <p className="mt-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">Le moyen de paiement n'est pas encore disponible. Contactez le support PHARMA CI.</p>
                  )}
                  {settings.waveName && <p className="mt-1 text-center text-xs text-slate-500">Marchand : {settings.waveName}{settings.waveNumber ? ` · ${settings.waveNumber}` : ''}</p>}
                  {settings.note && <p className="mt-2 text-xs text-slate-500">{settings.note}</p>}
                </>
              )}
            </li>
            <li>
              <b>2.</b> Après le paiement, copiez la <b>référence de la transaction</b> (dans l'historique Wave) et collez-la ici :
              <div className="mt-2 flex gap-2">
                <Input className="flex-1" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Référence Wave (ex. T_ABC123…)" aria-label="Référence de la transaction Wave" />
                <Button disabled={sending || reference.trim().length < 4} onClick={() => void send()}>{sending ? 'Envoi…' : "J'ai payé"}</Button>
              </div>
            </li>
          </ol>
          {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
        </>
      )}
    </Card>
  )
}
