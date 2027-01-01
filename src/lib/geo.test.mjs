// Position GPS : npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gpsPosition } from './geo.ts'

const geo = (...answers) => ({ calls: 0, getCurrentPosition(ok, fail) { const a = answers[this.calls++]; if (a.code) fail(a); else ok({ coords: { latitude: a.lat, longitude: a.lng } }) } })

test('mesure précise impossible : position approchée ; refus : pas de second essai', async () => {
  const indoors = geo({ code: 3 }, { lat: 5.34, lng: -4.08 })
  assert.deepEqual(await gpsPosition(indoors), { lat: 5.34, lng: -4.08 })
  const denied = geo({ code: 1 }, { lat: 0, lng: 0 })
  await assert.rejects(gpsPosition(denied), { code: 1 })
  assert.equal(denied.calls, 1)
})
