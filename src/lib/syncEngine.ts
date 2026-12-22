import { useStore } from '../store/useStore'
import { fetchIdentity, fetchMission, fetchMissionsPurgedAt, listAgents, listMissions } from './sync'
import { isMissionActive } from '../data/statusUi'
import { fetchMe, myMissions } from './auth'

export const SYNC_EVERY_MS = 8_000
/** Le profil de l'agent est renvoyé au moins toutes les 2 minutes : l'administration voit qui est connecté. */
const AGENT_HEARTBEAT_MS = 120_000
let checkedCode = ''
let checkedAccount = ''
let purgeCheckedAt = 0
const PURGE_CHECK_MS = 60_000

/** Synchronisation avec la base partagée : missions du patient, missions et agents (code agent), envois en attente. */
export async function syncOnce() {
  await checkAccount()
  await checkPurge()
  const s = useStore.getState()
  for (const m of s.missions) if (m.remote && m.syncPending) void s.syncMission(m.id)
  for (const m of s.missions) {
    if (!m.remote || !m.token || !isMissionActive(m)) continue
    const fresh = await fetchMission(m.id, { token: m.token })
    if (fresh) useStore.getState().applyRemoteMission(fresh)
    else if (fresh === null) useStore.getState().dropMissions((x) => x.id === m.id)
  }
  if (!s.agentCode) return
  // Code personnel : ce téléphone prend l'identité de l'agent créé par l'administration (vérifié une fois par code).
  if (checkedCode !== s.agentCode) {
    const who = await fetchIdentity(s.agentCode)
    if (who) {
      checkedCode = s.agentCode
      if (who.role === 'agent') useStore.getState().bindAgentIdentity(who.agentId, who.name)
    }
  }
  const [res, agents] = await Promise.all([listMissions(s.agentCode), listAgents(s.agentCode)])
  const st = useStore.getState()
  if ('missions' in res) {
    res.missions.forEach(st.applyRemoteMission)
    st.pruneOffers(res.missions.map((m) => m.id))
    if (st.agentSyncError) st.setAgentSyncError(undefined)
    st.setLastSync(new Date().toISOString())
  } else if (res.status !== 0) st.setAgentSyncError(res.error)
  if ('agents' in agents) {
    st.setRemoteAgents(agents.agents)
    const own = useStore.getState().agents.find((a) => a.id === st.currentAgentId)
    const remoteOwn = agents.agents.find((a) => a.id === st.currentAgentId)
    if (own && (!remoteOwn?.lastSeen || Date.now() - new Date(remoteOwn.lastSeen).getTime() > AGENT_HEARTBEAT_MS)) void st.pushAgent(own.id)
  }
}

/**
 * Compte connecté : vérifié une fois par ouverture de l'application (session expirée, compte désactivé →
 * déconnexion de ce téléphone) ; un patient retrouve ses commandes passées depuis un autre téléphone.
 */
async function checkAccount() {
  const account = useStore.getState().account
  if (!account || checkedAccount === account.token) return
  const me = await fetchMe(account.token)
  if (!me.ok) {
    if (me.status === 401 || me.status === 403) {
      await useStore.getState().signOut()
      useStore.getState().notify({ title: 'Reconnectez-vous', body: 'Votre session PHARMA CI a expiré sur ce téléphone. Connectez-vous à nouveau avec votre numéro et votre mot de passe.', link: '/connexion', tone: 'warning' })
    }
    return
  }
  checkedAccount = account.token
  useStore.getState().setAccountUser(me.user)
  if (me.user.role === 'patient') {
    const res = await myMissions(account.token)
    if (res.ok) useStore.getState().importOwnMissions(res.missions)
  }
}

/**
 * Commandes effacées par l'administration (Admin → Comptes → Tout effacer) : les copies gardées sur ce téléphone
 * (patient, agent ou admin) disparaissent aussi. Vérifié au plus une fois par minute.
 */
async function checkPurge() {
  if (Date.now() - purgeCheckedAt < PURGE_CHECK_MS) return
  purgeCheckedAt = Date.now()
  const at = await fetchMissionsPurgedAt()
  const st = useStore.getState()
  if (!at || st.missionsPurgedAt === at) return
  const limit = new Date(at).getTime()
  st.dropMissions((m) => !!m.remote && new Date(m.createdAt).getTime() <= limit)
  useStore.setState({ missionsPurgedAt: at })
}
