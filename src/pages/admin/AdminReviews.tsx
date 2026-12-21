import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Eye, EyeOff, Flag, MessageSquareText, RefreshCw, Trash2 } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { usePharmacies } from '../../lib/usePharmacies'
import { deleteReview, listAllReviews, moderateReview, refreshRatings, type Review } from '../../lib/reviews'
import { dateTimeFr } from '../../lib/format'
import { Badge, Button, Chips, EmptyState, Input, Notice, PageHeader, Stars, Stat } from '../../components/ui'

type Filter = 'all' | 'signale' | 'publie' | 'masque'

/** Modération des avis clients sur les pharmacies : masquer, republier ou supprimer. */
export default function AdminReviews() {
  const adminCode = useStore((s) => s.adminCode)
  const pharmacies = usePharmacies()
  const [reviews, setReviews] = useState<Review[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    if (!adminCode) return
    setLoading(true)
    const r = await listAllReviews(adminCode)
    setLoading(false)
    if (!r.ok) return setError(r.error)
    setError('')
    setReviews(r.reviews)
  }, [adminCode])
  useEffect(() => void load(), [load])

  const names = useMemo(() => new Map(pharmacies.map((p) => [p.id, `${p.name} — ${p.commune}`])), [pharmacies])
  const flagged = (r: Review) => r.status === 'publie' && (r.reports ?? 0) > 0

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return reviews.filter((r) =>
      (filter === 'all' || (filter === 'signale' ? flagged(r) : r.status === filter)) &&
      (!t || r.comment.toLowerCase().includes(t) || r.author.toLowerCase().includes(t) || (names.get(r.pharmacyId) ?? '').toLowerCase().includes(t)))
  }, [reviews, filter, q, names])

  const setStatus = async (r: Review, status: Review['status']) => {
    const res = await moderateReview(adminCode, r.id, status)
    if (!res.ok) return setError(res.error)
    setReviews((list) => list.map((x) => (x.id === r.id ? res.review : x)))
    void refreshRatings()
  }
  const remove = async (r: Review) => {
    if (!window.confirm(`Supprimer définitivement l'avis de ${r.author} ?`)) return
    const res = await deleteReview(adminCode, r.id)
    if (!res.ok) return setError(res.error)
    setReviews((list) => list.filter((x) => x.id !== r.id))
    void refreshRatings()
  }

  const nFlagged = reviews.filter(flagged).length

  return (
    <div>
      <PageHeader
        title="Avis des clients"
        subtitle="Notes et commentaires laissés sur les pharmacies"
        icon={<MessageSquareText />}
        action={<Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={14} /> Actualiser</Button>}
      />
      <Notice tone="blue" className="mb-4">
        Les avis sont publiés tout de suite. Les avis <b>signalés</b> par les visiteurs apparaissent en premier : lisez-les, puis
        « Masquer » s'ils sont insultants, faux ou donnent des informations personnelles, ou « Garder » s'ils sont corrects.
        Un avis masqué n'est plus visible du public ni compté dans la note.
      </Notice>
      {error && <p className="mb-3 text-sm font-semibold text-red-600">{error}</p>}

      <div className="mb-4 grid grid-cols-3 gap-3">
        <Stat label="Avis" value={reviews.length} icon={<MessageSquareText size={20} />} />
        <Stat label="Signalés" value={nFlagged} tone={nFlagged ? 'red' : 'slate'} />
        <Stat label="Masqués" value={reviews.filter((r) => r.status === 'masque').length} tone="slate" />
      </div>

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input className="flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher une pharmacie, un nom ou un mot" aria-label="Rechercher" />
        <Chips value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Tous' }, { value: 'signale', label: `Signalés (${nFlagged})` }, { value: 'publie', label: 'Publiés' }, { value: 'masque', label: 'Masqués' }]} />
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={<MessageSquareText />} title={loading ? 'Chargement…' : 'Aucun avis'} text={reviews.length ? 'Aucun avis ne correspond.' : 'Les avis apparaîtront ici dès que des clients connectés noteront des pharmacies.'} />
      ) : (
        <ul className="space-y-3">
          {shown.map((r) => (
            <li key={r.id} className={`rounded-2xl border bg-white p-4 shadow-sm ${flagged(r) ? 'border-red-200' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link to={`/pharmacies/${r.pharmacyId}`} className="font-semibold text-brand-700 hover:underline">{names.get(r.pharmacyId) ?? r.pharmacyId}</Link>
                <div className="flex items-center gap-1.5">
                  {flagged(r) && <Badge tone="red"><Flag size={11} />Signalé {r.reports} fois</Badge>}
                  {r.status === 'masque' ? <Badge tone="slate">Masqué</Badge> : <Badge tone="green">Publié</Badge>}
                </div>
              </div>
              <div className="mt-1 flex items-center gap-2 text-sm">
                <Stars value={r.rating} size={14} />
                <span className="font-semibold">{r.author}</span>
                <span className="text-xs text-slate-400">{dateTimeFr(r.updatedAt)}</span>
              </div>
              {r.comment ? <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{r.comment}</p> : <p className="mt-1 text-xs italic text-slate-400">Note sans commentaire</p>}
              <div className="mt-2 flex flex-wrap justify-end gap-1">
                {r.status === 'publie' && flagged(r) && (
                  <button onClick={() => void setStatus(r, 'publie')} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"><Eye size={14} />Garder</button>
                )}
                {r.status === 'publie'
                  ? <button onClick={() => void setStatus(r, 'masque')} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-50"><EyeOff size={14} />Masquer</button>
                  : <button onClick={() => void setStatus(r, 'publie')} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"><Eye size={14} />Republier</button>}
                <button onClick={() => void remove(r)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"><Trash2 size={14} />Supprimer</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
