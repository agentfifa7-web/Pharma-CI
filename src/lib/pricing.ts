import type { LatLng, Mission, MissionPayment, PrescriptionLine } from '../types'
import { medById } from '../data/medications'
import { distanceKm } from './geo'

/** Seuil au-delà duquel un écart facture/estimation est signalé à l'anti-fraude. */
export const FRAUD_PRICE_GAP = 0.3

/**
 * Estimation des médicaments à partir des prix PUBLIÉS uniquement.
 * Une ligne sans prix connu (non identifiée ou prix non publié) ne reçoit aucun montant inventé :
 * elle compte pour 0 et est signalée dans `unknown` (montant à confirmer par la facture).
 */
export function estimateMedications(lines: PrescriptionLine[]) {
  let total = 0
  let unknown = 0
  let priced = 0
  for (const l of lines) {
    const price = medById(l.medicationId)?.price
    if (price) {
      total += price.amount * Math.max(1, l.quantity)
      priced++
    } else unknown++
  }
  return {
    total,
    unknown,
    priced,
    allConfirmed: lines.length > 0 && lines.every((l) => medById(l.medicationId)?.price?.level === 'confirme'),
  }
}

/** Frais de service PHARMA CI : forfait unique. */
export const SERVICE_FEE = 200
export const serviceFee = (_medications: number) => SERVICE_FEE

/** Livraison (pharmacie → patient) : 500 FCFA sous 3 km, 1 000 FCFA de 3 à 6 km, 1 500 FCFA au-delà. */
export function deliveryFee(from: LatLng, to: LatLng) {
  const km = distanceKm(from, to)
  return km < 3 ? 500 : km <= 6 ? 1000 : 1500
}

export function buildEstimate(lines: PrescriptionLine[], nearestPharmacy: LatLng, home: LatLng) {
  const meds = estimateMedications(lines)
  const service = serviceFee(meds.total)
  const delivery = deliveryFee(nearestPharmacy, home)
  return { medications: meds.total, service, delivery, total: meds.total + service + delivery, unknown: meds.unknown, priced: meds.priced, allConfirmed: meds.allConfirmed }
}

/** Paiement attendu du patient : la mission, ou la différence quand la facture dépasse l'estimation. */
export function duePayment(m: Mission): MissionPayment {
  if (m.status !== 'ecart_prix') return m.payment ?? { amount: m.estimate.total }
  return m.payment?.complement ?? { amount: (m.invoice?.amount ?? 0) - m.estimate.medications }
}

const payments = (m: Mission) => [m.payment, m.payment?.complement].filter((p) => !!p)
const sum = (list: { amount: number }[]) => list.reduce((s, p) => s + p.amount, 0)

/** Montant reçu et vérifié par PHARMA CI pour une mission. */
export const paidAmount = (m: Mission) => sum(payments(m).filter((p) => p.confirmedAt))

/**
 * Montant à rendre au patient : tout ce qu'il a payé si la mission est annulée, le trop-perçu si la facture est
 * inférieure à l'estimation. `toVerify` : un paiement déclaré n'a pas encore été retrouvé dans Wave.
 */
export function refundOf(m: Mission): { amount: number; toVerify: boolean } {
  if (m.payment?.refundedAt) return { amount: 0, toVerify: false }
  if (m.status === 'livree' && m.invoice)
    return { amount: Math.max(0, paidAmount(m) - m.invoice.amount - m.estimate.service - m.estimate.delivery), toVerify: false }
  if (m.status !== 'annulee') return { amount: 0, toVerify: false }
  const claimed = payments(m).filter((p) => p.confirmedAt || (p.reference && !p.refusedNote))
  return { amount: sum(claimed), toVerify: claimed.some((p) => !p.confirmedAt) }
}
