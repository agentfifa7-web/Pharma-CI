// Montants dus, remboursements et alertes anti-fraude : npm test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' })
const { duePayment, paidAmount, refundOf } = await vite.ssrLoadModule('/src/lib/pricing.ts')
const { detectFraud } = await vite.ssrLoadModule('/src/lib/fraud.ts')
const { replacePharmacies } = await vite.ssrLoadModule('/src/data/pharmacies.ts')
test.after(() => vite.close())

const ok = { confirmedAt: 'x' }
const m = (over = {}) => ({
  id: 'MIS-1', prescriptionId: 'ORD-1', patientPhone: '07', createdAt: '2026-12-01', status: 'livree', deliveryPosition: { lat: 5.3, lng: -4 },
  estimate: { medications: 4000, service: 200, delivery: 800, total: 5000 }, payment: { amount: 5000, ...ok }, ...over,
})
const invoice = (amount) => ({ invoice: { amount, pharmacyName: 'P', date: '2026-12-02', lines: [] } })

test('montant à payer', () => {
  assert.equal(duePayment(m({ status: 'attente_paiement', payment: { amount: 5000 } })).amount, 5000)
  assert.equal(duePayment(m({ status: 'ecart_prix', ...invoice(6000) })).amount, 2000)
})
test('remboursements', () => {
  assert.equal(refundOf(m({ status: 'annulee', payment: { amount: 5000 } })).amount, 0, 'annulée sans paiement')
  assert.deepEqual(refundOf(m({ status: 'annulee' })), { amount: 5000, toVerify: false }, 'médicaments compris')
  assert.deepEqual(refundOf(m({ status: 'annulee', payment: { amount: 5000, reference: 'T' } })), { amount: 5000, toVerify: true })
  assert.equal(refundOf(m({ status: 'annulee', payment: { amount: 5000, reference: 'T', refusedNote: 'non' } })).amount, 0)
  assert.equal(refundOf(m({ ...invoice(3000) })).amount, 1000, 'trop-perçu')
  assert.equal(refundOf(m({ ...invoice(6000), payment: { amount: 5000, ...ok, complement: { amount: 2000, ...ok } } })).amount, 0)
  assert.equal(refundOf(m({ status: 'annulee', payment: { amount: 5000, ...ok, refundedAt: 'x' } })).amount, 0)
  assert.equal(refundOf(m({ status: 'en_route', ...invoice(3000) })).amount, 0, 'en cours')
  assert.equal(paidAmount(m({ payment: { amount: 5000, ...ok, complement: { amount: 2000 } } })), 5000)
})
test('fraude', () => {
  replacePharmacies([{ id: 'loin', name: 'Loin', position: { lat: 7.7, lng: -5 } }], { label: 't' })
  const kinds = (list) => detectFraud(list).map((f) => [f.kind, f.ref, f.severity])
  assert.deepEqual(kinds([m(), m({ id: 'MIS-2', createdAt: '2026-12-03', patientPhone: '05' })]), [['doublon_ordonnance', 'MIS-2', 'elevee']])
  assert.deepEqual(kinds([m(), m({ id: 'MIS-2', createdAt: '2026-12-03' })]), [['doublon_ordonnance', 'MIS-2', 'moyenne']])
  assert.deepEqual(kinds([m({ status: 'annulee' }), m({ id: 'MIS-2' })]), [], 'recommandée après annulation')
  assert.deepEqual(kinds([m({ ...invoice(8000) })]), [['ecart_facture', 'MIS-1', 'elevee']])
  assert.deepEqual(kinds([m({ pharmacyId: 'loin' })]), [['localisation_incoherente', 'MIS-1', 'moyenne']])
})
