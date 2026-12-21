import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Flag, LogIn, MessageSquareText, Star, Trash2 } from 'lucide-react'
import { useStore } from '../store/useStore'
import { COMMENT_MAX, deleteMyReview, getReviews, refreshRatings, reportReview, sendReview, type PharmacyReviews as Data } from '../lib/reviews'
import { relativeFr } from '../lib/format'
import { Button, Card, Notice, Section, Stars, Textarea } from './ui'

const LABELS = ['', 'Très mauvais', 'Mauvais', 'Correct', 'Bien', 'Excellent']
const SHOWN = 5

/** Avis et notes des clients sur une pharmacie : moyenne, liste des avis, et formulaire pour les clients connectés. */
export default function PharmacyReviews({ pharmacyId, pharmacyName }: { pharmacyId: string; pharmacyName: string }) {
  const account = useStore((s) => s.account)
  const token = account?.token
  const isPatient = account?.user.role === 'patient'
  const [data, setData] = useState<Data>()
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const [reported, setReported] = useState<string[]>([])

  const load = useCallback(async () => {
    const r = await getReviews(pharmacyId, token)
    if (!r.ok) return setError(r.error)
    setError('')
    setData(r)
    setRating(r.mine?.rating ?? 0)
    setComment(r.mine?.comment ?? '')
  }, [pharmacyId, token])
  useEffect(() => void load(), [load])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!token) return
    if (!rating) return setFormError('Choisissez une note en touchant les étoiles.')
    setBusy(true)
    const r = await sendReview(token, pharmacyId, rating, comment)
    setBusy(false)
    if (!r.ok) return setFormError(r.error)
    setFormError('')
    setEditing(false)
    void refreshRatings()
    await load()
  }

  const remove = async () => {
    if (!token || !data?.mine || !window.confirm('Retirer votre avis sur cette pharmacie ?')) return
    const r = await deleteMyReview(token, data.mine.id)
    if (!r.ok) return setFormError(r.error)
    void refreshRatings()
    await load()
  }

  const report = async (id: string) => {
    if (!window.confirm('Signaler cet avis à PHARMA CI (insultes, faux avis, informations personnelles…) ?')) return
    const r = await reportReview(id, token)
    if (r.ok) setReported((x) => [...x, id])
  }

  if (error) {
    return (
      <Section title="Avis des clients">
        <Card className="text-sm text-slate-500">{error}</Card>
      </Section>
    )
  }

  const s = data?.summary
  const mine = data?.mine
  const others = (data?.reviews ?? []).filter((r) => r.id !== mine?.id)
  const showForm = isPatient && (!mine || editing)

  return (
    <Section title={s?.count ? `Avis des clients (${s.count})` : 'Avis des clients'}>
      <Card className="space-y-4">
        {/* Note moyenne */}
        {!data ? (
          <p className="text-sm text-slate-500">Chargement des avis…</p>
        ) : s && s.count > 0 ? (
          <div className="flex flex-wrap items-center gap-5">
            <div className="text-center">
              <p className="text-4xl font-extrabold tabular-nums">{s.average.toFixed(1).replace('.', ',')}</p>
              <Stars value={Math.round(s.average)} size={16} />
              <p className="mt-1 text-xs text-slate-500">{s.count} avis</p>
            </div>
            <div className="min-w-[10rem] flex-1 space-y-1">
              {[5, 4, 3, 2, 1].map((n) => (
                <div key={n} className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="flex w-6 items-center gap-0.5 tabular-nums">{n}<Star size={10} className="fill-accent-400 text-accent-400" /></span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-accent-400" style={{ width: `${(100 * (s.counts[n - 1] ?? 0)) / s.count}%` }} />
                  </div>
                  <span className="w-6 text-right tabular-nums">{s.counts[n - 1] ?? 0}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-slate-500"><MessageSquareText size={16} />Aucun avis pour le moment. Soyez le premier à noter cette pharmacie !</p>
        )}

        {/* Mon avis */}
        {data && !account && (
          <Link to={`/connexion?suite=${encodeURIComponent(`/pharmacies/${pharmacyId}`)}`} className="flex items-center justify-center gap-2 rounded-xl bg-brand-50 py-3 text-sm font-semibold text-brand-700 ring-1 ring-brand-100 hover:bg-brand-100">
            <LogIn size={16} />Connectez-vous pour donner votre avis
          </Link>
        )}
        {data && account && !isPatient && (
          <p className="text-xs text-slate-500">Les avis sont réservés aux comptes clients.</p>
        )}
        {data && isPatient && mine && !editing && (
          <div className="rounded-xl bg-brand-50/60 p-3 ring-1 ring-brand-100">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold">Votre avis</p>
              <Stars value={mine.rating} size={14} />
            </div>
            {mine.comment && <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{mine.comment}</p>}
            {mine.status === 'masque' && (
              <p className="mt-2 text-xs font-semibold text-amber-700">Votre avis a été masqué par PHARMA CI car il ne respecte pas les règles. Vous pouvez le modifier ou le retirer.</p>
            )}
            <div className="mt-2 flex gap-3 text-xs font-semibold">
              <button onClick={() => setEditing(true)} className="text-brand-700 underline">Modifier</button>
              <button onClick={() => void remove()} className="flex items-center gap-1 text-red-600"><Trash2 size={12} />Retirer</button>
            </div>
          </div>
        )}
        {data && showForm && (
          <form onSubmit={submit} className="space-y-2 rounded-xl bg-slate-50 p-3">
            <p className="text-sm font-semibold">{mine ? 'Modifier votre avis' : `Votre avis sur ${pharmacyName}`}</p>
            <div className="flex items-center gap-3">
              <Stars value={rating} onChange={setRating} size={28} />
              {rating > 0 && <span className="text-sm font-semibold text-slate-600">{LABELS[rating]}</span>}
            </div>
            <Textarea
              value={comment}
              onChange={(e) => setComment(e.target.value.slice(0, COMMENT_MAX))}
              placeholder="Accueil, conseils, attente, disponibilité des médicaments… (facultatif)"
              rows={3}
              aria-label="Commentaire"
            />
            <p className="text-xs text-slate-400">Restez courtois. Ne citez ni noms ni maladies : votre avis est public (prénom et initiale du nom).</p>
            {formError && <p className="text-sm font-semibold text-red-600">{formError}</p>}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>{busy ? 'Envoi…' : 'Publier mon avis'}</Button>
              {editing && <Button type="button" variant="outline" onClick={() => { setEditing(false); setRating(mine?.rating ?? 0); setComment(mine?.comment ?? '') }}>Annuler</Button>}
            </div>
          </form>
        )}

        {/* Avis des autres clients */}
        {others.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {(all ? others : others.slice(0, SHOWN)).map((r) => (
              <li key={r.id} className="py-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{r.author}</p>
                  <span className="text-xs text-slate-400">{relativeFr(r.updatedAt)}</span>
                </div>
                <Stars value={r.rating} size={13} />
                {r.comment && <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{r.comment}</p>}
                {reported.includes(r.id)
                  ? <p className="mt-1 text-xs text-slate-400">Merci, l'avis a été signalé.</p>
                  : <button onClick={() => void report(r.id)} className="mt-1 flex items-center gap-1 text-xs text-slate-400 hover:text-red-600"><Flag size={11} />Signaler</button>}
              </li>
            ))}
          </ul>
        )}
        {!all && others.length > SHOWN && (
          <button onClick={() => setAll(true)} className="w-full rounded-xl bg-slate-100 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200">Voir les {others.length} avis</button>
        )}
      </Card>
      {s && s.count > 0 && <Notice tone="blue" className="mt-2">Avis de clients PHARMA CI, publiés sans vérification préalable. Ils reflètent l'expérience de chacun.</Notice>}
    </Section>
  )
}
