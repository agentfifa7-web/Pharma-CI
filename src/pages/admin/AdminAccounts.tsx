import { useCallback, useEffect, useMemo, useState } from 'react'
import { KeyRound, LogOut, RefreshCw, ShieldOff, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { createAccount, deleteUser, listUsers, logoutEveryone, purgeAccounts, updateUser, ROLE_LABEL, type AccountRole, type AccountUser } from '../../lib/auth'
import { CI_PHONE_HINT, normalizeCiPhone } from '../../lib/phone'
import { dateTimeFr } from '../../lib/format'
import { Badge, Button, Card, Chips, EmptyState, Input, Notice, PageHeader, Select, Stat } from '../../components/ui'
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
  const [temp, setTemp] = useState<{ name: string; phone: string; password: string; created?: boolean }>()
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [newRole, setNewRole] = useState<'agent' | 'admin'>('agent')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState('')
  const [withTests, setWithTests] = useState(true)
  const [confirmWord, setConfirmWord] = useState('')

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

  const create = async () => {
    if (!normalizeCiPhone(newPhone)) return setError(CI_PHONE_HINT)
    if (newRole === 'admin' && !window.confirm(`Donner l'accès ADMINISTRATION à ${newName.trim()} ? Cette personne verra tout (paiements, patients, agents).`)) return
    setBusy(true)
    const r = await createAccount(adminCode, newRole, newName.trim(), newPhone)
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setError('')
    setTemp({ name: r.user.name, phone: r.user.phone, password: r.temporaryPassword, created: true })
    setNewName('')
    setNewPhone('')
    void load()
  }
  const disconnectAll = async () => {
    if (!window.confirm('Déconnecter TOUS les comptes (patients, agents, administration) sur tous les téléphones ? Chacun devra se reconnecter avec son numéro et son mot de passe. Vous restez connectée sur cet appareil.')) return
    setBusy(true)
    const r = await logoutEveryone(adminCode)
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setError('')
    setInfo(`C'est fait : ${r.closed} connexion(s) fermée(s). Tout le monde devra se reconnecter.`)
  }

  const remove = async (u: AccountUser) => {
    if (!window.confirm(`Supprimer définitivement le compte de ${u.name} (${normalizeCiPhone(u.phone) ?? u.phone}) ? Cette action ne peut pas être annulée.`)) return
    const r = await deleteUser(adminCode, u.id)
    if (!r.ok) return setError(r.error)
    setUsers((list) => list.filter((x) => x.id !== u.id))
  }
  const purge = async () => {
    setBusy(true)
    const r = await purgeAccounts(adminCode, withTests)
    setBusy(false)
    setConfirmWord('')
    if (!r.ok) return setError(r.error)
    setError('')
    const s = useStore.getState()
    // Les copies gardées sur ce téléphone disparaissent aussi.
    if (withTests) useStore.setState({ missions: s.missions.filter((m) => !m.remote) })
    useStore.setState({ agents: [] })
    setInfo(`Effacé : ${r.comptes} compte(s), ${r.agents} agent(s)${withTests ? `, ${r.missions} commande(s), ${r.tickets} signalement(s)` : ''}. Les comptes administration sont gardés.`)
    void load()
  }

  const count = (r: AccountRole) => users.filter((u) => u.role === r).length

  return (
    <div>
      <PageHeader
        title="Comptes de connexion"
        subtitle="Patients, agents et administration connectés avec leur numéro de téléphone"
        icon={<Users />}
        action={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={14} /> Actualiser</Button>
            <Button variant="danger" size="sm" onClick={() => void disconnectAll()} disabled={busy}><LogOut size={14} /> Déconnecter tout le monde</Button>
          </div>
        }
      />
      <Notice tone="blue" className="mb-4">
        Mot de passe oublié : cliquez « Mot de passe provisoire » sur la ligne de la personne, puis donnez-lui ce mot de passe par
        téléphone ou WhatsApp. Elle pourra le changer dans son profil. Les patients créent eux-mêmes leur compte ; les comptes
        des agents sont créés ici (ou dans Agents) par l'administration.
      </Notice>
      <Card className="mb-4">
        <p className="flex items-center gap-2 font-bold"><UserPlus size={18} className="text-brand-600" /> Créer un compte agent ou administration</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Input className="flex-1" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nom et prénom" aria-label="Nom et prénom" />
          <Input className="flex-1" type="tel" inputMode="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="Numéro (07 08 09 10 11)" aria-label="Numéro de téléphone" />
          <Select value={newRole} onChange={(e) => setNewRole(e.target.value as 'agent' | 'admin')} aria-label="Type de compte">
            <option value="agent">Agent</option>
            <option value="admin">Administration</option>
          </Select>
          <Button disabled={busy || newName.trim().length < 2 || !newPhone.trim()} onClick={() => void create()}>Créer le compte</Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">Un mot de passe provisoire s'affiche : donnez-le à la personne avec son numéro. Elle le changera dans « Mon compte ».</p>
      </Card>
      {error && <p className="mb-3 text-sm font-semibold text-red-600">{error}</p>}
      {info && <Notice tone="green" className="mb-3">{info}</Notice>}
      {temp && (
        <div className="mb-4 rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <p className="text-sm text-emerald-900">{temp.created ? 'Compte créé. ' : ''}Mot de passe provisoire de <b>{temp.name}</b> ({normalizeCiPhone(temp.phone) ?? temp.phone}) — notez-le, il ne sera plus affiché :</p>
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
                    <button onClick={() => void remove(u)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"><Trash2 size={14} /> Supprimer</button>
                  )}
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

      <Card className="mt-6 border-red-200">
        <p className="flex items-center gap-2 font-bold text-red-700"><Trash2 size={18} /> Tout effacer sauf l'administration</p>
        <p className="mt-1 text-sm text-slate-600">
          Supprime définitivement tous les comptes patients et agents (et les fiches des agents). Les comptes administration
          restent. Cette action ne peut pas être annulée.
        </p>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={withTests} onChange={(e) => setWithTests(e.target.checked)} />
          <span>Effacer aussi <b>toutes les commandes</b> et <b>tous les signalements au support</b> (données d'essai)</span>
        </label>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input className="flex-1" value={confirmWord} onChange={(e) => setConfirmWord(e.target.value)} placeholder="Tapez EFFACER pour confirmer" aria-label="Confirmation" />
          <Button variant="danger" disabled={busy || confirmWord.trim().toUpperCase() !== 'EFFACER'} onClick={() => void purge()}><Trash2 size={14} /> Tout effacer</Button>
        </div>
      </Card>
    </div>
  )
}
