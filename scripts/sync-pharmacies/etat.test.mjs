import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newRun, planAlert, withFailure } from './etat.mjs'

const [d1, d2] = ['2026-12-01T06:00:00.000Z', '2026-12-02T06:00:00.000Z']

test('panne : date de début gardée, ticket seulement si elle dure, puis fermé', () => {
  const day1 = withFailure(newRun({ failures: [] }, d1), 'AIRP', 'HTTP 422', d1)
  assert.deepEqual(planAlert(day1, { now: new Date(d1) }), {}, 'un seul passage raté : pas de ticket')
  const day2 = withFailure(newRun(day1, d2), 'AIRP', 'HTTP 422', d2)
  assert.equal(day2.failures[0].since, d1)
  const { action, body } = planAlert(day2, { now: new Date(d2) })
  assert.equal(action, 'create')
  assert.deepEqual(planAlert(day2, { now: new Date(d2), openBody: body }), {}, 'pas de répétition chaque jour')
  const more = { ...day2, failures: [...day2.failures, { source: 'OMS', since: d1 }] }
  assert.equal(planAlert(more, { now: new Date(d2), openBody: body }).action, 'update')
  assert.deepEqual(planAlert(newRun(day2, d2), { openBody: body }), { action: 'close' })
})

test('synchronisation interrompue : ticket immédiat', () => {
  assert.equal(planAlert({ failures: [] }, { crashed: true }).action, 'create')
})
