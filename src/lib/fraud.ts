import { useMemo } from 'react'
import type { FraudEvent, Mission } from '../types'
import { PHARMACIES } from '../data/pharmacies'
import { useStore } from '../store/useStore'
import { distanceKm } from './geo'
import { FRAUD_PRICE_GAP } from './pricing'

/**
 * Alertes anti-fraude déduites des missions reçues du service : l'administration voit celles de tous les téléphones,
 * sans dépendre de ce que chaque téléphone déclare.
 * shortcut: le service n'envoie que les missions en cours et des 7 derniers jours (plus celles déjà vues sur cet appareil) ; à calculer côté service si l'historique complet devient nécessaire.
 */
export function detectFraud(missions: Mission[]): Omit<FraudEvent, 'resolved'>[] {
  const events: Omit<FraudEvent, 'resolved'>[] = []
  const add = (kind: FraudEvent['kind'], m: Mission, severity: FraudEvent['severity'], description: string, at = m.createdAt) =>
    events.push({ id: `${kind}:${m.id}`, at, kind, severity, description, ref: m.id })

  const byPrescription = new Map<string, Mission>()
  for (const m of [...missions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (m.status !== 'annulee') {
      // Le numéro d'ordonnance vient de l'empreinte du fichier : la même photo donne le même numéro sur tous les téléphones.
      const first = byPrescription.get(m.prescriptionId)
      if (first) {
        const renewal = first.status === 'livree' && first.patientPhone === m.patientPhone
        add('doublon_ordonnance', m, renewal ? 'moyenne' : 'elevee',
          `Ordonnance ${m.prescriptionId} déjà utilisée pour la mission ${first.id}${renewal ? ' (même patient : renouvellement à vérifier)' : ''}.`)
      } else byPrescription.set(m.prescriptionId, m)
    }
    const gap = m.invoice && m.estimate.medications > 0 ? m.invoice.amount / m.estimate.medications - 1 : 0
    if (gap > FRAUD_PRICE_GAP)
      add('ecart_facture', m, gap > 0.6 ? 'elevee' : 'moyenne', `Facture ${m.invoice!.pharmacyName} supérieure de ${Math.round(gap * 100)} % à l'estimation (mission ${m.id}).`, m.invoice!.date)
    const pharmacy = PHARMACIES.find((p) => p.id === m.pharmacyId)
    if (pharmacy && distanceKm(pharmacy.position, m.deliveryPosition) > 30)
      add('localisation_incoherente', m, 'moyenne', `Pharmacie à plus de 30 km du lieu de livraison (mission ${m.id}).`)
  }
  return events.sort((a, b) => b.at.localeCompare(a.at))
}

export function useFraud(): FraudEvent[] {
  const missions = useStore((s) => s.missions)
  const resolved = useStore((s) => s.resolvedFraud)
  return useMemo(() => detectFraud(missions).map((f) => ({ ...f, resolved: resolved.includes(f.id) })), [missions, resolved])
}
