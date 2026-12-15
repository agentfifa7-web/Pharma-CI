import type { OpenState, Pharmacy } from '../types'
import { PHARMACY_META } from '../data/pharmacyMeta'

export const DAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']
export const GARDE_GROUPS = 4

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h! * 60 + m!
}

/**
 * Semaine de garde : en Côte d'Ivoire les tours de garde sont hebdomadaires
 * (du samedi au samedi suivant). On calcule l'indice de la semaine courante.
 */
export function gardeWeekIndex(now = new Date()) {
  const d = new Date(now)
  // Ramène au samedi précédent (ou aujourd'hui si samedi)
  const back = (d.getDay() + 1) % 7
  d.setDate(d.getDate() - back)
  d.setHours(0, 0, 0, 0)
  return Math.floor(d.getTime() / (7 * 86400000))
}

const covers = (p: { start: string; end: string }, now: Date) => now >= new Date(p.start) && now < new Date(p.end)

/** Délai pendant lequel la dernière liste publiée reste affichée si la nouvelle n'est pas encore synchronisée. */
const STALE_GRACE_MS = 3 * 86400000

/**
 * Vrai quand la semaine de garde publiée est terminée mais que la nouvelle liste n'est pas encore arrivée
 * (la synchronisation quotidienne passe parfois plusieurs heures après le changement du samedi 8 h).
 * On continue alors d'afficher la dernière liste connue, signalée comme telle, plutôt qu'une liste vide.
 */
export function gardeStale(now = new Date()) {
  if (PHARMACY_META.gardes?.some((w) => covers(w, now))) return false
  const g = PHARMACY_META.garde
  if (!g) return false
  const end = new Date(g.end).getTime()
  return now.getTime() >= end && now.getTime() < end + STALE_GRACE_MS
}

export function gardePeriod(now = new Date()) {
  const week = PHARMACY_META.gardes?.find((w) => covers(w, now))
  if (week) return { start: new Date(week.start), end: new Date(week.end) }
  if (PHARMACY_META.garde) return { start: new Date(PHARMACY_META.garde.start), end: new Date(PHARMACY_META.garde.end) }
  const start = new Date(now)
  start.setDate(start.getDate() - ((start.getDay() + 1) % 7))
  start.setHours(8, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 7)
  return { start, end }
}

/** Semaine de garde de la pharmacie qui couvre `now` (tour officiel du mois, sinon période publiée). */
export function gardeOf(p: Pharmacy, now = new Date()) {
  const week = p.gardes?.find((g) => covers(g, now)) ?? (p.garde && covers(p.garde, now) ? p.garde : undefined)
  if (week) return week
  // Nouvelle liste pas encore synchronisée : dernière liste publiée (les pharmacies du tour officiel du mois ont déjà été traitées).
  return p.garde && gardeStale(now) ? p.garde : undefined
}

export function isOnGarde(p: Pharmacy, now = new Date()) {
  if (p.gardes?.length || p.garde) return !!gardeOf(p, now)
  return p.gardeGroup >= 0 && p.gardeGroup === gardeWeekIndex(now) % GARDE_GROUPS
}

export type OpenInfo = { state: OpenState; label: string; detail: string }

export function openInfo(p: Pharmacy, now = new Date()): OpenInfo {
  const info = scheduleInfo(p, now)
  // Horaires non propres à la pharmacie (modèle de la source) : on ne l'affirme pas ouverte/fermée.
  if (!p.hoursApprox || info.label === 'De garde') return info
  const label = info.state === 'open' ? 'Habituellement ouverte' : 'Habituellement fermée'
  return { ...info, state: info.state === 'open' ? 'open' : 'soon', label, detail: `${info.detail} · horaires indicatifs` }
}

function scheduleInfo(p: Pharmacy, now: Date): OpenInfo {
  const garde = gardeOf(p, now)
  if (garde && gardeStale(now)) return { state: 'open', label: 'De garde', detail: 'Liste de la semaine passée, mise à jour en cours : appelez avant de vous déplacer' }
  if (garde || isOnGarde(p, now)) return { state: 'open', label: 'De garde', detail: garde ? `Garde jusqu'au ${new Date(garde.end).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}` : 'Ouverte 24h/24 cette semaine' }
  const day = now.getDay()
  const minutes = now.getHours() * 60 + now.getMinutes()
  const today = p.hours[day]
  if (today) {
    const [o, c] = today.map(toMin) as [number, number]
    if (minutes >= o && minutes < c) {
      const left = c - minutes
      return left <= 45
        ? { state: 'open', label: 'Ouverte', detail: `Ferme bientôt (${today[1]})` }
        : { state: 'open', label: 'Ouverte', detail: `Jusqu'à ${today[1]}` }
    }
    if (minutes < o) {
      return o - minutes <= 120
        ? { state: 'soon', label: 'Ouvre bientôt', detail: `Ouvre à ${today[0]}` }
        : { state: 'closed', label: 'Fermée', detail: `Ouvre à ${today[0]}` }
    }
  }
  for (let i = 1; i <= 7; i++) {
    const d = (day + i) % 7
    const h = p.hours[d]
    if (h) return { state: 'closed', label: 'Fermée', detail: `Ouvre ${i === 1 ? 'demain' : DAYS[d]!.toLowerCase()} à ${h[0]}` }
  }
  return { state: 'closed', label: 'Fermée', detail: 'Horaires non communiqués' }
}

export const formatHours = (h: [string, string] | null) => (h ? `${h[0]} – ${h[1]}` : 'Fermé')
