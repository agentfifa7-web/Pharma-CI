import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Crosshair, Footprints, Car, Navigation, Phone } from 'lucide-react'
import type { PharmacyView } from '../lib/usePharmacies'
import { useLocate } from '../lib/usePharmacies'
import { formatDistance, pharmacyDirectionsUrl, travelMinutes } from '../lib/geo'
import { dateTimeFr, timeFr } from '../lib/format'
import { useStore } from '../store/useStore'
import MapView from './MapView'
import { cx } from './ui'

const CHOICES = 3

/**
 * « Pharmacie de garde la plus proche » : carte avec le trajet (vol d'oiseau) et bouton
 * d'itinéraire Google Maps (guidage gratuit, rue par rue, dans l'application Google Maps).
 */
export default function NearestGarde({ pharmacies, online }: { pharmacies: PharmacyView[]; online: boolean }) {
  const position = useStore((s) => s.user.position)
  const located = useStore((s) => s.locationGranted)
  const positionAt = useStore((s) => s.positionAt)
  const { locate, loading, error } = useLocate()
  const [pick, setPick] = useState(0)

  // Les plus proches d'abord (la liste reçue est déjà triée par distance) ; ouvertes en priorité.
  const nearest = useMemo(
    () => pharmacies.filter((p) => p.onGarde).sort((a, b) => Number(b.open.state === 'open') - Number(a.open.state === 'open') || a.km - b.km).slice(0, CHOICES),
    [pharmacies],
  )
  const p = nearest[Math.min(pick, nearest.length - 1)]
  if (!p) return null

  return (
    <section className="mb-5 overflow-hidden rounded-3xl border border-red-200 bg-white shadow-sm" aria-labelledby="garde-proche">
      <div className="p-4">
        <h2 id="garde-proche" className="flex items-center gap-2 text-base font-bold">🚨 Pharmacie de garde la plus proche</h2>
        <button onClick={locate} disabled={loading} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-sky-50 py-2 text-sm font-semibold text-sky-700 ring-1 ring-sky-200 hover:bg-sky-100 disabled:opacity-60">
          <Crosshair size={15} />{loading ? 'Recherche de votre position…' : located ? 'Actualiser ma position' : 'Me localiser pour trouver la plus proche'}
        </button>
        {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{error}</p>}
        {located && <p className="mt-1 text-xs text-slate-500">{positionAt ? `Votre position a été relevée ${new Date(positionAt).toDateString() === new Date().toDateString() ? `à ${timeFr(positionAt)}` : `le ${dateTimeFr(positionAt)}`}.` : 'Votre position est ancienne.'} Si vous avez changé de quartier, actualisez-la.</p>}
        {!located && <p className="mt-1 text-xs text-slate-500">Sans votre position, la distance est calculée depuis le Plateau (Abidjan).</p>}

        {nearest.length > 1 && (
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Pharmacies de garde proches">
            {nearest.map((x, i) => (
              <button key={x.id} role="tab" aria-selected={x.id === p.id} onClick={() => setPick(i)} className={cx('shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold', x.id === p.id ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}>
                {i === 0 ? 'La plus proche' : `${i + 1}e`} · {formatDistance(x.km)}
              </button>
            ))}
          </div>
        )}

        <div className="mt-3">
          <Link to={`/pharmacies/${p.id}`} className="text-lg font-extrabold leading-tight hover:text-brand-600">{p.name}</Link>
          <p className="text-sm text-slate-500">{p.address && p.address.includes(p.commune) ? p.address : [p.address, p.commune].filter(Boolean).join(' · ')}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-slate-700">
            <span>📍 {formatDistance(p.km)}</span>
            <span className="flex items-center gap-1"><Car size={14} />≈ {travelMinutes(p.km, 'voiture')} min</span>
            {p.km < 3 && <span className="flex items-center gap-1"><Footprints size={14} />≈ {travelMinutes(p.km, 'a_pied')} min à pied</span>}
          </p>
          {p.positionApprox && <p className="mt-1 text-xs text-amber-700">Position approximative : l'itinéraire cherchera la pharmacie par son nom.</p>}
        </div>
      </div>

      <MapView
        className="h-56 border-y border-slate-100"
        route={p.positionApprox ? undefined : [position, p.position]}
        markers={[
          { id: 'me', position, color: '#0f1f1a', glyph: '🧍', size: 28, pulse: true, popup: <b>Vous</b> },
          { id: p.id, position: p.position, color: '#dc2626', glyph: '🚨', size: 34, popup: <b>{p.name}</b> },
        ]}
      />

      <div className="grid grid-cols-2 gap-2 p-4">
        <a href={pharmacyDirectionsUrl(p)} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1.5 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white hover:bg-red-700">
          <Navigation size={16} />Itinéraire
        </a>
        {p.phone ? (
          <a href={`tel:${p.phone.replace(/\s/g, '')}`} className="flex items-center justify-center gap-1.5 rounded-xl bg-brand-50 py-2.5 text-sm font-bold text-brand-700 hover:bg-brand-100"><Phone size={16} />Appeler</a>
        ) : (
          <span className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-50 py-2.5 text-xs font-semibold text-slate-400"><Phone size={16} />N° non publié</span>
        )}
        <p className="col-span-2 text-center text-xs text-slate-500">
          La ligne sur la carte est à vol d'oiseau. « Itinéraire » ouvre Google Maps avec le trajet par la route{online ? '' : ' (il faut internet pour le calculer)'}.
        </p>
      </div>
    </section>
  )
}
