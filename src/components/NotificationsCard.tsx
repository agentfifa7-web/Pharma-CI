import { useState } from 'react'
import { Bell, BellRing } from 'lucide-react'
import { Button, Card, cx } from './ui'
import { askNotifPermission, notifPermission, showSystemNotification, type NotifPerm } from '../lib/systemNotify'

/** Activer les notifications du téléphone (rappels de traitement, alertes de commande). Gratuit, sans SMS. */
export default function NotificationsCard({ text, className, hideWhenGranted }: { text: string; className?: string; hideWhenGranted?: boolean }) {
  const [perm, setPerm] = useState<NotifPerm>(notifPermission)
  const [justEnabled, setJustEnabled] = useState(false)
  const enable = async () => {
    const p = await askNotifPermission()
    setPerm(p)
    setJustEnabled(p === 'granted')
    if (p === 'granted') void showSystemNotification('Notifications activées ✅', 'PHARMA CI vous préviendra ici.', { tag: 'pharma-ci-test' })
  }
  if (hideWhenGranted && perm === 'granted' && !justEnabled) return null
  return (
    <Card className={cx('flex flex-col gap-3 sm:flex-row sm:items-center', className)}>
      <div className={cx('grid h-11 w-11 shrink-0 place-items-center rounded-xl', perm === 'granted' ? 'bg-brand-50 text-brand-600' : 'bg-accent-50 text-accent-600')}>
        {perm === 'granted' ? <BellRing size={20} /> : <Bell size={20} />}
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-bold">{perm === 'granted' ? 'Notifications activées' : 'Recevoir les alertes sur ce téléphone'}</p>
        <p className="text-slate-500">
          {perm === 'unsupported'
            ? 'Ce navigateur ne prend pas en charge les notifications. Installez l\'application PHARMA CI ou utilisez Chrome.'
            : perm === 'denied'
              ? 'Notifications bloquées : autorisez-les dans les réglages du téléphone (Paramètres → Applications → PHARMA CI ou Chrome → Notifications).'
              : text}
        </p>
      </div>
      {perm === 'default' && <Button variant="accent" onClick={enable}><Bell size={16} /> Activer</Button>}
    </Card>
  )
}
