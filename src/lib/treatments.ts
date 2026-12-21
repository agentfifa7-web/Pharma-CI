import type { Treatment } from '../types'

export const pad = (n: number) => String(n).padStart(2, '0')
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
export const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1)
}
export const dayDiff = (from: string, to: string) => Math.round((parseYmd(to).getTime() - parseYmd(from).getTime()) / 86400000)

/** Le traitement est en cours ce jour-là (entre la date de début et la fin de la durée prescrite). */
export const isActiveOn = (t: Treatment, day: string) => {
  const elapsed = dayDiff(t.startDate, day)
  return elapsed >= 0 && elapsed < t.durationDays
}

const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Prises arrivées à l'heure (depuis moins de `windowMin` minutes) et pas encore cochées : à rappeler maintenant. */
export function dueSlots(treatments: Treatment[], now: Date, windowMin = 60) {
  const day = ymd(now)
  const minutes = now.getHours() * 60 + now.getMinutes()
  return treatments
    .filter((t) => isActiveOn(t, day))
    .flatMap((t) => t.times.map((time) => ({ t, time, slot: `${day}T${time}` })))
    .filter(({ t, time, slot }) => {
      const late = minutes - toMinutes(time)
      return late >= 0 && late < windowMin && !t.takenLog.includes(slot)
    })
}
