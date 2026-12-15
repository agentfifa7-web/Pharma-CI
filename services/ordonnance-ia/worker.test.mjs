import { DatabaseSync } from 'node:sqlite'
import worker from './worker.js'
import assert from 'node:assert/strict'
const sql = new DatabaseSync(':memory:')
const DB = { prepare(q) { const st = sql.prepare(q); let args = []; const o = {
  bind(...a) { args = a; return o },
  async run() { const r = st.run(...args); return { meta: { changes: r.changes } } },
  async first() { return st.get(...args) ?? null },
  async all() { return { results: st.all(...args) } } }; return o } }
const env = { DB, AGENT_CODE: 'commun123', ADMIN_CODE: 'admin-secret', GEMINI_API_KEY: '' }
const O = 'https://www.pharma-ci.org'
let ip = '1.1.1.1'
async function call(method, path, { body, h = {} } = {}) {
  const res = await worker.fetch(new Request('https://w.dev' + path, { method, headers: { Origin: O, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...h }, body: body ? JSON.stringify(body) : undefined }), env)
  return { status: res.status, body: await res.json().catch(() => null) }
}
const mission = { id: 'MIS-ABC123', token: 'x'.repeat(20), otp: '4321', status: 'payee', patientName: 'Awa', patientPhone: '0707070707', deliveryAddress: 'Cocody Riviera 3', deliveryPosition: { lat: 5.3612, lng: -3.9871 }, estimate: { total: 5000 }, prescription: { id: 'p', lines: [{ name: 'DOLIPRANE' }], previews: ['data:x'], fileNames: ['a.jpg'] }, timeline: [] }
let r = await call('POST', '/missions', { body: { mission } }); assert.equal(r.status, 200)
// Paiement Wave avant l'achat : la mission attend la confirmation de l'administration
r = await call('GET', '/missions', { h: { 'X-Agent-Code': 'commun123' } }); assert.equal(r.body.missions.length, 0, 'invisible des agents avant paiement')
const PT = { 'X-Mission-Token': 'x'.repeat(20) }
r = await call('GET', '/missions/MIS-ABC123', { h: PT }); let pm = r.body.mission
assert.equal(pm.status, 'attente_paiement'); assert.equal(pm.payment.amount, 5000)
r = await call('PUT', '/missions/MIS-ABC123', { body: { mission: { ...pm, status: 'payee' }, baseRev: pm.rev }, h: PT }); assert.equal(r.status, 403, 'le patient ne peut pas se déclarer payé')
r = await call('PUT', '/missions/MIS-ABC123', { body: { mission: { ...pm, payment: { reference: 'T_ABC', confirmedAt: 'x', amount: 1 } }, baseRev: pm.rev }, h: PT }); assert.equal(r.status, 200)
r = await call('GET', '/payments-pending', { h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.body.missions[0].payment.reference, 'T_ABC'); assert.equal(r.body.missions[0].payment.amount, 5000); assert.equal(r.body.missions[0].payment.confirmedAt, undefined)
r = await call('PUT', '/missions/MIS-ABC123/paiement', { body: { decision: 'recu' }, h: { 'X-Admin-Code': 'faux' } }); assert.equal(r.status, 401)
r = await call('PUT', '/missions/MIS-ABC123/paiement', { body: { decision: 'introuvable' }, h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.status, 200)
r = await call('GET', '/missions/MIS-ABC123', { h: PT }); assert.ok(r.body.mission.payment.refusedNote)
r = await call('PUT', '/missions/MIS-ABC123/paiement', { body: { decision: 'recu' }, h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.status, 200)
r = await call('GET', '/missions/MIS-ABC123', { h: PT }); assert.equal(r.body.mission.status, 'payee'); assert.ok(r.body.mission.payment.confirmedAt)
r = await call('PUT', '/payment', { body: { payment: { waveQr: 'data:image/png;base64,AAAA', waveLink: 'https://pay.wave.com/m/test', waveName: 'PHARMA CI' } }, h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.status, 200)
r = await call('GET', '/payment'); assert.equal(r.body.payment.waveName, 'PHARMA CI')
// Transition : ancien code commun accepté tant qu'aucun code personnel
r = await call('GET', '/missions', { h: { 'X-Agent-Code': 'commun123' } }); assert.equal(r.status, 200); assert.equal(r.body.missions[0].patientName, 'Awa')
r = await call('GET', '/me', { h: { 'X-Agent-Code': 'commun123' } }); assert.equal(r.body.role, 'commun')
// Création de deux codes personnels
r = await call('POST', '/codes', { body: { name: 'Koffi' }, h: { 'X-Admin-Code': 'nope' } }); assert.equal(r.status, 401)
const a = (await call('POST', '/codes', { body: { name: 'Koffi' }, h: { 'X-Admin-Code': 'admin-secret' } })).body
const b = (await call('POST', '/codes', { body: { name: 'Yao' }, h: { 'X-Admin-Code': 'admin-secret' } })).body
assert.ok(a.code && a.agentId)
r = await call('GET', '/missions', { h: { 'X-Agent-Code': 'commun123' } }); assert.equal(r.status, 401, 'code commun refusé après création des codes')
r = await call('GET', '/me', { h: { 'X-Agent-Code': a.code } }); assert.deepEqual(r.body, { role: 'agent', agentId: a.agentId, name: 'Koffi' })
// Mission libre masquée
r = await call('GET', '/missions', { h: { 'X-Agent-Code': a.code } }); let m = r.body.missions[0]
assert.equal(m.patientName, 'Patient PHARMA CI'); assert.equal(m.patientPhone, undefined); assert.equal(m.prescription.previews.length, 0); assert.equal(m.deliveryPosition.lat, 5.36)
// Koffi accepte (avec sa copie masquée), en tentant de changer le prix
r = await call('PUT', '/missions/MIS-ABC123', { body: { mission: { ...m, status: 'agent_affecte', agentId: a.agentId, estimate: { total: 1 } }, baseRev: m.rev }, h: { 'X-Agent-Code': a.code } }); assert.equal(r.status, 200, JSON.stringify(r.body))
r = await call('GET', '/missions/MIS-ABC123', { h: { 'X-Agent-Code': a.code } }); m = r.body.mission
assert.equal(m.patientName, 'Awa'); assert.equal(m.estimate.total, 5000); assert.equal(m.prescription.previews.length, 1); assert.equal(m.otp, undefined)
// Yao ne voit plus la mission et ne peut pas la prendre
r = await call('GET', '/missions', { h: { 'X-Agent-Code': b.code } }); assert.equal(r.body.missions.length, 0)
r = await call('GET', '/missions/MIS-ABC123', { h: { 'X-Agent-Code': b.code } }); assert.equal(r.status, 401)
r = await call('PUT', '/missions/MIS-ABC123', { body: { mission: { ...m, agentId: b.agentId }, baseRev: m.rev }, h: { 'X-Agent-Code': b.code } }); assert.equal(r.status, 401)
// Livraison : code OTP requis
r = await call('PUT', '/missions/MIS-ABC123', { body: { mission: { ...m, status: 'livree' }, baseRev: m.rev, otp: '0000' }, h: { 'X-Agent-Code': a.code } }); assert.equal(r.status, 403)
r = await call('PUT', '/missions/MIS-ABC123', { body: { mission: { ...m, status: 'livree' }, baseRev: m.rev, otp: '4321' }, h: { 'X-Agent-Code': a.code } }); assert.equal(r.status, 200)
// Patient voit tout, y compris OTP
r = await call('GET', '/missions/MIS-ABC123', { h: { 'X-Mission-Token': 'x'.repeat(20) } }); assert.equal(r.body.mission.otp, '4321'); assert.equal(r.body.mission.status, 'livree')
// Agents : profil
r = await call('PUT', `/agents/${a.agentId}`, { body: { agent: { id: a.agentId, name: 'Koffi', phone: '07' } }, h: { 'X-Agent-Code': a.code } }); assert.equal(r.status, 200)
r = await call('PUT', `/agents/${b.agentId}`, { body: { agent: { id: b.agentId, name: 'pirate' } }, h: { 'X-Agent-Code': a.code } }); assert.equal(r.status, 403)
r = await call('DELETE', `/agents/${b.agentId}`, { h: { 'X-Agent-Code': a.code } }); assert.equal(r.status, 403)
r = await call('GET', '/agents', { h: { 'X-Agent-Code': a.code } }); assert.equal(r.body.agents.length, 1)
r = await call('GET', '/agents', { h: { 'X-Agent-Code': 'admin-secret' } }); assert.equal(r.status, 200)
r = await call('GET', '/codes', { h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.body.codes.length, 2); assert.equal(r.body.sharedCodeAccepted, false)
// Désactivation
r = await call('DELETE', `/codes/${a.agentId}`, { h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.status, 200)
r = await call('GET', '/missions', { h: { 'X-Agent-Code': a.code } }); assert.equal(r.status, 401)
// Limite d'essais
ip = '9.9.9.9'
for (let i = 0; i < 10; i++) await call('GET', '/missions', { h: { 'X-Agent-Code': 'faux' + i } })
r = await call('GET', '/missions', { h: { 'X-Agent-Code': b.code } }); assert.equal(r.status, 429)
r = await call('GET', '/admin-check', { h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.status, 429)
ip = '2.2.2.2'
r = await call('GET', '/admin-check', { h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.status, 200)
// Limite de commandes
ip = '3.3.3.3'
for (let i = 0; i < 10; i++) await call('POST', '/missions', { body: { mission: { ...mission, id: 'MIS-Z' + i + 'AAAA' } } })
r = await call('POST', '/missions', { body: { mission: { ...mission, id: 'MIS-ZZZZZZ' } } }); assert.equal(r.status, 429)
// Diagnostic protégé
r = await call('GET', '/?diagnostic'); assert.equal(r.body.base, undefined); assert.ok(r.body.diagnostic)
r = await call('GET', '/?diagnostic=admin-secret'); assert.equal(typeof r.body.base, 'object'); assert.equal(r.body.version, 13)
console.log('TOUS LES TESTS OK', r.body.base)
