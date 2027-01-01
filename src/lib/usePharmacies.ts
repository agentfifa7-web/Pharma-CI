import { useEffect, useMemo, useState } from 'react'
import type { Pharmacy } from '../types'
import { PHARMACIES } from '../data/pharmacies'
import { useStore } from '../store/useStore'
import { distanceKm, gpsPosition } from './geo'
import { isOnGarde, openInfo, type OpenInfo } from './hours'

export type PharmacyView = Pharmacy & { km: number; open: OpenInfo; onGarde: boolean }

/** Annuaire enrichi (distance depuis l'utilisateur, statut d'ouverture), trié par distance. */
export function usePharmacies() {
  const list: Pharmacy[] = PHARMACIES // chargé au démarrage (main.tsx → loadPharmacies)
  const position = useStore((s) => s.user.position)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 60000) // rafraîchit les statuts d'ouverture
    return () => clearInterval(t)
  }, [])
  return useMemo(() => {
    void tick
    const d = new Date()
    return list
      .map((p) => {
        const open = openInfo(p, d)
        return { ...p, km: distanceKm(position, p.position), open, onGarde: isOnGarde(p, d) }
      })
      .sort((a, b) => a.km - b.km)
  }, [list, position, tick])
}

/** Demande la position GPS du téléphone ; en cas d'échec, la position enregistrée reste et `error` dit pourquoi. */
export function useLocate() {
  const setPosition = useStore((s) => s.setPosition)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const locate = async () => {
    if (!navigator.geolocation) return setError("Ce navigateur ne permet pas la localisation.")
    setLoading(true)
    setError('')
    try {
      setPosition(await gpsPosition(navigator.geolocation), true)
    } catch (e) {
      setError((e as GeolocationPositionError).code === 1
        ? 'Localisation refusée. Autorisez-la pour ce site dans les réglages du téléphone ou du navigateur, puis réessayez.'
        : 'Position introuvable. Vérifiez que le GPS est activé, puis réessayez. En attendant, choisissez votre commune.')
    }
    setLoading(false)
  }
  return { locate, loading, error }
}

/**
 * Suit les déplacements : position relue à l'ouverture, au retour dans l'application et toutes les 2 minutes,
 * sans rien demander (seulement si la localisation est déjà autorisée).
 */
export function useFreshPosition(paused: boolean) {
  useEffect(() => {
    if (paused || !navigator.geolocation) return
    let stopped = false
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        if ((await navigator.permissions.query({ name: 'geolocation' })).state !== 'granted') return
        const next = await gpsPosition(navigator.geolocation)
        if (stopped) return
        const { user, setPosition } = useStore.getState()
        // Moins de 100 m : même position, pour ne pas réordonner les listes ni recadrer la carte pour rien.
        setPosition(distanceKm(user.position, next) < 0.1 ? user.position : next, true)
      } catch { /* la position enregistrée reste, avec sa date affichée */ }
    }
    void refresh()
    const timer = setInterval(refresh, 120000)
    document.addEventListener('visibilitychange', refresh)
    return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [paused])
}
