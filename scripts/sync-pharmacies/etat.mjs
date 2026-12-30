/** Sources en panne au dernier passage : public/data/etat.json, lu par l'administration et par alerte.mjs. */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'data', 'etat.json')
/** Une panne d'un seul passage est fréquente et sans conséquence : on n'écrit à l'administratrice que si elle dure. */
const ALERT_AFTER_MS = 20 * 3600000
export const TITLE = '⚠️ PHARMA CI : une source de données est en panne'

export const readState = async () => JSON.parse(await readFile(FILE, 'utf8').catch(() => '{"failures":[]}'))
const save = (state) => writeFile(FILE, JSON.stringify(state) + '\n')

export const newRun = (state, now) => ({ checkedAt: now, failures: [], previous: state.failures })
export const withFailure = (state, source, error, now) => ({
  ...state,
  failures: [...state.failures.filter((f) => f.source !== source), { source, error, since: state.previous?.find((f) => f.source === source)?.since ?? now }],
})

export const startRun = async () => save(newRun(await readState(), new Date().toISOString()))
export const noteFailure = async (source, error) => save(withFailure(await readState(), source, error, new Date().toISOString()))

/** Que faire du ticket GitHub : 'create', 'update' (nouvelle source en panne), 'close' ou rien. */
export function planAlert(state, { crashed = false, openBody, now = new Date() } = {}) {
  const lines = state.failures.filter((f) => now - new Date(f.since) >= ALERT_AFTER_MS).map((f) => `- **${f.source}** : en panne depuis le ${f.since.slice(0, 10)}`)
  if (crashed) lines.unshift('- **Mise à jour complète** : arrêtée avant la fin, les gardes et les autres données ne sont plus actualisées')
  if (!lines.length) return openBody !== undefined ? { action: 'close' } : {}
  const body = `La mise à jour automatique a rencontré un problème :\n\n${lines.join('\n')}\n\nLe site continue de fonctionner, mais ces données ne sont plus à jour ou peuvent manquer. Demandez à Claude Code de « corriger la source en panne ».\nCe ticket se ferme tout seul quand tout remarche.`
  if (openBody === undefined) return { action: 'create', body }
  return lines.every((l) => openBody.includes(l)) ? {} : { action: 'update', body }
}
