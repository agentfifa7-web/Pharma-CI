import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import PAGES from '../data/seo-pages.json'

/**
 * Titre de l'onglet (et des résultats Google) pour chaque page.
 * Les mêmes titres servent à générer, à la publication, une page HTML par adresse
 * (scripts/seo/prerender.mjs) pour que Google et WhatsApp voient le bon titre et le bon aperçu.
 */
const HOME = 'PHARMA CI — Pharmacies de garde et médicaments en Côte d\'Ivoire'
const TABLE: Record<string, string[]> = PAGES

export const fullTitle = (t?: string) => (t ? `${t} · PHARMA CI` : HOME)

/** Pages dont le titre dépend de la fiche affichée : elles le règlent elles-mêmes avec usePageTitle. */
const DETAIL = /^\/(pharmacies|medicaments|actualites)\/[^/]+\/?$/

function titleFor(path: string): string | undefined {
  const clean = path.replace(/\/+$/, '') || '/'
  if (clean === '/') return undefined
  if (TABLE[clean]) return TABLE[clean][0]
  if (clean.startsWith('/agent')) return TABLE['/agent']![0]
  if (clean.startsWith('/admin')) return TABLE['/admin']![0]
  if (/^\/(ordonnances|missions)\//.test(clean)) return TABLE['/' + clean.split('/')[1]]![0]
  return 'Page introuvable'
}

/** Met à jour le titre à chaque changement de page (à placer une fois, dans le routeur). */
export function RouteTitle() {
  const { pathname } = useLocation()
  useEffect(() => {
    // pathname est déjà sans le préfixe éventuel (basename du routeur)
    if (DETAIL.test(pathname)) return
    document.title = fullTitle(titleFor(pathname))
  }, [pathname])
  return null
}

/** Titre d'une fiche (pharmacie, médicament, article). */
export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    document.title = fullTitle(title ?? 'Page introuvable')
  }, [title])
}
