import type { Mission } from '../types'
import { SERVICE_URL } from '../data/extraction'

/**
 * Comptes de connexion PHARMA CI (service Cloudflare, voir handleAuth dans services/ordonnance-ia/worker.js) :
 * patients, agents et administration se connectent avec leur numéro de téléphone et leur mot de passe.
 */

export type AccountRole = 'patient' | 'agent' | 'admin'
export type AccountUser = {
  id: string
  name: string
  phone: string
  role: AccountRole
  agentId?: string
  active: boolean
  profile: { address?: string; commune?: string }
  createdAt: string
}
export type Account = { token: string; user: AccountUser }
type Result<T> = ({ ok: true } & T) | { ok: false; status: number; error: string }

export const ROLE_LABEL: Record<AccountRole, string> = { patient: 'Patient', agent: 'Agent', admin: 'Administration' }

async function call<T>(path: string, init: RequestInit & { token?: string; adminCode?: string } = {}): Promise<Result<T>> {
  if (!SERVICE_URL) return { ok: false, status: 0, error: "Le service PHARMA CI n'est pas configuré sur ce site." }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (init.token) headers.Authorization = `Bearer ${init.token}`
  if (init.adminCode) headers['X-Admin-Code'] = init.adminCode
  try {
    const res = await fetch(`${SERVICE_URL}${path}`, { ...init, headers, signal: AbortSignal.timeout(20_000) })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (res.ok) return { ok: true, ...(body as T) }
    const error =
      typeof body.error === 'string'
        ? body.error
        : res.status === 404 || res.status === 405
          ? 'Mettez à jour le service Cloudflare (version 14) pour utiliser les comptes de connexion.'
          : `Erreur ${res.status}`
    return { ok: false, status: res.status, error }
  } catch {
    return { ok: false, status: 0, error: 'Pas de connexion internet. Réessayez.' }
  }
}

const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })

export const register = (name: string, phone: string, password: string) => call<Account>('/auth/register', post({ name, phone, password }))
export const login = (phone: string, password: string) => call<Account>('/auth/login', post({ phone, password }))
export const activate = (kind: 'agent' | 'admin', code: string, name: string, phone: string, password: string) =>
  call<Account>('/auth/activate', post({ kind, code, name, phone, password }))
export const fetchMe = (token: string) => call<{ user: AccountUser }>('/auth/me', { token })
export const saveMe = (token: string, name: string, profile: AccountUser['profile']) =>
  call<{ user: AccountUser }>('/auth/me', { token, method: 'PUT', body: JSON.stringify({ name, profile }) })
export const changePassword = (token: string, current: string, password: string) =>
  call<object>('/auth/password', { token, method: 'PUT', body: JSON.stringify({ current, password }) })
export const logoutRemote = (token: string) => call<object>('/auth/logout', { token, method: 'POST' })
export const myMissions = (token: string) => call<{ missions: Mission[] }>('/auth/missions', { token })

export const listUsers = (adminCode: string) => call<{ users: AccountUser[] }>('/users', { adminCode })
export const updateUser = (adminCode: string, id: string, change: { active?: boolean; resetPassword?: boolean }) =>
  call<{ user: AccountUser; temporaryPassword?: string }>(`/users/${encodeURIComponent(id)}`, { adminCode, method: 'PUT', body: JSON.stringify(change) })
export const createAccount = (adminCode: string, role: 'agent' | 'admin', name: string, phone: string) =>
  call<{ user: AccountUser; temporaryPassword: string }>('/users', { adminCode, method: 'POST', body: JSON.stringify({ role, name, phone }) })
export const logoutEveryone = (adminCode: string) => call<{ closed: number }>('/users/logout-all', { adminCode, method: 'POST' })
export const deleteUser = (adminCode: string, id: string) => call<object>(`/users/${encodeURIComponent(id)}`, { adminCode, method: 'DELETE' })
export const purgeAccounts = (adminCode: string, essais: boolean, comptes = true) =>
  call<{ comptes: number; agents: number; missions: number; tickets: number }>('/users/purge', { adminCode, method: 'POST', body: JSON.stringify({ essais, comptes }) })
