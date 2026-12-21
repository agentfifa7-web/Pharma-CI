// Notifications du téléphone (gratuites, sans serveur ni SMS) : rappels de traitement et alertes de commande.
// Sur Android, seules les notifications passées par le service worker s'affichent : on l'utilise en priorité.

export type NotifPerm = NotificationPermission | 'unsupported'

export const notifPermission = (): NotifPerm => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)

export async function askNotifPermission(): Promise<NotifPerm> {
  if (typeof Notification === 'undefined') return 'unsupported'
  try {
    return await Notification.requestPermission()
  } catch {
    return notifPermission()
  }
}

/** Adresse complète d'une page de l'application (tient compte du sous-dossier de publication). */
export const appUrl = (link = '/') => new URL(import.meta.env.BASE_URL + link.replace(/^\//, ''), location.origin).href

/** Affiche une notification sur le téléphone. Renvoie false si elle n'a pas pu s'afficher (non autorisée, navigateur). */
export async function showSystemNotification(title: string, body: string, opts: { link?: string; tag?: string } = {}) {
  if (notifPermission() !== 'granted') return false
  const url = appUrl(opts.link)
  const icon = `${import.meta.env.BASE_URL}icons/icon-192.png`
  const options: NotificationOptions = { body, icon, badge: icon, tag: opts.tag, data: { url } }
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined
    if (reg) {
      await reg.showNotification(title, options)
      return true
    }
  } catch { /* on essaie la notification simple */ }
  try {
    const n = new Notification(title, options)
    n.onclick = () => {
      window.focus()
      if (location.href !== url) location.assign(url)
      n.close()
    }
    return true
  } catch {
    return false
  }
}
