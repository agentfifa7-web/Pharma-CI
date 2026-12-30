#!/usr/bin/env node
/**
 * Prix à jour des médicaments : liste des médicaments remboursables de la MUGEF-CI (PDF public, plusieurs
 * éditions par an sur https://www.mugef-ci.com). Lancé chaque jour après sync.mjs et avant official.mjs :
 *
 *   node scripts/sync-pharmacies/mugef.mjs             # cherche la dernière édition, puis met à jour medicaments.json
 *   node scripts/sync-pharmacies/mugef.mjs --offline   # applique seulement la copie déjà enregistrée
 *
 * La dernière édition lue est gardée dans scripts/sync-pharmacies/mugef/liste.json : si le site de la MUGEF
 * ne répond pas, les prix de cette copie sont quand même appliqués. Il faut `pdftotext` (paquet poppler-utils).
 */
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { noteFailure } from './etat.mjs'
import { isMugefList, mergeMugef, mugefEdition, parseMugef } from './mugef-parse.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DATA = join(HERE, '..', '..', 'public', 'data', 'medicaments.json')
const CACHE = join(HERE, 'mugef', 'liste.json')
const MEDIA_API = 'https://www.mugef-ci.com/wp-json/wp/v2/media?search=remboursables&per_page=50&_fields=source_url,date'
const UA = 'PHARMA-CI-sync/1.0 (+https://github.com/agentfifa7-web/pharma-ci)'
const OFFLINE = process.argv.includes('--offline')
const log = (...a) => console.log('[mugef]', ...a)

async function get(url, type = 'json') {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(180000) })
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`)
  return type === 'json' ? res.json() : Buffer.from(await res.arrayBuffer())
}

/** Adresse du PDF de la dernière édition publiée. */
async function latestUrl() {
  const media = await get(MEDIA_API)
  const lists = media.filter((m) => isMugefList(m.source_url)).sort((a, b) => b.date.localeCompare(a.date))
  if (!lists.length) throw new Error('aucune liste trouvée sur mugef-ci.com')
  return lists[0].source_url
}

async function readList(url) {
  const dir = await mkdtemp(join(tmpdir(), 'mugef-'))
  try {
    const pdf = join(dir, 'liste.pdf')
    await writeFile(pdf, await get(url, 'pdf'))
    await promisify(execFile)('pdftotext', ['-layout', pdf, join(dir, 'liste.txt')])
    const text = await readFile(join(dir, 'liste.txt'), 'utf8')
    const items = parseMugef(text)
    if (items.length < 3000) throw new Error(`liste incomplète (${items.length} produits)`)
    return { url, ...mugefEdition(text), checkedAt: new Date().toISOString(), total: items.length, items }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

let list = existsSync(CACHE) ? JSON.parse(await readFile(CACHE, 'utf8')) : undefined
if (!OFFLINE) {
  try {
    const url = await latestUrl()
    if (list?.url === url) log(`édition déjà connue : ${list.label} (${list.total} produits)`)
    else {
      list = await readList(url)
      await mkdir(dirname(CACHE), { recursive: true })
      await writeFile(CACHE, JSON.stringify(list))
      log(`nouvelle édition : ${list.label} — ${list.total} produits`)
    }
  } catch (e) {
    log(`site MUGEF-CI indisponible (${e.message}) : on garde la copie enregistrée`)
    await noteFailure('Prix des médicaments (MUGEF-CI)', e.message)
  }
}
if (!list) {
  log('aucune liste MUGEF-CI disponible : medicaments.json inchangé')
  process.exit(0)
}

const data = JSON.parse(await readFile(DATA, 'utf8'))
const { updated, added } = mergeMugef(data.medications, list.items)
data.sources = {
  ...data.sources,
  mugef: { url: list.url, label: `Liste des médicaments remboursables MUGEF-CI — édition ${list.label?.toLowerCase() ?? ''}`.trim(), modified: list.date, total: list.total },
}
data.counts = { ...data.counts, total: data.medications.length, mugef: list.total, mugefMisAJour: updated, mugefAjoutes: added }
await writeFile(DATA, JSON.stringify(data))
log(`${updated} médicaments mis à jour (prix ${list.label}), ${added} nouveaux médicaments ajoutés`)
