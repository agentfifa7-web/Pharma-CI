#!/usr/bin/env node
/**
 * Tour de garde officiel publié chaque mois par l'UNPPCI (Union nationale des pharmaciens privés de Côte d'Ivoire),
 * deux PDF : Abidjan et intérieur → garde/AAAA-MM.json, fusionné ensuite par roster.mjs.
 *
 * Un mois en cours est relu à chaque passage (feuilles rectificatives). En cas d'échec, le fichier précédent est conservé.
 * Il faut `pdftotext` (paquet poppler-utils).
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { noteFailure } from './etat.mjs'
import { buildRoster } from './roster-parse.mjs'
import { monthArticles, monthDocs } from './unppci-parse.mjs'

const SITE = 'https://www.unppci.org'
const ROSTERS = join(dirname(fileURLToPath(import.meta.url)), 'garde')
const UA = 'PHARMA-CI-sync/1.0 (+https://github.com/agentfifa7-web/pharma-ci)'
const log = (...a) => console.log('[unppci]', ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Leur serveur coupe parfois la connexion : plusieurs essais espacés. */
async function get(path) {
  for (let attempt = 1; ; attempt++) {
    try {
      await sleep(1000)
      const res = await fetch(`${SITE}/${path}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (e) {
      if (attempt === 5) throw new Error(`${path} : ${e.cause?.code ?? e.message}`)
      await sleep(3000 * attempt)
    }
  }
}

async function pdfText(id) {
  const dir = await mkdtemp(join(tmpdir(), 'unppci-'))
  try {
    const pdf = join(dir, 'garde.pdf')
    await writeFile(pdf, await get(`controllers/downloads.php?id=${id}`))
    return (await promisify(execFile)('pdftotext', ['-layout', pdf, '-'], { maxBuffer: 20e6 })).stdout
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

try {
  const articles = monthArticles((await get('?p=articles&cat=4')).toString())
  if (!articles.length) throw new Error('aucun tour de garde trouvé — page modifiée ?')
  const now = new Date()
  const previousMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1)).toISOString().slice(0, 7)
  // Le mois précédent peut encore couvrir la semaine en cours.
  for (const { id, month } of articles.filter((a) => a.month >= previousMonth)) {
    const file = join(ROSTERS, `${month}.json`)
    const known = await readFile(file, 'utf8').catch(() => undefined)
    if (known && JSON.parse(known).weeks.at(-1).end < now.toISOString()) continue
    const docs = monthDocs((await get(`?p=articles&id=${id}`)).toString())
    if (!docs.abidjan || !docs.interior) throw new Error(`${month} : document d’Abidjan ou de l’intérieur absent`)
    const texts = []
    for (const doc of [docs.abidjan, docs.interior, ...docs.corrections]) texts.push(await pdfText(doc))
    const [abidjan, interior, ...corrections] = texts
    const roster = buildRoster(month, abidjan, interior, corrections)
    await writeFile(file, JSON.stringify(roster, null, 1) + '\n')
    log(`${month} : ${roster.weeks.length} semaines, ${roster.entries.length} gardes, ${corrections.length} feuille(s) rectificative(s)`)
  }
} catch (e) {
  console.warn('[unppci] échec, listes précédentes conservées —', e.message)
  await noteFailure('UNPPCI (tour de garde)', e.message)
}
