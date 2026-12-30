import type { Agent, AgentAccessCode, PaymentSettings, InsurerPartner, Mission, SupportContact, SupportTicket, TicketStatus } from '../types'
import { SERVICE_URL } from '../data/extraction'

/**
 * Accès à la base partagée des missions (service Cloudflare « ordonnance-ia », voir
 * services/ordonnance-ia/worker.js) : la mission lancée par le patient est visible de l'agent sur son
 * propre téléphone, et chaque étape de l'agent remonte chez le patient.
 */

export type SyncAuth = { token?: string; agentCode?: string }
export type PushResult = { ok: true; rev: number } | { ok: false; status: number; error: string; mission?: Mission }

let available: Promise<boolean> | undefined

/** La base partagée est-elle activée sur le service ? (vérifié une fois par session) */
export function sharedMissionsAvailable(): Promise<boolean> {
  if (!SERVICE_URL) return Promise.resolve(false)
  available ??= fetch(SERVICE_URL, { signal: AbortSignal.timeout(10_000) })
    .then((r) => r.json())
    .then((info: { missions?: boolean }) => !!info.missions)
    .catch(() => {
      available = undefined // nouvel essai au prochain appel
      return false
    })
  return available
}

function headers(auth: SyncAuth) {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  if (auth.token) h['X-Mission-Token'] = auth.token
  if (auth.agentCode) h['X-Agent-Code'] = auth.agentCode
  return h
}

async function call(path: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${SERVICE_URL}${path}`, { ...init, signal: AbortSignal.timeout(20_000) })
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { status: res.status, body }
}

const failure = (status: number, body: Record<string, unknown>): PushResult => ({
  ok: false,
  status,
  error: typeof body.error === 'string' ? body.error : `Erreur ${status}`,
  mission: body.mission as Mission | undefined,
})

/** Ce qui est envoyé : la mission sans les champs propres à cet appareil. */
const payload = (m: Mission) => {
  const { syncPending: _s, remote: _r, rev: _v, ...rest } = m
  return rest
}

/** Nouvelle mission ; avec la session d'un compte patient, elle est rattachée à ce compte (« Mes commandes » sur tout téléphone). */
export async function createMission(m: Mission, accountToken?: string): Promise<PushResult> {
  try {
    const h = headers({})
    if (accountToken) h.Authorization = `Bearer ${accountToken}`
    const { status, body } = await call('/missions', { method: 'POST', headers: h, body: JSON.stringify({ mission: payload(m) }) })
    return status === 200 ? { ok: true, rev: Number(body.rev) } : failure(status, body)
  } catch {
    return { ok: false, status: 0, error: 'Pas de connexion' }
  }
}

export async function updateMission(m: Mission, auth: SyncAuth, otp?: string): Promise<PushResult> {
  try {
    const data = payload(m)
    delete (data as Partial<Mission>).token
    const { status, body } = await call(`/missions/${encodeURIComponent(m.id)}`, {
      method: 'PUT',
      headers: headers(auth),
      body: JSON.stringify({ mission: data, baseRev: m.rev ?? 0, otp }),
    })
    return status === 200 ? { ok: true, rev: Number(body.rev) } : failure(status, body)
  } catch {
    return { ok: false, status: 0, error: 'Pas de connexion' }
  }
}

/** Mission à jour ; null si le service ne la connaît plus (effacée par l'administration) ; undefined si pas de réponse. */
export async function fetchMission(id: string, auth: SyncAuth): Promise<Mission | null | undefined> {
  try {
    const { status, body } = await call(`/missions/${encodeURIComponent(id)}`, { headers: headers(auth) })
    if (status === 404) return null
    return status === 200 ? (body.mission as Mission) : undefined
  } catch {
    return undefined
  }
}

/** Missions visibles des agents. Renvoie une erreur lisible si le code est refusé. */
export async function listMissions(agentCode: string): Promise<{ missions: Mission[] } | { error: string; status: number }> {
  try {
    const { status, body } = await call('/missions', { headers: headers({ agentCode }) })
    if (status === 200 && Array.isArray(body.missions)) return { missions: body.missions as Mission[] }
    if (status === 200) return { status: 502, error: 'Réponse inattendue du service PHARMA CI (adresse ou version du service à vérifier)' }
    return { status, error: typeof body.error === 'string' ? body.error : `Erreur ${status}` }
  } catch {
    return { status: 0, error: 'Pas de connexion' }
  }
}

/** Agents enregistrés sur le service (visibles des agents et de l'administration, avec le code agent). */
export async function listAgents(agentCode: string): Promise<{ agents: Agent[] } | { error: string; status: number }> {
  try {
    const { status, body } = await call('/agents', { headers: headers({ agentCode }) })
    if (status === 200 && Array.isArray(body.agents)) return { agents: body.agents as Agent[] }
    if (status === 200) return { status: 502, error: 'Réponse inattendue du service PHARMA CI (adresse ou version du service à vérifier)' }
    return { status, error: typeof body.error === 'string' ? body.error : `Erreur ${status}` }
  } catch {
    return { status: 0, error: 'Pas de connexion' }
  }
}

export async function saveAgent(agent: Agent, agentCode: string): Promise<boolean> {
  try {
    const { lastSeen: _l, activeMissions: _a, ...data } = agent
    const { status } = await call(`/agents/${encodeURIComponent(agent.id)}`, { method: 'PUT', headers: headers({ agentCode }), body: JSON.stringify({ agent: data }) })
    return status === 200
  } catch {
    return false
  }
}

export async function deleteAgent(id: string, agentCode: string): Promise<boolean> {
  try {
    const { status } = await call(`/agents/${encodeURIComponent(id)}`, { method: 'DELETE', headers: headers({ agentCode }) })
    return status === 200
  } catch {
    return false
  }
}

/** Identité liée au code saisi sur ce téléphone (code personnel d'un agent, code de l'administratrice…). */
export type AgentIdentity = { role: 'admin' | 'commun' } | { role: 'agent'; agentId: string; name: string }

export async function fetchIdentity(agentCode: string): Promise<AgentIdentity | undefined> {
  try {
    const { status, body } = await call('/me', { headers: headers({ agentCode }) })
    return status === 200 && typeof body.role === 'string' ? (body as AgentIdentity) : undefined
  } catch {
    return undefined
  }
}

/** Codes personnels des agents (administratrice). */
export async function listAccessCodes(adminCode: string): Promise<{ codes: AgentAccessCode[]; sharedCodeAccepted: boolean } | { error: string }> {
  try {
    const { status, body } = await call('/codes', { headers: { 'X-Admin-Code': adminCode } })
    if (status === 200 && Array.isArray(body.codes)) return { codes: body.codes as AgentAccessCode[], sharedCodeAccepted: !!body.sharedCodeAccepted }
    return { error: typeof body.error === 'string' ? body.error : status === 404 || status === 405 ? 'Mettez à jour le service Cloudflare (version 12) pour utiliser les codes personnels.' : `Erreur ${status}` }
  } catch {
    return { error: 'Pas de connexion' }
  }
}

export async function createAccessCode(adminCode: string, name: string): Promise<{ agentId: string; name: string; code: string } | { error: string }> {
  try {
    const { status, body } = await call('/codes', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Code': adminCode }, body: JSON.stringify({ name }) })
    if (status === 200 && typeof body.code === 'string') return body as { agentId: string; name: string; code: string }
    return { error: typeof body.error === 'string' ? body.error : `Erreur ${status}` }
  } catch {
    return { error: 'Pas de connexion' }
  }
}

export async function revokeAccessCode(adminCode: string, agentId: string): Promise<boolean> {
  try {
    const { status } = await call(`/codes/${encodeURIComponent(agentId)}`, { method: 'DELETE', headers: { 'X-Admin-Code': adminCode } })
    return status === 200
  } catch {
    return false
  }
}

/** Vérifie le code de l'administratrice auprès du service (secret ADMIN_CODE). */
export async function checkAdminCode(code: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (!SERVICE_URL) return { ok: false, status: 503, error: "Le service PHARMA CI n'est pas configuré sur ce site." }
  try {
    const { status, body } = await call('/admin-check', { headers: { 'X-Admin-Code': code } })
    if (status === 200 && body.admin === true) return { ok: true }
    if (status === 200 || status === 404 || status === 405) {
      return { ok: false, status: 502, error: 'Le service PHARMA CI doit être mis à jour (version 9) pour ouvrir l’espace Admin.' }
    }
    return { ok: false, status, error: typeof body.error === 'string' ? body.error : `Erreur ${status}` }
  } catch {
    return { ok: false, status: 0, error: 'Pas de connexion' }
  }
}

/** Assureurs partenaires (lecture publique). */
export async function listPartners(): Promise<{ partners: InsurerPartner[] } | { error: string; status: number }> {
  if (!SERVICE_URL) return { status: 503, error: "Le service PHARMA CI n'est pas configuré sur ce site." }
  try {
    const { status, body } = await call('/partners', {})
    if (status === 200 && Array.isArray(body.partners)) return { partners: body.partners as InsurerPartner[] }
    if (status === 200) return { status: 502, error: 'Le service PHARMA CI doit être mis à jour (version 10).' }
    return { status, error: typeof body.error === 'string' ? body.error : `Erreur ${status}` }
  } catch {
    return { status: 0, error: 'Pas de connexion' }
  }
}

/** Enregistre ou retire un assureur partenaire (code administrateur). */
export async function savePartner(partner: InsurerPartner, adminCode: string, remove = false): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { updatedAt: _u, ...data } = partner
    const init: RequestInit = remove
      ? { method: 'DELETE', headers: { 'X-Admin-Code': adminCode } }
      : { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Admin-Code': adminCode }, body: JSON.stringify({ partner: data }) }
    const { status, body } = await call(`/partners/${encodeURIComponent(partner.id)}`, init)
    if (status === 200 && body.ok === true) return { ok: true }
    if (status === 200 || status === 404 || status === 405) return { ok: false, error: 'Le service PHARMA CI doit être mis à jour (version 10).' }
    return { ok: false, error: typeof body.error === 'string' ? body.error : `Erreur ${status}` }
  } catch {
    return { ok: false, error: 'Pas de connexion' }
  }
}

/* Support PHARMA CI : coordonnées du service administratif et signalements des clients et des agents. */

const outdated = 'Le service PHARMA CI doit être mis à jour (version 11) pour le support.'
const errorOf = (status: number, body: Record<string, unknown>) => (typeof body.error === 'string' ? body.error : status === 404 || status === 405 ? outdated : `Erreur ${status}`)

export async function getSupportContact(): Promise<{ contact: SupportContact } | { error: string }> {
  if (!SERVICE_URL) return { error: "Le service PHARMA CI n'est pas configuré sur ce site." }
  try {
    const { status, body } = await call('/support', {})
    if (status === 200 && body.contact && typeof body.contact === 'object') return { contact: body.contact as SupportContact }
    return { error: status === 200 ? outdated : errorOf(status, body) }
  } catch {
    return { error: 'Pas de connexion' }
  }
}

export async function saveSupportContact(contact: SupportContact, adminCode: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { status, body } = await call('/support', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Admin-Code': adminCode }, body: JSON.stringify({ contact }) })
    if (status === 200 && body.ok === true) return { ok: true }
    return { ok: false, error: status === 200 ? outdated : errorOf(status, body) }
  } catch {
    return { ok: false, error: 'Pas de connexion' }
  }
}

/** Envoie un signalement ; renvoie le secret qui permet à son auteur de suivre la réponse. */
export async function sendTicket(t: SupportTicket): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  if (!SERVICE_URL) return { ok: false, error: "Le service PHARMA CI n'est pas configuré sur ce site." }
  try {
    const { token: _t, status: _s, reply: _r, repliedAt: _ra, adminNote: _n, updatedAt: _u, ...data } = t
    const { status, body } = await call('/tickets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: data }) })
    if (status === 200 && typeof body.token === 'string') return { ok: true, token: body.token }
    return { ok: false, error: status === 200 ? outdated : errorOf(status, body) }
  } catch {
    return { ok: false, error: 'Pas de connexion' }
  }
}

/** Suivi d'un signalement par son auteur (secret de suivi). */
export async function fetchTicket(id: string, token: string): Promise<SupportTicket | undefined> {
  try {
    const { status, body } = await call(`/tickets/${encodeURIComponent(id)}`, { headers: { 'X-Ticket-Token': token } })
    return status === 200 ? (body.ticket as SupportTicket) : undefined
  } catch {
    return undefined
  }
}

export async function listTickets(adminCode: string): Promise<{ tickets: SupportTicket[] } | { error: string }> {
  if (!SERVICE_URL) return { error: "Le service PHARMA CI n'est pas configuré sur ce site." }
  try {
    const { status, body } = await call('/tickets', { headers: { 'X-Admin-Code': adminCode } })
    if (status === 200 && Array.isArray(body.tickets)) return { tickets: body.tickets as SupportTicket[] }
    return { error: status === 200 ? outdated : errorOf(status, body) }
  } catch {
    return { error: 'Pas de connexion' }
  }
}

export async function updateTicket(
  id: string,
  patch: { status?: TicketStatus; reply?: string; adminNote?: string },
  adminCode: string,
  remove = false,
): Promise<{ ok: true; ticket?: SupportTicket } | { ok: false; error: string }> {
  try {
    const init: RequestInit = remove
      ? { method: 'DELETE', headers: { 'X-Admin-Code': adminCode } }
      : { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Admin-Code': adminCode }, body: JSON.stringify(patch) }
    const { status, body } = await call(`/tickets/${encodeURIComponent(id)}`, init)
    if (status === 200 && body.ok === true) return { ok: true, ticket: body.ticket as SupportTicket | undefined }
    return { ok: false, error: status === 200 ? outdated : errorOf(status, body) }
  } catch {
    return { ok: false, error: 'Pas de connexion' }
  }
}

/* Paiement Wave avant l'achat (service v13). */

export async function getPaymentSettings(): Promise<PaymentSettings | undefined> {
  if (!SERVICE_URL) return undefined
  try {
    const { status, body } = await call('/payment', {})
    return status === 200 ? ((body.payment as PaymentSettings) ?? {}) : undefined
  } catch {
    return undefined
  }
}

export async function savePaymentSettings(adminCode: string, payment: PaymentSettings): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { status, body } = await call('/payment', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Admin-Code': adminCode }, body: JSON.stringify({ payment }) })
    return status === 200 ? { ok: true } : { ok: false, error: typeof body.error === 'string' ? body.error : `Erreur ${status}` }
  } catch {
    return { ok: false, error: 'Pas de connexion' }
  }
}

export async function listPendingPayments(adminCode: string): Promise<{ missions: Mission[] } | { error: string }> {
  try {
    const { status, body } = await call('/payments-pending', { headers: { 'X-Admin-Code': adminCode } })
    if (status === 200 && Array.isArray(body.missions)) return { missions: body.missions as Mission[] }
    return { error: typeof body.error === 'string' ? body.error : status === 404 || status === 405 ? 'Mettez à jour le service Cloudflare (version 13) pour gérer les paiements.' : `Erreur ${status}` }
  } catch {
    return { error: 'Pas de connexion' }
  }
}

export async function decidePayment(adminCode: string, missionId: string, decision: 'recu' | 'introuvable' | 'rembourse', note?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { status, body } = await call(`/missions/${encodeURIComponent(missionId)}/paiement`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Admin-Code': adminCode }, body: JSON.stringify({ decision, note }),
    })
    return status === 200 ? { ok: true } : { ok: false, error: typeof body.error === 'string' ? body.error : `Erreur ${status}` }
  } catch {
    return { ok: false, error: 'Pas de connexion' }
  }
}

/** Date du dernier effacement des commandes par l'administration (service v18), ou undefined. */
export async function fetchMissionsPurgedAt(): Promise<string | undefined> {
  if (!SERVICE_URL) return undefined
  try {
    const res = await fetch(SERVICE_URL, { signal: AbortSignal.timeout(10_000) })
    const info = (await res.json()) as { missionsPurgedAt?: string }
    return typeof info.missionsPurgedAt === 'string' ? info.missionsPurgedAt : undefined
  } catch {
    return undefined
  }
}
