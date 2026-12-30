import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, ImagePlus, RefreshCw, Wallet, XCircle } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { decidePayment, getPaymentSettings, listPendingPayments, savePaymentSettings } from '../../lib/sync'
import { dateTimeFr, fcfa } from '../../lib/format'
import { duePayment } from '../../lib/pricing'
import { withDefaultWave } from '../../data/wave'
import type { Mission, PaymentSettings } from '../../types'
import { Button, Card, EmptyState, Input, Notice, PageHeader, Textarea } from '../../components/ui'

/**
 * Lit l'image du QR code : renvoie l'image réduite (au plus 600 px, pour rester légère) et le lien de paiement
 * caché dans le QR code (les QR codes marchands Wave contiennent une adresse https://…), s'il est lisible.
 */
async function readQrImage(file: File): Promise<{ image: string; link?: string }> {
  const { default: jsQR } = await import('jsqr')
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      let link: string | undefined
      const full = document.createElement('canvas')
      const big = Math.min(1, 1600 / Math.max(img.width, img.height))
      full.width = Math.round(img.width * big)
      full.height = Math.round(img.height * big)
      const fctx = full.getContext('2d', { willReadFrequently: true })!
      fctx.drawImage(img, 0, 0, full.width, full.height)
      const code = jsQR(fctx.getImageData(0, 0, full.width, full.height).data, full.width, full.height)
      if (code?.data && /^https:\/\//i.test(code.data.trim())) link = code.data.trim()
      const scale = Math.min(1, 600 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(img.src)
      resolve({ image: canvas.toDataURL('image/png'), link })
    }
    img.onerror = reject
    img.src = URL.createObjectURL(file)
  })
}

/**
 * Paiements Wave à vérifier : le client paie AVANT l'achat et donne la référence de sa transaction ;
 * l'administratrice la retrouve dans Wave Business puis confirme. La mission part alors chez les agents.
 */
export default function AdminPayments() {
  const adminCode = useStore((s) => s.adminCode)
  const [pending, setPending] = useState<Mission[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [settings, setSettings] = useState<PaymentSettings>({})
  const [saved, setSaved] = useState('')

  const load = useCallback(async () => {
    if (!adminCode) return
    setLoading(true)
    const res = await listPendingPayments(adminCode)
    setLoading(false)
    if ('error' in res) setError(res.error)
    else {
      setError('')
      setPending(res.missions)
    }
  }, [adminCode])

  useEffect(() => {
    void load()
    void getPaymentSettings().then((s) => setSettings(withDefaultWave(s)))
    const timer = setInterval(() => void load(), 20_000)
    return () => clearInterval(timer)
  }, [load])

  const decide = async (m: Mission, decision: 'recu' | 'introuvable') => {
    let note: string | undefined
    if (decision === 'introuvable') {
      const answer = window.prompt('Message pour le client (facultatif) :', 'Paiement introuvable dans Wave. Vérifiez la référence ou le montant, ou contactez le support.')
      if (answer === null) return
      note = answer
    } else if (!window.confirm(`Confirmer que ${fcfa(duePayment(m).amount)} (réf. ${duePayment(m).reference ?? '—'}) est bien arrivé sur votre compte Wave ? ${m.status === 'ecart_prix' ? 'L\'agent pourra livrer.' : 'La mission partira chez les agents.'}`)) return
    const res = await decidePayment(adminCode, m.id, decision, note)
    if (!res.ok) setError(res.error)
    void load()
  }

  const onQr = async (file?: File) => {
    if (!file) return
    try {
      setSettings((s) => ({ ...s, waveQr: '' }))
      const { image, link } = await readQrImage(file)
      setSettings((s) => ({ ...s, waveQr: image, waveLink: link ?? s.waveLink }))
      setSaved(link ? 'Lien de paiement trouvé dans le QR code ✔ — appuyez sur Enregistrer' : "Le lien n'a pas pu être lu dans l'image : collez-le à la main si vous l'avez, puis Enregistrer.")
    } catch {
      setError("Cette image n'a pas pu être lue. Essayez une capture d'écran du QR code au format PNG ou JPEG.")
    }
  }
  const save = async () => {
    const res = await savePaymentSettings(adminCode, settings)
    setSaved(res.ok ? 'Enregistré ✔' : res.error)
  }

  if (!adminCode) {
    return (
      <div>
        <PageHeader title="Paiements Wave" icon={<Wallet />} />
        <Notice tone="orange">Saisissez d'abord votre code administrateur sur la page Admin de ce téléphone.</Notice>
      </div>
    )
  }

  return (
    <div>
      <PageHeader title="Paiements Wave" subtitle="Le client paie avant l'achat ; vous vérifiez dans Wave Business puis vous confirmez" icon={<Wallet />} />
      {error && <Notice tone="red" className="mb-4">{error}</Notice>}

      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-bold">À vérifier ({pending.length})</h2>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw size={14} /> Actualiser</Button>
      </div>
      {pending.length === 0 ? (
        <EmptyState icon={<Wallet size={26} />} title="Aucun paiement en attente" text="Les nouvelles commandes apparaissent ici (actualisation toutes les 20 secondes)." />
      ) : (
        <div className="mb-6 space-y-3">
          {pending.map((m) => {
            const due = duePayment(m)
            return (
            <Card key={m.id} className={due.reference && !due.refusedNote ? 'border-sky-300' : ''}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-sm font-bold">{m.id}</p>
                  <p className="text-sm text-slate-600">{m.patientName} · {m.patientPhone ?? 'sans téléphone'} · {dateTimeFr(m.createdAt)}</p>
                  {m.status === 'ecart_prix' && <p className="text-sm font-semibold text-amber-700">Différence de prix : facture {fcfa(m.invoice?.amount ?? 0)}, estimation {fcfa(m.estimate.medications)}</p>}
                </div>
                <p className="text-xl font-extrabold tabular-nums">{fcfa(due.amount)}</p>
              </div>
              {due.reference ? (
                <p className="mt-2 text-sm">Référence Wave donnée par le client : <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold select-all">{due.reference}</span>{due.declaredAt ? ` (le ${dateTimeFr(due.declaredAt)})` : ''}</p>
              ) : (
                <p className="mt-2 text-sm text-slate-500">Le client n'a pas encore indiqué de référence de paiement.</p>
              )}
              {due.refusedNote && <p className="mt-1 text-xs text-red-700">Déjà signalé au client : {due.refusedNote}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void decide(m, 'recu')}><CheckCircle2 size={14} /> Paiement reçu</Button>
                <Button size="sm" variant="outline" className="text-red-700" onClick={() => void decide(m, 'introuvable')}><XCircle size={14} /> Paiement introuvable</Button>
              </div>
            </Card>
            )
          })}
        </div>
      )}

      <Card>
        <p className="font-bold">Votre QR code marchand Wave</p>
        <p className="mt-1 text-sm text-slate-600">Les clients le voient au moment de payer. Ajoutez une photo ou une capture d'écran nette du QR code donné par Wave : le lien de paiement est lu automatiquement,
          pour que le client paie d'un simple appui sur son téléphone.</p>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          {settings.waveQr ? <img src={settings.waveQr} alt="QR code Wave" className="w-40 rounded-xl ring-1 ring-slate-200" /> : <div className="grid h-40 w-40 place-items-center rounded-xl bg-slate-50 text-xs text-slate-400 ring-1 ring-slate-200">Pas de QR code</div>}
          <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-semibold hover:bg-slate-200">
            <ImagePlus size={16} /> Choisir l'image
            <input type="file" accept="image/*" className="hidden" onChange={(e) => void onQr(e.target.files?.[0])} />
          </label>
        </div>
        <Input label="Nom du marchand affiché" className="mt-3" value={settings.waveName ?? ''} onChange={(e) => setSettings((s) => ({ ...s, waveName: e.target.value }))} placeholder="PHARMA CI" />
        <Input label="Numéro Wave (facultatif)" className="mt-3" value={settings.waveNumber ?? ''} onChange={(e) => setSettings((s) => ({ ...s, waveNumber: e.target.value }))} placeholder="07 00 00 00 00" />
        <Input label="Lien de paiement Wave (rempli tout seul à partir du QR code ; commence par https://)" className="mt-3" value={settings.waveLink ?? ''} onChange={(e) => setSettings((s) => ({ ...s, waveLink: e.target.value }))} />
        <Textarea label="Message pour les clients (facultatif)" className="mt-3" rows={2} value={settings.note ?? ''} onChange={(e) => setSettings((s) => ({ ...s, note: e.target.value }))} placeholder="Ex. Paiements vérifiés de 8 h à 20 h." />
        <div className="mt-3 flex items-center gap-3">
          <Button onClick={() => void save()}>Enregistrer</Button>
          {saved && <span className="text-sm font-semibold text-slate-600">{saved}</span>}
        </div>
      </Card>
    </div>
  )
}
