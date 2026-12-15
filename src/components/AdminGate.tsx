import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { useStore } from '../store/useStore'
import { checkAdminCode } from '../lib/sync'
import AccountForm from './AccountForm'

/**
 * L'espace Admin n'est ouvert qu'aux comptes administrateur : connexion avec le numéro de téléphone et le mot de
 * passe de l'administratrice (compte créé une fois avec le code administrateur, secret ADMIN_CODE chez Cloudflare).
 */
export default function AdminGate({ children }: { children: ReactNode }) {
  const adminCode = useStore((s) => s.adminCode)
  const setAdminCode = useStore((s) => s.setAdminCode)
  const signOut = useStore((s) => s.signOut)

  // Session expirée, compte désactivé ou code changé chez Cloudflare : ce téléphone perd l'accès.
  useEffect(() => {
    if (!adminCode) return
    void checkAdminCode(adminCode).then((r) => {
      if (r.ok || r.status !== 401) return
      if (useStore.getState().account?.token === adminCode) void signOut()
      else setAdminCode('')
    })
  }, [adminCode, setAdminCode, signOut])

  return adminCode ? <>{children}</> : <AdminLogin />
}

function AdminLogin() {
  return (
    <div className="mx-auto max-w-md py-10">
      <p className="mb-3 flex items-center gap-2 text-lg font-bold"><Lock size={20} className="text-brand-600" /> Espace administrateur</p>
      <AccountForm
        modes={['login', 'activate-admin']}
        requireRole="admin"
        intro="Réservé à l'administration de PHARMA CI. Connectez-vous avec votre numéro et votre mot de passe. Première fois : onglet « Créer le compte admin » avec le code administrateur."
      />
      <Link to="/" className="mt-4 block text-sm font-semibold text-brand-600 hover:underline">← Retour à l'accueil</Link>
    </div>
  )
}
