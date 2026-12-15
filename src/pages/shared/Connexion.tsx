import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Bike, LogIn, Shield, Truck, User } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { PageHeader, Notice } from '../../components/ui'
import AccountForm from '../../components/AccountForm'
import AccountCard from '../../components/AccountCard'
import type { Account } from '../../lib/auth'

/** Connexion / création de compte : patients (et accès aux espaces Agent et Admin). */
export default function Connexion() {
  const account = useStore((s) => s.account)
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = params.get('suite')

  const done = (a: Account) => {
    if (a.user.role === 'agent') navigate('/agent')
    else if (a.user.role === 'admin') navigate('/admin')
    else navigate(next && next.startsWith('/') ? next : '/profil')
  }

  return (
    <div className="mx-auto max-w-md">
      <PageHeader title="Mon compte PHARMA CI" subtitle="Connexion avec votre numéro de téléphone" icon={<LogIn size={22} />} />
      {account ? (
        <>
          <AccountCard className="mb-4" />
          <div className="grid gap-2 text-sm font-semibold">
            {account.user.role === 'patient' && <Link to="/missions" className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2.5"><Truck size={16} /> Mes commandes</Link>}
            {account.user.role === 'patient' && <Link to="/profil" className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2.5"><User size={16} /> Mon profil</Link>}
            {account.user.role === 'agent' && <Link to="/agent" className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2.5"><Bike size={16} /> Mon espace agent</Link>}
            {account.user.role === 'admin' && <Link to="/admin" className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2.5"><Shield size={16} /> Espace administration</Link>}
          </div>
        </>
      ) : (
        <>
          <Notice tone="blue" className="mb-4">
            Avec un compte, vos commandes vous suivent sur tous vos téléphones, et vos informations (nom, numéro) sont remplies automatiquement.
          </Notice>
          <AccountForm modes={['login', 'register']} onDone={done} />
          <p className="mt-4 text-center text-sm text-slate-600">
            Vous êtes <Link to="/agent" className="font-semibold text-brand-600 hover:underline">agent PHARMA CI</Link> ou{' '}
            <Link to="/admin" className="font-semibold text-brand-600 hover:underline">administration</Link> ? Connectez-vous depuis votre espace.
          </p>
        </>
      )}
    </div>
  )
}
