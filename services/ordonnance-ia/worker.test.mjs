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
r = await call('GET', '/?diagnostic=admin-secret'); assert.equal(typeof r.body.base, 'object'); assert.equal(r.body.version, 19)

// ---- Comptes de connexion ----
ip = '4.4.4.4'
// Patient : inscription, connexion, session
r = await call('POST', '/auth/register', { body: { name: 'Awa Koné', phone: '+225 07 08 09 10 11', password: '123' } }); assert.equal(r.status, 400, 'mot de passe trop court')
r = await call('POST', '/auth/register', { body: { name: 'Awa Koné', phone: '0608091011', password: 'secret1' } }); assert.equal(r.status, 400, 'numéro invalide')
r = await call('POST', '/auth/register', { body: { name: 'Awa Koné', phone: '+225 07 08 09 10 11', password: 'secret1' } }); assert.equal(r.status, 200, JSON.stringify(r.body))
assert.equal(r.body.user.phone, '0708091011'); assert.equal(r.body.user.role, 'patient'); assert.ok(r.body.token.startsWith('pcs_'))
const patientTok = r.body.token
r = await call('POST', '/auth/register', { body: { name: 'Autre', phone: '07 08 09 10 11', password: 'secret2' } }); assert.equal(r.status, 409, 'numéro déjà pris')
r = await call('POST', '/auth/login', { body: { phone: '07 08 09 10 11', password: 'mauvais' } }); assert.equal(r.status, 401)
r = await call('POST', '/auth/login', { body: { phone: '0708091011', password: 'secret1' } }); assert.equal(r.status, 200); const patientTok2 = r.body.token
r = await call('GET', '/auth/me', { h: { Authorization: 'Bearer ' + patientTok } }); assert.equal(r.body.user.name, 'Awa Koné')
r = await call('PUT', '/auth/me', { body: { name: 'Awa K.', profile: { address: 'Yopougon', commune: 'Yopougon' } }, h: { Authorization: 'Bearer ' + patientTok } }); assert.equal(r.body.user.profile.address, 'Yopougon')
// Un patient n'est ni agent ni admin
r = await call('GET', '/missions', { h: { 'X-Agent-Code': patientTok } }); assert.equal(r.status, 401)
r = await call('GET', '/admin-check', { h: { 'X-Admin-Code': patientTok } }); assert.equal(r.status, 401)
// Commande liée au compte, retrouvée sur un autre téléphone
ip = '4.4.4.5'
r = await call('POST', '/missions', { body: { mission: { ...mission, id: 'MIS-ACCT01', ownerId: 'us-pirate' } }, h: { Authorization: 'Bearer ' + patientTok } }); assert.equal(r.status, 200)
r = await call('POST', '/missions', { body: { mission: { ...mission, id: 'MIS-ANON01' } } }); assert.equal(r.status, 200)
r = await call('GET', '/auth/missions', { h: { Authorization: 'Bearer ' + patientTok2 } }); assert.deepEqual(r.body.missions.map((x) => x.id), ['MIS-ACCT01']); assert.equal(r.body.missions[0].token, 'x'.repeat(20))
// Changement de mot de passe : les autres appareils sont déconnectés
r = await call('PUT', '/auth/password', { body: { current: 'secret1', password: 'nouveau1' }, h: { Authorization: 'Bearer ' + patientTok } }); assert.equal(r.status, 200)
r = await call('GET', '/auth/me', { h: { Authorization: 'Bearer ' + patientTok2 } }); assert.equal(r.status, 401)
r = await call('POST', '/auth/logout', { h: { Authorization: 'Bearer ' + patientTok } }); assert.equal(r.status, 200)
r = await call('GET', '/auth/me', { h: { Authorization: 'Bearer ' + patientTok } }); assert.equal(r.status, 401)
// Administratrice : compte créé avec ADMIN_CODE, puis connexion par téléphone
ip = '4.4.4.6'
r = await call('POST', '/auth/activate', { body: { kind: 'admin', code: 'faux', name: 'Assa', phone: '0505050505', password: 'adminpass' } }); assert.equal(r.status, 401)
r = await call('POST', '/auth/activate', { body: { kind: 'admin', code: 'admin-secret', name: 'Assa', phone: '0505050505', password: 'adminpass' } }); assert.equal(r.status, 200); assert.equal(r.body.user.role, 'admin')
r = await call('POST', '/auth/login', { body: { phone: '0505050505', password: 'adminpass' } }); const adminTok = r.body.token
r = await call('GET', '/admin-check', { h: { 'X-Admin-Code': adminTok } }); assert.equal(r.status, 200)
r = await call('GET', '/me', { h: { 'X-Agent-Code': adminTok } }); assert.equal(r.body.role, 'admin')
// Agent : code d'activation (une seule fois), puis connexion par téléphone
const c = (await call('POST', '/codes', { body: { name: 'Moussa' }, h: { 'X-Admin-Code': adminTok } })).body; assert.ok(c.code)
r = await call('POST', '/auth/activate', { body: { kind: 'agent', code: c.code, name: 'Moussa Traoré', phone: '0101010101', password: 'agentpass' } }); assert.equal(r.status, 200); assert.equal(r.body.user.agentId, c.agentId)
r = await call('POST', '/auth/activate', { body: { kind: 'agent', code: c.code, name: 'Pirate', phone: '0101010102', password: 'agentpass' } }); assert.equal(r.status, 401, 'code déjà utilisé')
r = await call('GET', '/me', { h: { 'X-Agent-Code': c.code } }); assert.equal(r.status, 401, 'le code brut ne marche plus')
r = await call('POST', '/auth/login', { body: { phone: '0101010101', password: 'agentpass' } }); const agentTok = r.body.token
r = await call('GET', '/me', { h: { 'X-Agent-Code': agentTok } }); assert.deepEqual(r.body, { role: 'agent', agentId: c.agentId, name: 'Moussa Traoré' })
r = await call('GET', '/missions', { h: { 'X-Agent-Code': agentTok } }); assert.equal(r.status, 200)
r = await call('GET', '/admin-check', { h: { 'X-Admin-Code': agentTok } }); assert.equal(r.status, 401)
// Admin : liste des comptes, mot de passe provisoire, retrait de l'agent
r = await call('GET', '/users', { h: { 'X-Admin-Code': agentTok } }); assert.equal(r.status, 401)
r = await call('GET', '/users', { h: { 'X-Admin-Code': adminTok } }); assert.equal(r.body.users.length, 3); assert.equal(r.body.users[0].pass, undefined)
const awa = r.body.users.find((u) => u.phone === '0708091011')
r = await call('PUT', '/users/' + awa.id, { body: { resetPassword: true }, h: { 'X-Admin-Code': adminTok } }); const tmp = r.body.temporaryPassword; assert.equal(tmp.length, 8)
r = await call('POST', '/auth/login', { body: { phone: '0708091011', password: tmp } }); assert.equal(r.status, 200)
r = await call('PUT', '/users/' + awa.id, { body: { active: false }, h: { 'X-Admin-Code': adminTok } }); assert.equal(r.body.user.active, false)
r = await call('POST', '/auth/login', { body: { phone: '0708091011', password: tmp } }); assert.equal(r.status, 403)
r = await call('DELETE', '/codes/' + c.agentId, { h: { 'X-Admin-Code': adminTok } }); assert.equal(r.status, 200)
r = await call('GET', '/missions', { h: { 'X-Agent-Code': agentTok } }); assert.equal(r.status, 401, 'agent retiré : session refusée')
r = await call('POST', '/auth/login', { body: { phone: '0101010101', password: 'agentpass' } }); assert.equal(r.status, 403)
// Avis et notes des pharmacies
ip = '5.5.5.5'
const B = (t) => ({ Authorization: 'Bearer ' + t })
r = await call('POST', '/auth/register', { body: { name: 'Fatou Bamba Koné', phone: '0700000001', password: 'fatoupass' } }); const fatou = r.body.token
r = await call('POST', '/auth/register', { body: { name: 'Ibrahim', phone: '0700000002', password: 'ibrapass' } }); const ibra = r.body.token
r = await call('POST', '/reviews', { body: { pharmacyId: 'pg-10791', rating: 5, comment: 'Accueil top' } }); assert.equal(r.status, 401, 'connexion obligatoire')
r = await call('POST', '/reviews', { body: { pharmacyId: 'pg-10791', rating: 6 }, h: B(fatou) }); assert.equal(r.status, 400)
r = await call('POST', '/reviews', { body: { pharmacyId: 'pg-10791', rating: 5, comment: 'Accueil top' }, h: B(fatou) }); assert.equal(r.status, 200); assert.equal(r.body.review.author, 'Fatou K.')
r = await call('POST', '/reviews', { body: { pharmacyId: 'pg-10791', rating: 4, comment: 'Accueil bien' }, h: B(fatou) }); assert.equal(r.status, 200, 'modifier son avis')
r = await call('POST', '/reviews', { body: { pharmacyId: 'pg-10791', rating: 1, comment: 'Arnaque !!!' }, h: B(ibra) }); const bad = r.body.review.id
r = await call('POST', '/reviews', { body: { pharmacyId: 'pg-10791', rating: 3 }, h: { 'X-Agent-Code': adminTok, ...B(adminTok) } }); assert.equal(r.status, 403, 'seulement les clients')
r = await call('GET', '/reviews?pharmacy=pg-10791', { h: B(fatou) })
assert.equal(r.body.summary.count, 2); assert.equal(r.body.summary.average, 2.5); assert.deepEqual(r.body.summary.counts, [1, 0, 0, 1, 0]); assert.equal(r.body.mine.rating, 4)
assert.equal(r.body.reviews[0].userId, undefined, 'identité du client non publiée'); assert.ok(!JSON.stringify(r.body).includes('0700000001'))
r = await call('GET', '/reviews/summary'); assert.deepEqual(r.body.ratings['pg-10791'], [2.5, 2])
// Signalement puis modération
r = await call('POST', `/reviews/${bad}/report`); assert.equal(r.status, 200)
r = await call('POST', `/reviews/${bad}/report`); assert.equal(r.status, 200)
r = await call('GET', '/reviews?all=1', { h: { 'X-Admin-Code': agentTok } }); assert.equal(r.status, 401)
r = await call('GET', '/reviews?all=1', { h: { 'X-Admin-Code': adminTok } }); assert.equal(r.body.reviews[0].id, bad, 'signalé en premier'); assert.equal(r.body.reviews[0].reports, 1, 'un signalement par appareil')
r = await call('PUT', `/reviews/${bad}`, { body: { status: 'masque' }, h: { 'X-Admin-Code': adminTok } }); assert.equal(r.body.review.status, 'masque')
r = await call('GET', '/reviews?pharmacy=pg-10791'); assert.equal(r.body.summary.count, 1); assert.equal(r.body.mine, undefined)
r = await call('POST', '/reviews', { body: { pharmacyId: 'pg-10791', rating: 2, comment: 'modifié' }, h: B(ibra) }); assert.equal(r.body.review.status, 'masque', 'reste masqué après modification')
r = await call('GET', '/reviews?pharmacy=pg-10791', { h: B(ibra) }); assert.equal(r.body.mine.status, 'masque')
r = await call('DELETE', `/reviews/${bad}`, { h: B(fatou) }); assert.equal(r.status, 401, 'pas l’avis d’un autre')
r = await call('DELETE', `/reviews/${bad}`, { h: B(ibra) }); assert.equal(r.status, 200)
r = await call('GET', '/reviews?all=1', { h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.body.reviews.length, 1)
r = await call('DELETE', `/reviews/${r.body.reviews[0].id}`, { h: { 'X-Admin-Code': 'admin-secret' } }); assert.equal(r.status, 200)
r = await call('GET', '/reviews/summary'); assert.deepEqual(r.body.ratings, {})
// ---- v19 : facture supérieure à l'estimation, remboursements ----
ip = '5.5.5.6'
{
  const AG = { 'X-Agent-Code': b.code }, AD = { 'X-Admin-Code': 'admin-secret' }, M = '/missions/MIS-GAP001'
  const get = async () => (await call('GET', M, { h: PT })).body.mission
  const put = async (change, h, extra) => { const cur = await get(); return call('PUT', M, { body: { mission: { ...cur, ...change }, baseRev: cur.rev, ...extra }, h }) }
  const pay = (decision) => call('PUT', M + '/paiement', { body: { decision }, h: AD })
  await call('POST', '/missions', { body: { mission: { ...mission, id: 'MIS-GAP001', estimate: { medications: 4000, service: 200, delivery: 800, total: 5000 } } } })
  assert.equal((await pay('recu')).status, 200)
  assert.equal((await put({ status: 'agent_affecte', agentId: b.agentId }, AG)).status, 200)
  assert.equal((await put({ status: 'achat_effectue', invoice: { amount: 6000 } }, AG)).status, 403, 'facture plus chère : passage obligé par ecart_prix')
  assert.equal((await put({ status: 'ecart_prix', invoice: { amount: 6000 } }, AG)).status, 200)
  assert.equal((await put({ status: 'achat_effectue', priceDecision: 'accepte' }, PT)).status, 403, 'accepter ne suffit pas')
  assert.equal((await put({ status: 'en_route', invoice: { amount: 1 } }, AG)).status, 403)
  assert.equal((await pay('recu')).status, 409, 'rien à confirmer avant déclaration')
  assert.equal((await put({ invoice: { amount: 1 }, payment: { complement: { reference: 'T_GAP', amount: 1, confirmedAt: 'x' } } }, PT)).status, 200)
  let g = await get(); assert.equal(g.invoice.amount, 6000); assert.equal(g.payment.complement.amount, 2000); assert.equal(g.payment.complement.confirmedAt, undefined); assert.ok(g.payment.confirmedAt)
  assert.ok((await call('GET', '/payments-pending', { h: AD })).body.missions.some((x) => x.id === 'MIS-GAP001'))
  assert.equal((await pay('introuvable')).status, 200); g = await get(); assert.ok(g.payment.complement.refusedNote); assert.equal(g.status, 'ecart_prix')
  assert.equal((await pay('recu')).status, 200); g = await get()
  assert.equal(g.status, 'achat_effectue'); assert.ok(g.payment.complement.confirmedAt); assert.equal(g.payment.complement.refusedNote, undefined); assert.equal(g.payment.amount, 5000)
  assert.equal((await put({ status: 'annulee' }, PT)).status, 403, "pas d'annulation par le patient après l'achat")
  assert.equal((await put({ status: 'en_route' }, AG)).status, 200)
  assert.equal((await pay('rembourse')).status, 409, 'pas de remboursement en cours de mission')
  assert.equal((await put({ status: 'livree' }, AG, { otp: '4321' })).status, 200)
  assert.equal((await pay('rembourse')).status, 200); assert.ok((await get()).payment.refundedAt)
  assert.equal((await pay('rembourse')).status, 409, 'un seul remboursement')
  // Annuler puis se déclarer payé ne contourne pas le paiement
  const F = '/missions/MIS-FREE01'
  await call('POST', '/missions', { body: { mission: { ...mission, id: 'MIS-FREE01' } } })
  let f = (await call('GET', F, { h: PT })).body.mission
  assert.equal((await call('PUT', F, { body: { mission: { ...f, status: 'annulee' }, baseRev: f.rev }, h: PT })).status, 200)
  f = (await call('GET', F, { h: PT })).body.mission
  assert.equal((await call('PUT', F, { body: { mission: { ...f, status: 'payee' }, baseRev: f.rev }, h: PT })).status, 403)
}
// Trop d'essais de mot de passe
ip = '4.4.4.7'
for (let i = 0; i < 10; i++) await call('POST', '/auth/login', { body: { phone: '0505050505', password: 'x' + i } })
r = await call('POST', '/auth/login', { body: { phone: '0505050505', password: 'adminpass' } }); assert.equal(r.status, 429)
// ---- v16 : l'administration crée les comptes des agents ; déconnexion de tout le monde ----
ip = '4.4.4.8'
r = await call('POST', '/auth/login', { body: { phone: '0505050505', password: 'adminpass' } }); const adm2 = r.body.token; assert.ok(adm2)
r = await call('POST', '/users', { body: { role: 'agent', name: 'Ibrahim', phone: '0101020304' }, h: { 'X-Admin-Code': 'pas-admin' } }); assert.equal(r.status, 401)
r = await call('POST', '/users', { body: { role: 'agent', name: 'Ibrahim', phone: '01 01 02 03 04' }, h: { 'X-Admin-Code': adm2 } }); assert.equal(r.status, 200)
assert.equal(r.body.user.role, 'agent'); assert.ok(r.body.user.agentId); const tmpAg = r.body.temporaryPassword; assert.equal(tmpAg.length, 8)
r = await call('POST', '/auth/login', { body: { phone: '0101020304', password: tmpAg } }); assert.equal(r.status, 200); const ibTok = r.body.token
r = await call('GET', '/me', { h: { 'X-Agent-Code': ibTok } }); assert.equal(r.body.role, 'agent'); assert.equal(r.body.name, 'Ibrahim')
r = await call('GET', '/codes', { h: { 'X-Admin-Code': adm2 } }); assert.ok(r.body.codes.some((c) => c.name === 'Ibrahim' && c.active))
r = await call('POST', '/auth/login', { body: { phone: '0505050505', password: 'adminpass' } }); const adm3 = r.body.token
r = await call('POST', '/users/logout-all', { h: { 'X-Admin-Code': adm2 } }); assert.equal(r.status, 200); assert.ok(r.body.closed >= 2)
r = await call('GET', '/me', { h: { 'X-Agent-Code': ibTok } }); assert.equal(r.status, 401, 'agent déconnecté')
r = await call('GET', '/admin-check', { h: { 'X-Admin-Code': adm3 } }); assert.equal(r.status, 401, 'autre session admin déconnectée')
r = await call('GET', '/admin-check', { h: { 'X-Admin-Code': adm2 } }); assert.equal(r.status, 200, 'la session qui appuie reste ouverte')
// ---- v17 : suppression des comptes ----
ip = '4.4.4.9'
r = await call('GET', '/users', { h: { 'X-Admin-Code': adm2 } }); const me = r.body.users.find((u) => u.phone === '0505050505')
r = await call('DELETE', '/users/' + me.id, { h: { 'X-Admin-Code': adm2 } }); assert.equal(r.status, 400, 'pas son propre compte')
r = await call('POST', '/auth/register', { body: { name: 'Test Un', phone: '0711111111', password: 'secret1' } }); const t1 = r.body.user
r = await call('DELETE', '/users/' + t1.id, { h: { 'X-Admin-Code': 'nope' } }); assert.equal(r.status, 401)
r = await call('DELETE', '/users/' + t1.id, { h: { 'X-Admin-Code': adm2 } }); assert.equal(r.status, 200)
r = await call('POST', '/auth/login', { body: { phone: '0711111111', password: 'secret1' } }); assert.equal(r.status, 401)
r = await call('POST', '/auth/register', { body: { name: 'Test Deux', phone: '0722222222', password: 'secret1' } }); assert.equal(r.status, 200)
r = await call('POST', '/users', { body: { role: 'admin', name: 'Second admin', phone: '0533333333' }, h: { 'X-Admin-Code': adm2 } }); assert.equal(r.status, 200)
r = await call('GET', '/missions', { h: { 'X-Agent-Code': 'admin-secret' } }); assert.ok(r.body.missions.length > 0)
r = await call('POST', '/users/purge', { body: { essais: true }, h: { 'X-Admin-Code': adm2 } }); assert.equal(r.status, 200); assert.ok(r.body.comptes >= 2)
r = await call('GET', '/users', { h: { 'X-Admin-Code': adm2 } }); assert.deepEqual(r.body.users.map((u) => u.role), ['admin', 'admin'])
r = await call('GET', '/codes', { h: { 'X-Admin-Code': adm2 } }); assert.equal(r.body.codes.length, 0)
r = await call('GET', '/agents', { h: { 'X-Agent-Code': 'admin-secret' } }); assert.equal(r.body.agents.length, 0)
r = await call('GET', '/missions', { h: { 'X-Agent-Code': 'admin-secret' } }); assert.equal(r.body.missions.length, 0)
r = await call('GET', '/missions', { h: { 'X-Agent-Code': 'commun123' } }); assert.equal(r.status, 401, 'ancien code commun toujours refusé')
r = await call('GET', '/'); assert.ok(r.body.missionsPurgedAt, 'date d\'effacement publiée')
ip = '4.4.5.1'
r = await call('POST', '/auth/register', { body: { name: 'Reste', phone: '0744444444', password: 'secret1' } }); assert.equal(r.status, 200)
r = await call('POST', '/missions', { body: { mission: { ...mission, id: 'MIS-PURGE2' } } }); assert.equal(r.status, 200)
r = await call('POST', '/users/purge', { body: { essais: true, comptes: false }, h: { 'X-Admin-Code': adm2 } }); assert.equal(r.body.missions, 1); assert.equal(r.body.comptes, 0)
r = await call('POST', '/auth/login', { body: { phone: '0744444444', password: 'secret1' } }); assert.equal(r.status, 200, 'les comptes restent')
r = await call('GET', '/missions/MIS-ACCT01', { h: { 'X-Mission-Token': 'x'.repeat(20) } }); assert.equal(r.status, 404)
r = await call('GET', '/admin-check', { h: { 'X-Admin-Code': adm2 } }); assert.equal(r.status, 200, 'admin toujours connectée')
console.log('TOUS LES TESTS OK', r.body)
