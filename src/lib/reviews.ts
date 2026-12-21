import { useEffect, useState } from 'react'
import { SERVICE_URL } from '../data/extraction'

/**
 * Avis et notes des clients sur les pharmacies (service Cloudflare, voir handleReviews dans services/ordonnance-ia/worker.js).
 * Lecture publique ; seul un client connecté (compte patient) peut noter, une fois par pharmacie (il peut modifier son avis).
 */

export type ReviewStatus = 'publie' | 'masque'
export type Review = {
  id: string
  pharmacyId: string
  author: string
  rating: number
  comment: string
  status: ReviewStatus
  createdAt: string
  updatedAt: string
  /** Administration seulement. */
  userId?: string
  reports?: number
}
export type ReviewSummary = { average: number; count: number; counts: number[] }
export type PharmacyReviews = { summary: ReviewSummary; reviews: Review[]; mine?: Review }
type Result<T> = ({ ok: true } & T) | { ok: false; status: number; error: string }

export const COMMENT_MAX = 600

async function call<T>(path: string, init: RequestInit & { token?: string; adminCode?: string } = {}): Promise<Result<T>> {
  if (!SERVICE_URL) return { ok: false, status: 0, error: "Le service PHARMA CI n'est pas configuré sur ce site." }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (init.token) headers.Authorization = `Bearer ${init.token}`
  if (init.adminCode) headers['X-Admin-Code'] = init.adminCode
  try {
    const res = await fetch(`${SERVICE_URL}${path}`, { ...init, headers, signal: AbortSignal.timeout(20_000) })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (res.ok) return { ok: true, ...(body as T) }
    const error =
      typeof body.error === 'string' && !(res.status === 400 && body.error === 'Envoyez entre 1 et 6 fichiers')
        ? body.error
        : res.status === 404 || res.status === 405 || res.status === 400
          ? 'Les avis arrivent bientôt : le service PHARMA CI doit être mis à jour (version 15).'
          : `Erreur ${res.status}`
    return { ok: false, status: res.status, error }
  } catch {
    return { ok: false, status: 0, error: 'Pas de connexion internet. Réessayez.' }
  }
}

const OUTDATED = { ok: false as const, status: 404, error: 'Les avis arrivent bientôt : le service PHARMA CI doit être mis à jour (version 15).' }

export async function getReviews(pharmacyId: string, token?: string): Promise<Result<PharmacyReviews>> {
  const r = await call<PharmacyReviews>(`/reviews?pharmacy=${encodeURIComponent(pharmacyId)}`, { token })
  // Un service plus ancien répond à cette adresse par sa fiche d'information, sans avis.
  return r.ok && !r.summary ? OUTDATED : r
}
export const sendReview = (token: string, pharmacyId: string, rating: number, comment: string) =>
  call<{ review: Review }>('/reviews', { token, method: 'POST', body: JSON.stringify({ pharmacyId, rating, comment }) })
export const deleteMyReview = (token: string, id: string) => call<object>(`/reviews/${encodeURIComponent(id)}`, { token, method: 'DELETE' })
export const reportReview = (id: string, token?: string) => call<object>(`/reviews/${encodeURIComponent(id)}/report`, { token, method: 'POST' })

export async function listAllReviews(adminCode: string): Promise<Result<{ reviews: Review[] }>> {
  const r = await call<{ reviews: Review[] }>('/reviews?all=1', { adminCode })
  return r.ok && !Array.isArray(r.reviews) ? OUTDATED : r
}
export const moderateReview = (adminCode: string, id: string, status: ReviewStatus) =>
  call<{ review: Review }>(`/reviews/${encodeURIComponent(id)}`, { adminCode, method: 'PUT', body: JSON.stringify({ status }) })
export const deleteReview = (adminCode: string, id: string) => call<object>(`/reviews/${encodeURIComponent(id)}`, { adminCode, method: 'DELETE' })

/* Notes moyennes de toutes les pharmacies (étoiles de l'annuaire) : chargées une fois, partagées par toutes les fiches. */
type Ratings = Record<string, [average: number, count: number]>
let ratings: Ratings = {}
let loading: Promise<void> | undefined
const listeners = new Set<() => void>()

export function refreshRatings() {
  loading = call<{ ratings: Ratings }>('/reviews/summary').then((r) => {
    if (r.ok && r.ratings) ratings = r.ratings
    else loading = undefined // nouvel essai plus tard (service pas encore à jour ou hors connexion)
    listeners.forEach((l) => l())
  })
  return loading
}

/** Note moyenne d'une pharmacie, ou undefined si elle n'a encore aucun avis. */
export function useRating(pharmacyId: string): [number, number] | undefined {
  const [, tick] = useState(0)
  useEffect(() => {
    const l = () => tick((n) => n + 1)
    listeners.add(l)
    if (!loading) void refreshRatings()
    return () => void listeners.delete(l)
  }, [])
  return ratings[pharmacyId]
}
