import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, Download, MessageCircle, Phone, RefreshCw, Users } from 'lucide-react'
import { MISSION_LABEL, useStore } from '../../store/useStore'
import { MISSION_TONE } from '../../data/statusUi'
import { listUsers, type AccountUser } from '../../lib/auth'
import { normalizeCiPhone } from '../../lib/phone'
import { dateFr, dateTimeFr, fcfa, relativeFr } from '../../lib/format'
import { Badge, Button, Chips, EmptyState, Input, Notice, PageHeader, Stat, cx } from '../../components/ui'
import ServiceAccess from '../../components/ServiceAccess'
import { paidAmount } from '../../lib/pricing'
import type { Mission } from '../../types'
import { DataTable, Td } from './adminKit'

type Patient = {
  key: string
  name: string
  phone?: string
  account?: AccountUser
  missions: Mission[]
  delivered: number
  active: number
  spent: number
  last?: string
}
type Filter = 'tous' | 'clients' | 'actifs' | 'sans-commande' | 'sans-compte'

const digits = (p?: string) => (p ? (normalizeCiPhone(p) ?? p).replace(/\D/g, '') : '')
const isActive = (m: Mission) => m.status !== 'livree' && m.status !== 'annulee'

/** Montant payé par le patient pour une mission (paiement Wave confirmé, sinon commande livrée). */
const paidOf = (m: Mission) =>
  m.payment?.confirmedAt ? paidAmount(m) : m.status === 'livree' ? (m.invoice?.amount ?? m.estimate.medications) + m.estimate.service + m.estimate.delivery : 0

/** Patients : comptes patients + toutes les personnes qui ont passé commande, avec leurs commandes et dépenses. */
export default function AdminPatients() {
  const adminCode = useStore((s) => s.adminCode)
  const missions = useStore((s) => s.missions)
  const [accounts, setAccounts] = useState<AccountUser[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('tous')
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!adminCode) return
    setLoading(true)
    const r = await listUsers(adminCode)
    setLoading(false)
    if (!r.ok) return setError(r.error)
    setError('')
    setAccounts(r.users.filter((u) => u.role === 'patient'))
  }, [adminCode])
  useEffect(() => void load(), [load])

  const patients = useMemo(() => {
    const byKey = new Map<string, Patient>()
    const byId = new Map<string, string>()
    const byPhone = new Map<string, string>()
    for (const u of accounts) {
      const key = `u:${u.id}`
      byKey.set(key, { key, name: u.name, phone: u.phone, account: u, missions: [], delivered: 0, active: 0, spent: 0 })
      byId.set(u.id, key)
      if (digits(u.phone)) byPhone.set(digits(u.phone), key)
    }
    for (const m of missions) {
      const tel = digits(m.patientPhone)
      let key = (m.ownerId && byId.get(m.ownerId)) || (tel && byPhone.get(tel)) || undefined
      if (!key) {
        key = tel ? `t:${tel}` : `n:${m.patientName.trim().toLowerCase()}`
        byKey.set(key, { key, name: m.patientName, phone: m.patientPhone, missions: [], delivered: 0, active: 0, spent: 0 })
        if (tel) byPhone.set(tel, key)
      }
      const p = byKey.get(key)!
      p.missions.push(m)
      if (m.status === 'livree') p.delivered++
      if (isActive(m)) p.active++
      p.spent += paidOf(m)
      if (!p.last || m.createdAt > p.last) p.last = m.createdAt
    }
    return [...byKey.values()].sort((a, b) => (b.last ?? b.account?.createdAt ?? '').localeCompare(a.last ?? a.account?.createdAt ?? ''))
  }, [accounts, missions])

  const shown = useMemo(() => {
    const t = q.replace(/\s/g, '').toLowerCase()
    return patients.filter((p) => {
      if (filter === 'clients' && p.missions.length === 0) return false
      if (filter === 'actifs' && p.active === 0) return false
      if (filter === 'sans-commande' && p.missions.length > 0) return false
      if (filter === 'sans-compte' && p.account) return false
      if (!t) return true
      return digits(p.phone).includes(t.replace(/\D/g, '') || '§') || p.name.toLowerCase().replace(/\s/g, '').includes(t) || (p.account?.profile.commune ?? '').toLowerCase().includes(t)
    })
  }, [patients, q, filter])

  const stats = useMemo(() => {
    const month = new Date(Date.now() - 30 * 86400_000).toISOString()
    const buyers = patients.filter((p) => p.missions.length > 0)
    return {
      accounts: accounts.length,
      buyers: buyers.length,
      loyal: buyers.filter((p) => p.missions.length >= 2).length,
      newMonth: accounts.filter((u) => u.createdAt >= month).length,
      spent: patients.reduce((s, p) => s + p.spent, 0),
    }
  }, [patients, accounts])

  const exportCsv = () => {
    const rows = [['Nom', 'Téléphone', 'Commune', 'Compte', 'Inscrit le', 'Commandes', 'Livrées', 'En cours', 'Total payé (FCFA)', 'Dernière commande']]
    for (const p of shown)
      rows.push([
        p.name, p.phone ?? '', p.account?.profile.commune ?? '', p.account ? (p.account.active ? 'actif' : 'désactivé') : 'sans compte',
        p.account ? dateFr(p.account.createdAt) : '', String(p.missions.length), String(p.delivered), String(p.active), String(p.spent), p.last ? dateFr(p.last) : '',
      ])
    const csv = '\ufeff' + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `patients-pharma-ci-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const wa = (phone: string) => `https://wa.me/225${digits(phone).slice(-10)}`

  return (
    <div>
      <PageHeader
        title="Patients"
        subtitle="Les clients de PHARMA CI : comptes, commandes et dépenses"
        icon={<Users />}
        action={
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={cx(loading && 'animate-spin')} /> Actualiser</Button>
            <Button variant="ghost" size="sm" onClick={exportCsv} disabled={!shown.length}><Download size={14} /> Excel (CSV)</Button>
          </div>
        }
      />
      <ServiceAccess />
      {error && <Notice tone="red" className="mb-4">{error}</Notice>}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Comptes patients" value={stats.accounts} icon={<Users size={20} />} />
        <Stat label="Nouveaux (30 jours)" value={stats.newMonth} tone="accent" />
        <Stat label="Ont commandé" value={stats.buyers} hint="avec ou sans compte" tone="slate" />
        <Stat label="Clients fidèles" value={stats.loyal} hint="2 commandes ou plus" tone="slate" />
        <Stat label="Total payé" value={<span className="text-xl">{fcfa(stats.spent)}</span>} hint="paiements confirmés et livraisons" tone="slate" />
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <Input placeholder="Chercher un nom, un numéro, une commune…" value={q} onChange={(e) => setQ(e.target.value)} className="lg:w-80" />
        <Chips<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'tous', label: `Tous (${patients.length})` },
            { value: 'clients', label: 'Ont commandé' },
            { value: 'actifs', label: 'Commande en cours' },
            { value: 'sans-commande', label: 'Jamais commandé' },
            { value: 'sans-compte', label: 'Sans compte' },
          ]}
        />
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={<Users />} title={patients.length ? 'Aucun patient ne correspond' : 'Aucun patient pour le moment'} text={patients.length ? 'Changez la recherche ou le filtre.' : "Les patients apparaissent ici dès qu'ils créent un compte ou passent une commande."} />
      ) : (
        <DataTable head={['Patient', 'Téléphone', 'Commune', 'Commandes', 'Total payé', 'Dernière commande', '']}>
          {shown.map((p) => (
            <Fragment key={p.key}>
              <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(open === p.key ? null : p.key)}>
                <Td>
                  <p className="font-semibold">{p.name}</p>
                  {p.account ? (
                    <p className="text-xs text-slate-400">Inscrit {relativeFr(p.account.createdAt)} {!p.account.active && <Badge tone="red">désactivé</Badge>}</p>
                  ) : (
                    <p className="text-xs text-slate-400">Sans compte</p>
                  )}
                </Td>
                <Td className="tabular-nums">{p.phone ?? <span className="text-slate-400">—</span>}</Td>
                <Td>{p.account?.profile.commune ?? <span className="text-slate-400">—</span>}</Td>
                <Td>
                  <span className="font-semibold">{p.missions.length}</span>
                  {p.active > 0 && <Badge tone="orange" className="ml-2">{p.active} en cours</Badge>}
                </Td>
                <Td className="tabular-nums">{fcfa(p.spent)}</Td>
                <Td className="text-slate-500">{p.last ? relativeFr(p.last) : '—'}</Td>
                <Td><ChevronDown size={16} className={cx('transition', open === p.key && 'rotate-180')} /></Td>
              </tr>
              {open === p.key && (
                <tr>
                  <td colSpan={7} className="bg-slate-50 px-4 py-3">
                    <div className="mb-3 flex flex-wrap gap-2 text-sm">
                      {p.phone && (
                        <>
                          <a href={`tel:${p.phone.replace(/\s/g, '')}`} className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 font-semibold shadow-sm"><Phone size={14} /> Appeler</a>
                          <a href={wa(p.phone)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 font-semibold text-green-700 shadow-sm"><MessageCircle size={14} /> WhatsApp</a>
                        </>
                      )}
                      {p.account && <Link to="/admin/comptes" className="inline-flex items-center rounded-xl bg-white px-3 py-1.5 font-semibold shadow-sm">Gérer le compte →</Link>}
                      {p.account?.profile.address && <span className="self-center text-slate-500">📍 {p.account.profile.address}</span>}
                    </div>
                    {p.missions.length === 0 ? (
                      <p className="text-sm text-slate-500">Ce patient n'a encore passé aucune commande.</p>
                    ) : (
                      <ul className="divide-y divide-slate-200 rounded-xl bg-white text-sm shadow-sm">
                        {[...p.missions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((m) => (
                          <li key={m.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                            <span className="font-mono text-xs font-semibold">{m.id}</span>
                            <Badge tone={MISSION_TONE[m.status]}>{MISSION_LABEL[m.status]}</Badge>
                            <span className="tabular-nums">{fcfa(m.estimate.total)}</span>
                            <span className="text-slate-500">{dateTimeFr(m.createdAt)}</span>
                            <span className="truncate text-slate-500">{m.deliveryAddress}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </DataTable>
      )}
      <p className="mt-3 text-xs text-slate-400">Données personnelles : visibles seulement par l'administration connectée. Le fichier Excel contient des numéros de téléphone, gardez-le pour vous.</p>
    </div>
  )
}
