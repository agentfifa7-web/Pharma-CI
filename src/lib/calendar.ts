// Rappels de traitement dans l'agenda du téléphone : ils sonnent même quand PHARMA CI est fermée.
// Heures « flottantes » (sans fuseau) : l'agenda les place à l'heure locale du téléphone.
import type { Treatment } from '../types'

const compactDate = (ymd: string) => ymd.replaceAll('-', '')
const compactTime = (hm: string) => `${hm.replace(':', '')}00`
const addMinutes = (hm: string, min: number) => {
  const [h, m] = hm.split(':').map(Number)
  const t = (h ?? 0) * 60 + (m ?? 0) + min
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

const title = (t: Treatment) => `💊 ${t.medication} — ${t.dose}`
const details = (t: Treatment) =>
  `Rappel PHARMA CI : prendre ${t.dose} de ${t.medication}, comme indiqué sur l'ordonnance. En cas de doute, demandez à votre pharmacien. https://www.pharma-ci.org/traitements`

/** Lien « Ajouter à Google Agenda » pour une heure de prise, répété chaque jour pendant la durée du traitement. */
export function googleCalendarUrl(t: Treatment, time: string) {
  // Un rappel qui passe minuit (23:55) finit le lendemain : on garde 5 minutes pour rester le même jour.
  const end = time >= '23:45' ? '23:59' : addMinutes(time, 15)
  const start = `${compactDate(t.startDate)}T${compactTime(time)}`
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title(t),
    dates: `${start}/${compactDate(t.startDate)}T${compactTime(end)}`,
    details: details(t),
    recur: `RRULE:FREQ=DAILY;COUNT=${Math.max(1, t.durationDays)}`,
  })
  return `https://calendar.google.com/calendar/render?${params}`
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1')
/** Lignes de plus de 75 octets repliées (norme iCalendar). */
const fold = (line: string) => {
  const out: string[] = []
  let cur = ''
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > 74) {
      out.push(cur)
      cur = ' '
    }
    cur += ch
  }
  out.push(cur)
  return out.join('\r\n')
}

/** Fichier agenda (.ics) : un événement quotidien par heure de prise, avec une alarme à l'heure exacte. */
export function treatmentIcs(t: Treatment, stamp = new Date()) {
  const dtstamp = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PHARMA CI//Rappels de traitement//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']
  for (const time of t.times) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${t.id}-${time.replace(':', '')}@pharma-ci.org`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${compactDate(t.startDate)}T${compactTime(time)}`,
      'DURATION:PT15M',
      `RRULE:FREQ=DAILY;COUNT=${Math.max(1, t.durationDays)}`,
      `SUMMARY:${esc(title(t))}`,
      `DESCRIPTION:${esc(details(t))}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc(title(t))}`,
      'TRIGGER:PT0M',
      'END:VALARM',
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** Télécharge le fichier agenda : l'iPhone et la plupart des agendas Android l'ouvrent directement. */
export function downloadTreatmentIcs(t: Treatment) {
  const blob = new Blob([treatmentIcs(t)], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `rappel-${t.medication.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'traitement'}.ics`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
