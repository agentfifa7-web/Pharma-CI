import type { PaymentSettings } from '../types'

/**
 * QR code marchand Wave de PHARMA CI (affiche « Payez avec Wave », Orabank), fourni par Assa le 29/12/2026.
 * Utilisé par défaut tant que rien n'est enregistré dans Admin → Paiements ; ce qui y est enregistré passe avant.
 */
export const DEFAULT_WAVE: PaymentSettings = {
  waveQr: `${import.meta.env.BASE_URL}wave-qr.png`,
  waveLink: 'https://pay.wave.com/m/M_r05f9Eq_uPUB/c/ci/?src=p',
}

/** Complète les réglages enregistrés avec le QR code et le lien par défaut quand ils manquent. */
export function withDefaultWave(s: PaymentSettings | undefined): PaymentSettings {
  const saved = s ?? {}
  return { ...saved, waveQr: saved.waveQr || DEFAULT_WAVE.waveQr, waveLink: saved.waveLink || DEFAULT_WAVE.waveLink }
}
