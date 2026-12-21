import { useEffect } from 'react'
import { useStore } from '../store/useStore'
import { appUrl, notifPermission, showSystemNotification } from '../lib/systemNotify'
import { dueSlots } from '../lib/treatments'

const REMINDED_KEY = 'pharma-ci-rappels-envoyes'
const CHECK_EVERY_MS = 30_000

const readReminded = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(REMINDED_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}
const saveReminded = (list: string[]) => {
  try {
    localStorage.setItem(REMINDED_KEY, JSON.stringify(list.slice(-200)))
  } catch { /* stockage indisponible */ }
}

/**
 * Rappels et alertes, sur toutes les pages tant que l'application est ouverte (même en arrière-plan) :
 * - heure de prise d'un médicament (page « Mes médicaments ») ;
 * - nouvelles notifications de l'application (commande prête, agent en route, médicament trouvé…)
 *   recopiées sur le téléphone quand la personne ne regarde pas déjà la page concernée.
 */
export default function Reminders() {
  // Rappels de traitement
  useEffect(() => {
    const check = () => {
      const { treatments, profiles, notify } = useStore.getState()
      if (!treatments.length) return
      const reminded = readReminded()
      const due = dueSlots(treatments, new Date()).filter(({ t, slot }) => !reminded.includes(`${t.id}|${slot}`))
      if (!due.length) return
      for (const { t, time, slot } of due) {
        const who = profiles.length > 1 ? profiles.find((p) => p.id === t.profileId)?.name : undefined
        const title = `💊 C'est l'heure : ${t.medication}`
        const body = `${t.dose} à ${time}${who ? ` · ${who}` : ''}. Touchez pour cocher la prise.`
        void showSystemNotification(title, body, { link: '/traitements', tag: `${t.id}|${slot}` })
        notify({ title, body, link: '/traitements', tone: 'info', pushed: true })
        reminded.push(`${t.id}|${slot}`)
      }
      saveReminded(reminded)
    }
    check()
    const timer = setInterval(check, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])

  // Alertes de l'application recopiées sur le téléphone
  useEffect(
    () =>
      useStore.subscribe((state, prev) => {
        if (state.notifications === prev.notifications || notifPermission() !== 'granted') return
        const known = new Set(prev.notifications.map((n) => n.id))
        for (const n of state.notifications) {
          if (known.has(n.id) || n.pushed) continue
          // La personne regarde déjà la page concernée : l'alerte s'y affiche, pas besoin de notification.
          const onPage = document.visibilityState === 'visible' && !!n.link && location.href.split('?')[0] === appUrl(n.link)
          if (!onPage) void showSystemNotification(n.title, n.body, { link: n.link, tag: n.id })
        }
      }),
    [],
  )

  return null
}
