#!/usr/bin/env node
/**
 * Prévient par un ticket GitHub (donc par e-mail) quand une source est en panne. Lancé par GitHub Actions :
 *   node scripts/sync-pharmacies/alerte.mjs [--arret]   # --arret : la synchronisation s'est interrompue
 */
import { execFileSync } from 'node:child_process'
import { TITLE, planAlert, readState } from './etat.mjs'

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' })
const open = JSON.parse(gh('issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title,body')).find((i) => i.title === TITLE)
const { action, body } = planAlert(await readState(), { crashed: process.argv.includes('--arret'), openBody: open?.body })

if (action === 'create') gh('issue', 'create', '--title', TITLE, '--body', body, '--assignee', process.env.GITHUB_REPOSITORY_OWNER)
if (action === 'update') {
  gh('issue', 'edit', String(open.number), '--body', body)
  gh('issue', 'comment', String(open.number), '--body', body)
}
if (action === 'close') gh('issue', 'close', String(open.number), '--comment', 'Tout remarche : la dernière mise à jour s’est bien passée.')
console.log('[alerte]', action ?? 'rien à signaler')
