import { useCallback, useEffect, useMemo, useState } from 'react'
import { KeyRound, RefreshCw, ShieldOff, ShieldCheck, Users } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { listUsers, updateUser, ROLE_LABEL, type AccountRole, type AccountUser } from '../../lib/auth'
import { normalizeCiPhone } from '../../lib/phone'
import { dateTimeFr } from '../../lib/format'
import { Badge, Button, Chips, EmptyState, Input, Notice, PageHeader, Stat } from '../../components/ui'
import { DataTable, Td } from './adminKit'

const ROLE_TONE = { patient: 'green', agent: 'orange', admin: 'red' } as const

/** Comptes de connexion : patients, agents et administration (mot de passe provisoire, désactivation). */
export default function AdminAccounts() {
  const adminCode = useStore((s) => s.adminCode)
  const myId = useStore((s) => s.account?.user.id)
  const [users, setUsers] = useState<AccountUser[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [q, setQ] = useState('')
  const [role, setRole] = useState<'all' | AccountRole>('all')
  const [temp, setTemp] = useState<{ name: string; phone: string; password: string }>()

  const load = useCallback(async () => {
    if (!adminCode) return
    setLoading(true)
    const r = await listUsers(adminCode)
    setLoading(false)
    if (!r.ok) return setError(r.error)
    setError('')
    setUsers(r.users)
  }, [adminCode])
  useEffect(() => void load(), [load])

  const shown = useMemo(() => {
    const t = q.replace(/\s/g, '').toLowerCase()
    return users.filter((u) => (role === 'all' || u.role === role) && (!t || u.phone.includes(t) || u.name.toLowerCase().replace(/\s/g, '').includes(t)))
  }, [users, q, role])

  const reset = async (u: AccountUser) => {
    if (!window.confirm(`Donner un mot de passe provisoire à ${u.name} ? Son ancien mot de passe ne marchera plus et ses appareils seront déconnectés.`)) return
    const r = await updateUser(adminCode, u.id, { resetPassword: true })
    if (!r.ok) return setError(r.error)
    if (r.temporaryPassword) setTemp({ name: u.name, phone: u.phone, password: r.temporaryPassword })
  }
  const toggle = async (u: AccountUser) => {
    if (u.active && !window.confirm(`Désactiver le compte de ${u.name} ? Il ne pourra plus se connecter.`)) return
    const r = await updateUser(adminCode, u.id, { active: !u.active })
    if (!r.ok) return setError(r.error)
    setUsers((list) => list.map((x) => (x.id === u.id ? r.user : x)))
  }

  const count = (r: AccountRole) => users.filter((u) => u.role === r).length

  return (
    <div>
      <PageHeader
        title="Comptes de connexion"
        subtitle="Patients, agents et administration connectés avec leur numéro de téléphone"
        icon={<Users />}
        action={<Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={14} /> Actualiser</Button>}
      />
      <Notice tone="blue" className="mb-4">
        Mot de passe oublié : cliquez « Mot de passe provisoire » sur la ligne de la personne, puis donnez-lui ce mot de passe par
        téléphone ou WhatsApp. Elle pourra le changer dans son profil. Les agents créent leur compte avec le code d'activation
        donné dans <b>Agents → Codes d'activation</b>.
      </Notice>
      {error && <p className="mb-3 text-sm font-semibold text-red-600">{error}</p>}
      {temp && (
        <div className="mb-4 rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <p className="text-sm text-emerald-900">Mot de passe provisoire de <b>{temp.name}</b> ({normalizeCiPhone(temp.phone) ?? temp.phone}) — notez-le, il ne sera plus affiché :</p>
          <p className="mt-1 font-mono text-2xl font-extrabold tracking-widest text-emerald-900 select-all">{temp.password}</p>
          <button onClick={() => setTemp(undefined)} className="mt-2 text-xs font-semibold text-emerald-800 underline">J'ai noté le mot de passe</button>
        </div>
      )}

      <div className="mb-4 grid grid-cols-3 gap-3">
        <Stat label="Patients" value={count('patient')} icon={<Users size={20} />} />
        <Stat label="Agents" value={count('agent')} tone="accent" />
        <Stat label="Administration" value={count('admin')} tone="slate" />
      </div>

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input className="flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un nom ou un numéro" aria-label="Rechercher" />
        <Chips value={role} onChange={setRole} options={[{ value: 'all', label: 'Tous' }, { value: 'patient', label: 'Patients' }, { value: 'agent', label: 'Agents' }, { value: 'admin', label: 'Admin' }]} />
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={<Users />} title={loading ? 'Chargement…' : 'Aucun compte'} text={users.length ? 'Aucun compte ne correspond à la recherche.' : 'Les comptes apparaîtront ici dès les premières inscriptions.'} />
      ) : (
        <DataTable head={['Nom', 'Téléphone', 'Type', 'Créé le', 'État', '']}>
          {shown.map((u) => (
            <tr key={u.id}>
              <Td className="font-semibold">{u.name}</Td>
              <Td>{normalizeCiPhone(u.phone) ?? u.phone}</Td>
              <Td><Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge></Td>
              <Td className="text-xs text-slate-500">{dateTimeFr(u.createdAt)}</Td>
              <Td>{u.active ? <Badge tone="green">Actif</Badge> : <Badge tone="slate">Désactivé</Badge>}</Td>
              <Td>
                <div className="flex justify-end gap-1">
                  <button onClick={() => void reset(u)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"><KeyRound size={14} /> Mot de passe provisoire</button>
                  {u.id !== myId && (
                    <button onClick={() => void toggle(u)} className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold ${u.active ? 'text-red-700 hover:bg-red-50' : 'text-emerald-700 hover:bg-emerald-50'}`}>
                      {u.active ? <><ShieldOff size={14} /> Désactiver</> : <><ShieldCheck size={14} /> Réactiver</>}
                    </button>
                  )}
                </div>
              </Td>
            </tr>
          ))}
        </DataTable>
      )}
    </div>
  )
}
