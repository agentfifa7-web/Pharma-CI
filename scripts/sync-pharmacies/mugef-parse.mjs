/**
 * Liste des médicaments remboursables de la MUGEF-CI (PDF publié plusieurs fois par an sur mugef-ci.com).
 * Chaque ligne donne le code produit (le même code à 7 chiffres que la liste des prix en pharmacie),
 * le nom commercial, le groupe thérapeutique, la DCI, la catégorie, le type (G générique / S spécialité),
 * le prix public (FCFA) et le régime de remboursement.
 *
 * Le PDF est converti en texte par `pdftotext -layout` ; ce module lit ce texte. Les cellules trop longues
 * sont coupées sur plusieurs lignes, centrées verticalement autour de la ligne du code produit : chaque
 * morceau est rattaché à la ligne de code la plus proche.
 */
import { medKey } from './parse.mjs'
import { dosageOf } from './medications.mjs'

const CODE_RE = /^(\s{0,4})(\d{7})(?=\s)/
const TAIL_RE = /\s(R|TPC|EPF|EP|[A-Z]{1,4})\s+([GS])\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})*)\s+([A-Z]{2,6})\s*$/
const FOOTER_RE = /^\s*\d+\s*\/\s*\d+\s*$/
const COLS = ['n', 't', 'd']

/** Date d'édition (« 08/09/2026 ») et libellé (« EDITION SEPTEMBRE 2026 ») lus en tête du document. */
export function mugefEdition(text) {
  const head = text.slice(0, 2000)
  const date = /(\d{2})\/(\d{2})\/(\d{4})/.exec(head)
  const label = /EDITION\s+([A-ZÉÛ]+\s+\d{4})/.exec(head)
  return { date: date ? `${date[3]}-${date[2]}-${date[1]}` : undefined, label: label ? label[1] : undefined }
}

const blank = (s, from, to) => s.slice(0, from) + ' '.repeat(to - from) + s.slice(to)

/** Morceaux de texte d'une ligne (séparés par 2 espaces ou plus) avec leur colonne. */
function runs(line, starts, split = false) {
  const out = []
  const re = /\S+(?: \S+)*/g
  const colOf = (x) => { let col = 0; for (let c = 0; c < starts.length; c++) if (x + 6 >= starts[c]) col = c; return col }
  let m
  while ((m = re.exec(line))) {
    // Sur la ligne du code, deux cellules séparées par une seule espace : on coupe au début de la colonne suivante.
    let from = m.index
    const end = m.index + m[0].length
    for (const s of starts) {
      if (!split || s <= from + 6 || s >= end) continue
      for (let p = s - 3; p <= s + 1; p++) {
        if (p > from && p < end && line[p - 1] === ' ' && line[p] !== ' ') {
          out.push({ col: colOf(from), text: line.slice(from, p).trim() })
          from = p
          break
        }
      }
    }
    out.push({ col: colOf(from), text: line.slice(from, end).trim() })
  }
  return out
}

function parsePage(page) {
  const lines = page.split('\n')
  const h = lines.findIndex((l) => l.includes('NOM COMMERCIAL') && l.includes('DCI'))
  if (h < 0) return []
  const hl = lines[h]
  const starts = [hl.indexOf('NOM COMMERCIAL'), hl.indexOf('GROUPE'), hl.indexOf('DCI')]
  let first = h + 1
  if (/^\s*PRODUIT\s*$/.test(lines[first] ?? '')) first++
  const body = []
  for (let i = first; i < lines.length; i++) {
    if (FOOTER_RE.test(lines[i])) break
    body.push(lines[i])
  }
  // 1. Lignes de code produit et fins de ligne (catégorie, type, prix, régime).
  const rows = []
  const tails = []
  const items = body.map((raw, idx) => {
    let line = raw
    let tail
    const t = TAIL_RE.exec(line)
    if (t) {
      tail = { categ: t[1], type: t[2], price: Number(t[3].replace(/\D/g, '')), regime: t[4] }
      line = blank(line, t.index, line.length)
    }
    const c = CODE_RE.exec(line)
    let row
    if (c) {
      row = { idx, code: c[2], cells: { n: [], t: [], d: [] }, own: {}, tail }
      line = blank(line, c[1].length, c[1].length + 7)
      rows.push(row)
    } else if (tail) tails.push({ idx, tail })
    return { idx, line, row }
  })
  if (!rows.length) return []
  // Fin de ligne isolée (cellule trop longue sur la ligne du code) : rattachée à la ligne de code voisine sans prix.
  for (const t of tails) {
    const near = rows.filter((r) => !r.tail).sort((a, b) => Math.abs(a.idx - t.idx) - Math.abs(b.idx - t.idx))[0]
    if (near && Math.abs(near.idx - t.idx) <= 3) near.tail = t.tail
  }
  // 2. Contenu des cellules : ligne du code, puis morceaux des lignes voisines.
  for (const it of items) if (it.row) for (const r of runs(it.line, starts, true)) it.row.own[COLS[r.col]] = (it.row.own[COLS[r.col]] ? it.row.own[COLS[r.col]] + ' ' : '') + r.text
  const pieces = { n: new Map(), t: new Map(), d: new Map() } // row -> { above: [], below: [] }
  const add = (row, col, where, text) => {
    const m = pieces[col]
    if (!m.has(row)) m.set(row, { above: [], below: [] })
    m.get(row)[where].push(text)
  }
  for (const it of items) {
    if (it.row) continue
    for (const r of runs(it.line, starts)) {
      const col = COLS[r.col]
      let prev, next
      for (const row of rows) {
        if (row.idx < it.idx) prev = row
        else if (!next) next = row
      }
      let target
      if (!prev) target = next
      else if (!next) target = prev
      else {
        const dp = it.idx - prev.idx
        const dn = next.idx - it.idx
        if (dp !== dn) target = dp < dn ? prev : next
        else if (!prev.own[col] && pieces[col].get(prev)?.above.length) target = prev
        else if (!next.own[col]) target = next
        else target = prev
      }
      add(target, col, target.idx > it.idx ? 'above' : 'below', r.text)
    }
  }
  return rows.map((row) => {
    const cell = (col) => {
      const p = pieces[col].get(row) ?? { above: [], below: [] }
      return [...p.above, row.own[col], ...p.below].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim() || undefined
    }
    return { code: row.code, name: cell('n'), group: cell('t'), dci: cell('d'), ...(row.tail ?? {}) }
  })
}

/** Texte `pdftotext -layout` de la liste MUGEF-CI → produits { code, name, group, dci, categ, type, price, regime }. */
export function parseMugef(text) {
  const out = []
  const seen = new Set()
  for (const page of text.split('\f')) {
    for (const r of parsePage(page)) {
      if (!r.name || !r.price || seen.has(r.code)) continue
      seen.add(r.code)
      out.push(r)
    }
  }
  return out
}

/**
 * Applique la liste MUGEF-CI à la base PHARMA MED (format compact de medicaments.json) :
 *  - produit déjà connu (même code produit, sinon même nom exact) : le prix MUGEF remplace l'ancien
 *    (s = 'm'), le libellé MUGEF remplace l'ancien, DCI et groupe complétés s'ils manquaient ;
 *  - produit absent : nouvelle fiche (y = 1, ajoutée par la liste MUGEF).
 * Les fiches ajoutées lors d'un passage précédent (y = 1) sont retirées puis recréées : le traitement
 * peut être relancé chaque jour sans doublon. Les fiches AIRP seules (z = 1) ne sont pas touchées :
 * official.mjs les recrée après ce script.
 */
export function mergeMugef(rows, items) {
  const kept = rows.filter((r) => !r.y && !r.z)
  const byCode = new Map()
  const byName = new Map()
  for (const r of kept) {
    if (r.c) byCode.set(r.c, r)
    const k = medKey(r.n)
    byName.set(k, byName.has(k) ? null : r)
  }
  let updated = 0
  const added = []
  const used = new Set()
  for (const m of items) {
    let r = byCode.get(m.code)
    if (!r) {
      const cand = byName.get(medKey(m.name))
      if (cand && !cand.c) r = cand
    }
    if (r && !used.has(r)) {
      used.add(r)
      if (!r.c) r.c = m.code
      if (r.c === m.code) r.n = m.name // libellé MUGEF, plus propre que l'ancienne liste (« B/l 0 » → « B/10 »)
      r.p = m.price
      r.s = 'm'
      if (!r.d && m.dci) r.d = m.dci
      if (!r.t && m.group) r.t = m.group
      if (!r.g) { const g = dosageOf(m.name); if (g) r.g = g }
      updated++
      continue
    }
    if (byCode.has(m.code)) continue
    const row = { i: `med-${m.code}`, c: m.code, n: m.name, d: m.dci, g: dosageOf(m.name), t: m.group, p: m.price, s: 'm', y: 1 }
    for (const k of Object.keys(row)) if (row[k] === undefined) delete row[k]
    added.push(row)
  }
  const ids = new Set(kept.map((r) => r.i))
  for (const r of added) { let id = r.i, n = 2; while (ids.has(id)) id = `${r.i}-${n++}`; r.i = id; ids.add(id) }
  rows.splice(0, rows.length, ...kept, ...added, ...rows.filter((r) => r.z))
  return { updated, added: added.length }
}

export const isMugefList = (url) => /liste-des-medicaments-remboursables/i.test(url) && /\.pdf$/i.test(url) && !/CMU-|REGIME-COMPLEMENTAIRE/i.test(url)
