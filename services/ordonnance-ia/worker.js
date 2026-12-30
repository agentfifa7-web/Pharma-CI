/**
 * PHARMA CI — lecture des ordonnances manuscrites par IA (Cloudflare Worker).
 *
 * Le site est statique (GitHub Pages) : il ne peut pas contenir de clé secrète. Ce petit service
 * garde la clé de l'API Gemini (Google AI Studio) et transmet les photos d'ordonnance au modèle,
 * qui sait lire l'écriture manuscrite (contrairement à l'OCR Tesseract utilisé dans le navigateur).
 *
 * Mise en place : voir services/ordonnance-ia/README.md.
 *
 * Variables (Cloudflare → Worker → Settings → Variables and Secrets) :
 *  - GEMINI_API_KEY   (secret, obligatoire) clé créée sur https://aistudio.google.com/apikey
 *  - GEMINI_MODEL     (facultatif) modèle Gemini essayé en premier (sinon gemini-flash-latest)
 *  - ALLOWED_ORIGINS  (facultatif) origines autorisées, séparées par des virgules
 *  - AGENT_CODE       (secret, ancien code commun des agents) : n'est plus accepté dès que l'administratrice a créé
 *                      au moins un code personnel d'agent (Admin → Agents → Codes personnels)
 *  - ADMIN_CODE       (secret) code de l'administratrice : ouvre l'espace Admin du site (et vaut aussi code agent)
 *  - DB               (liaison D1, pour les missions) base de données partagée entre patients et agents
 *
 * Requête : POST JSON { files: [{ mimeType: "image/jpeg" | "application/pdf" | …, data: "<base64>" }] }
 * Réponse : { lines: [{ texte, nom, dosage, forme, posologie, duree, quantite, confiance }] }
 *
 * Missions (commandes) partagées entre l'application du patient et celle de l'agent, voir handleMissions.
 * Support : signalements des clients et des agents au service administratif, voir handleSupport.
 * Paiement Wave avant l'achat : voir handlePayment.
 * Comptes de connexion (patients, agents, administration) : voir handleAuth.
 * Avis et notes des clients sur les pharmacies : voir handleReviews.
 */

const DEFAULT_ORIGINS = ['https://www.pharma-ci.org', 'https://pharma-ci.org', 'https://agentfifa7-web.github.io', 'http://localhost:5173', 'http://localhost:4173']
const VERSION = 19
const MAX_FILES = 6
const MAX_BYTES = 12 * 1024 * 1024 // total des fichiers (base64 décodé)
const MIME_OK = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/
// Modèles utilisés, par ordre de préférence. « startMs » : moment où le modèle démarre (ou plus tôt si les modèles
// déjà lancés ont tous échoué). Choix d'après le diagnostic du 10/10/2026 avec la clé de PHARMA CI :
// gemini-3.5-flash répond en ~1,3 s ; gemini-3.8-flash et gemini-flash-latest ne répondent pas (25 s).
// Le modèle « lite », très rapide mais moins précis sur l'écriture manuscrite, sert de secours.
// « thinking » : réglages de réflexion essayés dans l'ordre (le suivant si le modèle refuse le réglage ; null = aucun réglage).
const FAST_THINKING = [{ thinkingLevel: 'low' }, { thinkingBudget: 1024 }, null]
const PLAN = [
  { model: 'gemini-3.5-flash', startMs: 0, thinking: FAST_THINKING },
  { model: 'gemini-flash-lite-latest', startMs: 10_000, thinking: [null] },
]
// Modèles testés en plus par le diagnostic, pour comparaison.
const DIAGNOSTIC_EXTRA = [
  { model: 'gemini-3.8-flash', thinking: FAST_THINKING },
  { model: 'gemini-3.7-flash', thinking: FAST_THINKING },
  { model: 'gemini-3.6-flash', thinking: FAST_THINKING },
  { model: 'gemini-flash-latest', thinking: FAST_THINKING },
  { model: 'gemini-3.1-flash-lite', thinking: [null] },
]
const GRACE_MS = 6_000 // si un modèle moins précis répond d'abord, on attend encore un peu les modèles préférés
const TOTAL_BUDGET_MS = 50_000 // durée maximale de la lecture complète (le site abandonne à 70 s)

const PROMPT = `Tu es un assistant de pharmacie en Côte d'Ivoire. On te montre la photo d'une ordonnance médicale
(souvent manuscrite, parfois floue, de travers ou mal éclairée). Relève UNIQUEMENT les médicaments prescrits,
dans l'ordre où ils apparaissent.

Abréviations courantes : cp = comprimé, gél = gélule, sp/sir = sirop, sach = sachet, inj = injectable, supp = suppositoire,
amp = ampoule, gttes = gouttes, bte = boîte, fl = flacon, QSP = quantité suffisante pour, « x 3/j » = trois fois par jour,
« pdt 5j » = pendant 5 jours, « 01 bte » = une boîte. Les lignes sont souvent numérotées (1/, 2/, ①…).

Pour chaque médicament :
- texte : la ligne telle qu'elle est écrite (nom, dosage, forme), sans la posologie, en recopiant fidèlement.
- nom : le nom du médicament (nom commercial ou DCI) écrit correctement en majuscules, en t'aidant de ta connaissance
  des médicaments vendus en Afrique de l'Ouest francophone pour déchiffrer l'écriture (ex. « Paracetamol », « Spasfon »,
  « Amoxicilline », « Fervex », « Doliprane », « Efferalgan », « Ciprofloxacine », « Metronidazole »).
- dosage : ex. « 500 mg », « 1 g », « 250 mg/5 ml » ; vide si absent.
- forme : comprimé, gélule, sirop, sachet, injectable, suppositoire, crème, gouttes… ; vide si absent.
- posologie : ex. « 1 cp x 3/j », « 2 cp le soir » ; vide si absente.
- duree : ex. « 5 jours » ; vide si absente.
- quantite : nombre de boîtes/flacons demandés (« 01 Bte » → 1, « QSP » → 1) ; 1 si non précisé.
- confiance : de 0 à 1, ta certitude sur la lecture du nom.

N'invente jamais un médicament qui n'est pas écrit. Ignore l'en-tête, le nom du patient, du médecin, les tampons,
les signatures et les dates. Si aucun médicament n'est lisible, renvoie une liste vide.`

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          texte: { type: 'STRING' },
          nom: { type: 'STRING' },
          dosage: { type: 'STRING' },
          forme: { type: 'STRING' },
          posologie: { type: 'STRING' },
          duree: { type: 'STRING' },
          quantite: { type: 'INTEGER' },
          confiance: { type: 'NUMBER' },
        },
        required: ['texte', 'nom'],
      },
    },
  },
  required: ['lines'],
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') ?? ''
    const allowed = (env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()) : DEFAULT_ORIGINS).includes(origin)
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : DEFAULT_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Agent-Code, X-Admin-Code, X-Mission-Token, X-Ticket-Token',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    }
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } })

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    const url = new URL(request.url)
    // « //missions » (adresse du service saisie avec un « / » final) est traité comme « /missions ».
    url.pathname = url.pathname.replace(/\/{2,}/g, '/')
    // Vérification du code de l'administratrice : seul ce code ouvre l'espace Admin du site.
    if (url.pathname === '/admin-check') {
      if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
      if (!env.ADMIN_CODE) return json({ error: "Le code administrateur n'est pas encore configuré (secret ADMIN_CODE chez Cloudflare)." }, 503)
      if (await tooManyFailures(request, env)) return json({ error: TOO_MANY }, 429)
      if (!(await isAdmin(request, env))) {
        await recordFailure(request, env)
        return json({ error: 'Code administrateur incorrect' }, 401)
      }
      return json({ admin: true })
    }
    if (url.pathname.startsWith('/auth/') || url.pathname.startsWith('/users')) {
      if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
      try {
        return url.pathname.startsWith('/users') ? await handleUsers(request, env, url, json) : await handleAuth(request, env, url, json)
      } catch (e) {
        return json({ error: `Erreur de la base de données : ${String(e?.message ?? e).slice(0, 200)}` }, 500)
      }
    }
    if (url.pathname === '/me' || url.pathname.startsWith('/codes')) {
      if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
      try {
        return url.pathname === '/me' ? await handleMe(request, env, json) : await handleCodes(request, env, url, json)
      } catch (e) {
        return json({ error: `Erreur de la base de données : ${String(e?.message ?? e).slice(0, 200)}` }, 500)
      }
    }
    if (url.pathname.startsWith('/partners')) {
      if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
      try {
        return await handlePartners(request, env, url, json)
      } catch (e) {
        return json({ error: `Erreur de la base de données : ${String(e?.message ?? e).slice(0, 200)}` }, 500)
      }
    }
    if (url.pathname.startsWith('/support') || url.pathname.startsWith('/tickets')) {
      if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
      try {
        return await handleSupport(request, env, url, json)
      } catch (e) {
        return json({ error: `Erreur de la base de données : ${String(e?.message ?? e).slice(0, 200)}` }, 500)
      }
    }
    if (url.pathname === '/payment' || url.pathname === '/payments-pending' || /^\/missions\/[^/]+\/paiement$/.test(url.pathname)) {
      if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
      try {
        return await handlePayment(request, env, url, json)
      } catch (e) {
        return json({ error: `Erreur de la base de données : ${String(e?.message ?? e).slice(0, 200)}` }, 500)
      }
    }
    if (url.pathname === '/reviews' || url.pathname.startsWith('/reviews/')) {
      if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
      try {
        return await handleReviews(request, env, url, json)
      } catch (e) {
        return json({ error: `Erreur de la base de données : ${String(e?.message ?? e).slice(0, 200)}` }, 500)
      }
    }
    if (url.pathname.startsWith('/missions') || url.pathname.startsWith('/agents')) {
      if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
      try {
        return url.pathname.startsWith('/agents') ? await handleAgents(request, env, url, json) : await handleMissions(request, env, url, json)
      } catch (e) {
        return json({ error: `Erreur de la base de données : ${String(e?.message ?? e).slice(0, 200)}` }, 500)
      }
    }
    if (request.method === 'GET') {
      const info = { ok: true, service: 'PHARMA CI — lecture des ordonnances', version: VERSION, configured: !!env.GEMINI_API_KEY, missions: !!env.DB, agentCode: !!env.AGENT_CODE, adminCode: !!env.ADMIN_CODE }
      // Date du dernier effacement des commandes par l'administration : chaque téléphone retire alors ses copies.
      if (env.DB) {
        try {
          await ensureSchema(env.DB)
          const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'missions_effacees'").first()
          if (row) info.missionsPurgedAt = row.value
        } catch {
          // la base n'est pas indispensable pour cette réponse
        }
      }
      // https://…workers.dev/?diagnostic : vérifie la clé et la disponibilité de chaque modèle (petite question texte).
      // Le diagnostic lance de vrais appels à Gemini : réservé à l'administratrice (?diagnostic=<code admin>).
      const diagnostic = url.searchParams.has('diagnostic') && !!env.ADMIN_CODE && (url.searchParams.get('diagnostic') === env.ADMIN_CODE || (await isAdmin(request, env)))
      if (url.searchParams.has('diagnostic') && !diagnostic) info.diagnostic = "Ajoutez le code administrateur : ?diagnostic=VOTRE_CODE"
      if (diagnostic && env.GEMINI_API_KEY) {
        const specs = [...plan(env), ...DIAGNOSTIC_EXTRA.filter((d) => !plan(env).some((p) => p.model === d.model))]
        const [models, available] = await Promise.all([Promise.all(specs.map((spec) => ping(env.GEMINI_API_KEY, spec))), listFlashModels(env.GEMINI_API_KEY)])
        info.models = models
        info.available = available
      }
      // Compteurs de la base (aucune donnée personnelle) : aide à vérifier que missions et agents arrivent bien.
      if (diagnostic && env.DB) {
        try {
          await ensureSchema(env.DB)
          const count = async (sql) => (await env.DB.prepare(sql).first())?.n ?? 0
          info.base = {
            missions: await count('SELECT COUNT(*) AS n FROM missions'),
            missionsEnAttente: await count("SELECT COUNT(*) AS n FROM missions WHERE status = 'payee'"),
            paiementsAVerifier: await count("SELECT COUNT(*) AS n FROM missions WHERE status = 'attente_paiement' OR (status = 'ecart_prix' AND json_extract(data, '$.payment.complement.reference') IS NOT NULL)"),
            agents: await count('SELECT COUNT(*) AS n FROM agents'),
            codesPersonnels: await count('SELECT COUNT(*) AS n FROM codes WHERE active = 1'),
            assureurs: await count('SELECT COUNT(*) AS n FROM partners'),
            signalements: await count('SELECT COUNT(*) AS n FROM tickets'),
            signalementsOuverts: await count("SELECT COUNT(*) AS n FROM tickets WHERE status != 'resolu'"),
            avis: await count('SELECT COUNT(*) AS n FROM reviews'),
            avisSignales: await count("SELECT COUNT(*) AS n FROM reviews WHERE reports > 0 AND status = 'publie'"),
          }
        } catch (e) {
          info.base = `erreur : ${String(e?.message ?? e).slice(0, 200)}`
        }
      }
      return json(info)
    }
    if (request.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405)
    if (!allowed) return json({ error: 'Origine non autorisée' }, 403)
    if (!env.GEMINI_API_KEY) return json({ error: 'Clé GEMINI_API_KEY absente' }, 500)

    let files
    try {
      files = (await request.json()).files
    } catch {
      return json({ error: 'Requête invalide' }, 400)
    }
    if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) return json({ error: 'Envoyez entre 1 et 6 fichiers' }, 400)
    let total = 0
    for (const f of files) {
      if (!f || typeof f.data !== 'string' || !MIME_OK.test(f.mimeType ?? '')) return json({ error: 'Format de fichier non pris en charge' }, 400)
      total += Math.floor((f.data.length * 3) / 4)
    }
    if (total > MAX_BYTES) return json({ error: 'Fichiers trop volumineux' }, 413)
    // Limite d'utilisation (protège le quota Gemini de PHARMA CI) : par adresse IP et au total.
    if (env.DB) {
      await ensureSchema(env.DB)
      if ((await hit(env.DB, `ia:${clientIp(request)}`, 3600_000)) > IA_PER_IP_HOUR) return json({ error: "Trop de lectures d'ordonnances depuis cet appareil. Réessayez dans une heure." }, 429)
      if ((await hit(env.DB, 'ia:total', 86400_000)) > IA_PER_DAY) return json({ error: 'Le service de lecture est très demandé aujourd’hui. Réessayez demain ou saisissez les médicaments à la main.' }, 429)
    }

    const result = await readWithGemini(env.GEMINI_API_KEY, plan(env), files)
    if (result.lines) return json({ lines: result.lines, model: result.model, attempts: result.attempts })
    return json({ error: result.error, attempts: result.attempts }, result.status ?? 502)
  },
}

const API = 'https://generativelanguage.googleapis.com/v1beta'

/** Liste des modèles : GEMINI_MODEL (facultatif) est ajouté en tête, avec un démarrage immédiat. */
function plan(env) {
  return env.GEMINI_MODEL ? [{ model: env.GEMINI_MODEL, startMs: 0, thinking: FAST_THINKING }, ...PLAN.filter((p) => p.model !== env.GEMINI_MODEL)] : PLAN
}

/** Extrait l'objet JSON de la réponse du modèle (tolère un texte autour ou des balises ```json). */
function parseLines(text) {
  const tries = [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]
  for (const t of tries) {
    try {
      const parsed = JSON.parse(t)
      if (Array.isArray(parsed?.lines)) return parsed.lines
      if (Array.isArray(parsed)) return parsed
    } catch {
      // essai suivant
    }
  }
  return null
}

/**
 * Essaie un modèle, avec ses réglages de réflexion dans l'ordre (le suivant si Gemini refuse le réglage).
 * Renvoie { lines, model } ou { error, fatal? }.
 */
async function tryModel(apiKey, spec, parts, signal, attempts) {
  for (const thinking of spec.thinking) {
    const generationConfig = { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA, maxOutputTokens: 8192 }
    if (thinking) generationConfig.thinkingConfig = thinking
    const entry = { model: spec.model, reflexion: thinking ? Object.values(thinking)[0] : 'défaut' }
    attempts.push(entry)
    const t0 = Date.now()
    let res
    try {
      res = await fetch(`${API}/models/${encodeURIComponent(spec.model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
        signal,
      })
    } catch {
      entry.ms = Date.now() - t0
      entry.error = signal.aborted ? 'interrompu (délai dépassé ou autre modèle plus rapide)' : 'réseau'
      return { error: 'Le service de lecture ne répond pas' }
    }
    entry.ms = Date.now() - t0
    entry.status = res.status
    if (res.ok) {
      const data = await res.json().catch(() => null)
      const text = data?.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('') ?? ''
      const lines = parseLines(text)
      if (lines) return { lines, model: spec.model }
      entry.error = `réponse illisible (${data?.candidates?.[0]?.finishReason ?? 'vide'})`
      return { error: 'Réponse illisible du service de lecture' }
    }
    const detail = (await res.text().catch(() => '')).slice(0, 300)
    entry.error = detail
    if (res.status === 400 && thinking && /think/i.test(detail)) continue // réglage refusé : essayer le suivant
    if (res.status === 401 || res.status === 403) return { error: 'Clé GEMINI_API_KEY refusée par Google', fatal: true }
    if (res.status === 429) return { error: 'Quota de lecture atteint, réessayez dans une minute' }
    if (res.status === 404) return { error: 'Modèle de lecture introuvable' }
    return { error: `Service de lecture indisponible (${res.status})` }
  }
  return { error: 'Modèle de lecture incompatible' }
}

/**
 * Lecture « en relais » : chaque modèle démarre à son « startMs » (ou plus tôt si tous les modèles lancés ont échoué).
 * La lecture du modèle le mieux placé est préférée, mais si un modèle moins bien placé répond d'abord, on n'attend
 * les autres que GRACE_MS de plus. La lecture complète ne dépasse jamais TOTAL_BUDGET_MS.
 */
function readWithGemini(apiKey, models, files) {
  const parts = [...files.map((f) => ({ inlineData: { mimeType: f.mimeType, data: f.data } })), { text: PROMPT }]
  return race(models, (spec, signal, attempts) => tryModel(apiKey, spec, parts, signal, attempts))
}

function race(models, run) {
  const started = Date.now()
  const attempts = []
  const runs = models.map((spec) => ({ spec, ctrl: new AbortController(), started: false, result: null }))
  const timers = []
  return new Promise((resolve) => {
    let finished = false
    let grace = null
    const finish = (out) => {
      if (finished) return
      finished = true
      timers.forEach(clearTimeout)
      clearTimeout(grace)
      runs.forEach((r) => r.ctrl.abort())
      resolve({ ...out, attempts })
    }
    const best = () => runs.find((r) => r.result?.lines)
    const launch = (i) => {
      const r = runs[i]
      if (!r || r.started || finished || Date.now() - started > TOTAL_BUDGET_MS - 4_000) return
      r.started = true
      run(r.spec, r.ctrl.signal, attempts).then((res) => {
        r.result = res
        settle()
      })
    }
    const settle = () => {
      const fatal = runs.find((r) => r.result?.fatal)
      if (fatal) return finish({ error: fatal.result.error, status: 502 })
      const win = best()
      if (win) {
        // Un modèle mieux placé est encore en train de lire : lui laisser un court délai.
        const pendingBefore = runs.slice(0, runs.indexOf(win)).some((r) => r.started && !r.result)
        if (!pendingBefore) return finish({ lines: win.result.lines, model: win.spec.model })
        grace ??= setTimeout(() => finish({ lines: best().result.lines, model: best().spec.model }), GRACE_MS)
        return
      }
      // Pas encore de lecture réussie et plus aucun modèle en cours : démarrer le suivant sans attendre.
      const next = runs.findIndex((r) => !r.started)
      if (next !== -1 && !runs.some((r) => r.started && !r.result)) launch(next)
      if (runs.every((r) => !r.started || r.result) && !runs.some((r) => !r.started && Date.now() - started <= TOTAL_BUDGET_MS - 4_000)) {
        const last = [...runs].reverse().find((r) => r.result)
        finish({ error: last?.result.error ?? 'La lecture a pris trop de temps', status: 502 })
      }
    }
    runs.forEach((r, i) => (r.spec.startMs ? timers.push(setTimeout(() => launch(i), r.spec.startMs)) : launch(i)))
    timers.push(setTimeout(() => {
      runs.forEach((r) => r.ctrl.abort())
      if (!best()) finish({ error: 'La lecture a pris trop de temps', status: 504 })
    }, TOTAL_BUDGET_MS))
  })
}

/** Petite lecture sans image, avec les mêmes réglages que les vraies lectures (diagnostic). */
async function ping(apiKey, spec) {
  const attempts = []
  const t0 = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 25_000)
  const res = await tryModel(apiKey, spec, [{ text: "Aucune ordonnance n'est jointe : renvoie une liste vide." }], ctrl.signal, attempts)
  clearTimeout(timer)
  return { model: spec.model, ok: !!res.lines, ms: Date.now() - t0, attempts }
}

/** Modèles « flash » ouverts à cette clé (diagnostic, pour choisir un autre modèle si besoin). */
async function listFlashModels(apiKey) {
  try {
    const res = await fetch(`${API}/models?pageSize=1000`, { headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return `erreur ${res.status}`
    const data = await res.json()
    return (data.models ?? [])
      .filter((m) => /flash/.test(m.name) && m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => m.name.replace('models/', ''))
  } catch {
    return 'indisponible'
  }
}

/* ------------------------------------------------------------------------------------------------
 * Missions partagées (base Cloudflare D1, liaison « DB »).
 *
 *  POST /missions              (patient)  crée la mission { mission } ; mission.token = secret du patient
 *  GET  /missions/:id          (patient : en-tête X-Mission-Token ; agent : X-Agent-Code)
 *  PUT  /missions/:id          (patient ou agent) { mission, baseRev, otp? } ; refusé (409) si la mission a changé entre-temps
 *  GET  /missions              (agent)    missions en cours et missions des 7 derniers jours
 *
 * Le secret du patient et le code de livraison (OTP) ne sont jamais envoyés aux agents : l'agent saisit le code
 * donné par le patient et le service le vérifie lui-même avant d'accepter le statut « livrée ».
 * ---------------------------------------------------------------------------------------------- */
const MAX_MISSION_BYTES = 1_800_000
let schemaReady = false

async function ensureSchema(db) {
  if (schemaReady) return
  await db.prepare(
    'CREATE TABLE IF NOT EXISTS missions (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, status TEXT NOT NULL, token TEXT NOT NULL, otp TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
  ).run()
  await db.prepare('CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)').run()
  await db.prepare('CREATE TABLE IF NOT EXISTS partners (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)').run()
  await db.prepare('CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY, status TEXT NOT NULL, token TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)').run()
  await db.prepare('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)').run()
  await db.prepare('CREATE TABLE IF NOT EXISTS codes (agent_id TEXT PRIMARY KEY, name TEXT NOT NULL, code_hash TEXT NOT NULL UNIQUE, active INTEGER NOT NULL, created_at INTEGER NOT NULL, revoked_at INTEGER)').run()
  await db.prepare('CREATE TABLE IF NOT EXISTS throttle (key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset_at INTEGER NOT NULL)').run()
  await db.prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, agent_id TEXT, pass TEXT NOT NULL, profile TEXT, active INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)').run()
  await db.prepare('CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)').run()
  await db.prepare('CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, pharmacy_id TEXT NOT NULL, user_id TEXT NOT NULL, author TEXT NOT NULL, rating INTEGER NOT NULL, comment TEXT NOT NULL, status TEXT NOT NULL, reports INTEGER NOT NULL DEFAULT 0, reported_by TEXT NOT NULL DEFAULT \'[]\', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (pharmacy_id, user_id))').run()
  await db.prepare('CREATE INDEX IF NOT EXISTS reviews_pharmacy ON reviews (pharmacy_id, status)').run()
  schemaReady = true
}

/** Mission telle qu'enregistrée : sans le secret du patient ni le code de livraison. */
function stripSecrets(m) {
  const { token: _t, otp: _o, rev: _r, ...rest } = m
  return rest
}

function view(row, forPatient) {
  const m = JSON.parse(row.data)
  m.rev = row.rev
  if (forPatient) m.otp = row.otp
  return m
}

/* ------------------------------------------------------------------------------------------------
 * Accès des agents : chaque agent a son propre code, créé par l'administratrice (Admin → Agents).
 *
 *  GET    /me             qui est connecté avec ce code : { role: 'admin' | 'agent' | 'commun', agentId?, name? }
 *  GET    /codes          liste des codes personnels (sans les codes eux-mêmes) — code ADMIN_CODE
 *  POST   /codes          { name } crée un agent et son code personnel, montré une seule fois — code ADMIN_CODE
 *  DELETE /codes/:agentId désactive le code d'un agent (il ne voit plus rien) — code ADMIN_CODE
 *
 * L'ancien code commun AGENT_CODE n'est accepté que tant qu'aucun code personnel n'existe (période de transition).
 * ---------------------------------------------------------------------------------------------- */
const TOO_MANY = 'Trop d’essais (code ou mot de passe faux). Patientez 15 minutes avant de réessayer.'
const FAIL_LIMIT = 10 // essais de code faux par adresse IP…
const FAIL_WINDOW_MS = 15 * 60_000 // … sur 15 minutes
const IA_PER_IP_HOUR = 30 // lectures d'ordonnances par adresse IP et par heure
const IA_PER_DAY = 1500 // lectures d'ordonnances par jour, au total
const MISSIONS_PER_IP_HOUR = 10 // nouvelles missions par adresse IP et par heure

const clientIp = (request) => request.headers.get('CF-Connecting-IP') ?? 'inconnue'

/** Compte un passage dans une fenêtre de temps ; renvoie le total de la fenêtre en cours. */
async function hit(db, key, windowMs, add = 1) {
  const now = Date.now()
  const row = await db
    .prepare('INSERT INTO throttle (key, n, reset_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN reset_at <= ? THEN ? ELSE n + ? END, reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END RETURNING n')
    .bind(key, add, now + windowMs, now, add, add, now, now + windowMs)
    .first()
  return row?.n ?? 0
}

async function tooManyFailures(request, env) {
  if (!env.DB) return false
  await ensureSchema(env.DB)
  const row = await env.DB.prepare('SELECT n, reset_at FROM throttle WHERE key = ?').bind(`echec:${clientIp(request)}`).first()
  return !!row && row.reset_at > Date.now() && row.n >= FAIL_LIMIT
}

async function recordFailure(request, env) {
  if (env.DB) await hit(env.DB, `echec:${clientIp(request)}`, FAIL_WINDOW_MS)
}

/** Administration : le code ADMIN_CODE, ou la session d'un compte administrateur (connexion par téléphone). */
async function isAdmin(request, env) {
  const code = (request.headers.get('X-Admin-Code') ?? '').trim()
  if (!code) return false
  if (env.ADMIN_CODE && code === env.ADMIN_CODE) return true
  if (!isSessionToken(code)) return false
  return (await sessionUser(env, code))?.role === 'admin'
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Identité derrière le code agent (en-tête X-Agent-Code) :
 *  { role: 'admin' } code de l'administratrice ; { role: 'agent', agentId, name } code personnel actif ;
 *  { role: 'commun' } ancien code commun (seulement s'il n'existe encore aucun code personnel) ; null sinon.
 */
async function agentIdentity(request, env) {
  const code = (request.headers.get('X-Agent-Code') ?? '').trim()
  if (!code) return null
  if (env.ADMIN_CODE && code === env.ADMIN_CODE) return { role: 'admin' }
  if (!env.DB) return null
  await ensureSchema(env.DB)
  // Session d'un compte (connexion par téléphone et mot de passe).
  if (isSessionToken(code)) {
    const user = await sessionUser(env, code)
    if (user?.role === 'admin') return { role: 'admin' }
    if (user?.role === 'agent' && user.agentId) return { role: 'agent', agentId: user.agentId, name: user.name }
    return null
  }
  const row = await env.DB.prepare('SELECT agent_id, name FROM codes WHERE code_hash = ? AND active = 1').bind(await sha256(code)).first()
  if (row) return { role: 'agent', agentId: row.agent_id, name: row.name }
  if (env.AGENT_CODE && code === env.AGENT_CODE) {
    const personal = await env.DB.prepare('SELECT COUNT(*) AS n FROM codes WHERE active = 1').first()
    if (!personal?.n && !(await sharedCodeClosed(env.DB))) return { role: 'commun' }
  }
  return null
}

/** Vérifie le code agent, avec limite d'essais. Renvoie { who } ou { response } (erreur à renvoyer). */
async function requireAgent(request, env, json) {
  if (await tooManyFailures(request, env)) return { response: json({ error: TOO_MANY }, 429) }
  const who = await agentIdentity(request, env)
  if (who) return { who }
  if (request.headers.get('X-Agent-Code')) await recordFailure(request, env)
  return { response: json({ error: 'Code agent incorrect ou désactivé. Demandez votre code personnel à l’administration PHARMA CI.' }, 401) }
}

/** L'ancien code commun reste refusé une fois les comptes effacés par l'administration (même sans agent). */
async function sharedCodeClosed(db) {
  return !!(await db.prepare("SELECT 1 AS x FROM settings WHERE key = 'commun_ferme'").first())
}

async function handleMe(request, env, json) {
  const r = await requireAgent(request, env, json)
  return r.response ?? json(r.who)
}

function randomCode() {
  // 10 caractères faciles à dicter (sans 0/O ni 1/I/L).
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => alphabet[b % alphabet.length]).join('')
}

async function handleCodes(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données n'est pas encore activée (liaison D1 « DB »)." }, 503)
  if (!env.ADMIN_CODE) return json({ error: "Le code administrateur n'est pas encore configuré (secret ADMIN_CODE chez Cloudflare)." }, 503)
  if (await tooManyFailures(request, env)) return json({ error: TOO_MANY }, 429)
  if (!(await isAdmin(request, env))) {
    await recordFailure(request, env)
    return json({ error: 'Code administrateur incorrect' }, 401)
  }
  await ensureSchema(env.DB)
  const id = decodeURIComponent(url.pathname.split('/')[2] ?? '')
  if (request.method === 'GET' && !id) {
    const { results } = await env.DB.prepare('SELECT agent_id, name, active, created_at, revoked_at FROM codes ORDER BY created_at DESC').all()
    return json({
      codes: results.map((r) => ({ agentId: r.agent_id, name: r.name, active: !!r.active, createdAt: new Date(r.created_at).toISOString(), revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : undefined })),
      sharedCodeAccepted: !!env.AGENT_CODE && !results.some((r) => r.active) && !(await sharedCodeClosed(env.DB)),
    })
  }
  if (request.method === 'POST' && !id) {
    const name = text((await request.json().catch(() => null))?.name, 80)
    if (name.length < 2) return json({ error: "Indiquez le nom de l'agent." }, 400)
    const agentId = `ag-${randomCode().toLowerCase()}`
    const code = randomCode()
    const now = Date.now()
    await env.DB.prepare('INSERT INTO codes (agent_id, name, code_hash, active, created_at) VALUES (?, ?, ?, 1, ?)').bind(agentId, name, await sha256(code), now).run()
    return json({ agentId, name, code })
  }
  if (request.method === 'DELETE' && id) {
    await env.DB.prepare('UPDATE codes SET active = 0, revoked_at = ? WHERE agent_id = ?').bind(Date.now(), id).run()
    return json({ ok: true })
  }
  return json({ error: 'Méthode non autorisée' }, 405)
}

/* Champs d'une mission qui appartiennent au patient : un agent ne peut pas les modifier. */
const PATIENT_FIELDS = ['ownerId', 'prescriptionId', 'profileId', 'patientName', 'patientPhone', 'deliveryAddress', 'deliveryPosition', 'createdAt', 'estimate', 'paymentMethod', 'payment', 'prescription', 'rating', 'priceDecision']

const PATIENT_CAN_CANCEL = ['attente_paiement', 'payee', 'agent_affecte', 'en_pharmacie', 'ecart_prix']
const BOUGHT = ['achat_effectue', 'en_route', 'livree']

/** Différence entre la facture de la pharmacie et l'estimation des médicaments déjà payée. */
const priceGap = (m) => Math.round((Number(m.invoice?.amount) || 0) - (Number(m.estimate?.medications) || 0))

/**
 * Mission vue par un agent avec un code personnel qui ne l'a pas encore acceptée : sans nom, téléphone,
 * adresse ni ordonnance du patient (position arrondie à environ 1 km pour juger de la distance).
 */
function redactForAgent(m) {
  const { patientName: _n, patientPhone: _p, deliveryAddress: _a, prescription, ...rest } = m
  const round = (v) => Math.round(v * 100) / 100
  return {
    ...rest,
    patientName: 'Patient PHARMA CI',
    deliveryAddress: 'Adresse visible après acceptation',
    deliveryPosition: m.deliveryPosition ? { lat: round(m.deliveryPosition.lat), lng: round(m.deliveryPosition.lng) } : m.deliveryPosition,
    prescription: prescription ? { id: prescription.id, lines: prescription.lines ?? [], previews: [], fileNames: [] } : undefined,
    masked: true,
  }
}

async function handleMissions(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données des missions n'est pas encore activée (liaison D1 « DB »)." }, 503)
  await ensureSchema(env.DB)
  const id = decodeURIComponent(url.pathname.split('/')[2] ?? '')
  const token = request.headers.get('X-Mission-Token') ?? ''
  const hasCode = !!request.headers.get('X-Agent-Code')
  let who = null
  if (hasCode) {
    const r = await requireAgent(request, env, json)
    if (r.response) return r.response
    who = r.who
  }
  const personal = who?.role === 'agent'
  /** Une mission est-elle visible de cet agent ? (code personnel : libre ou à lui ; admin et ancien code : toutes) */
  const visible = (m, status) =>
    who?.role === 'admin' || (status !== 'attente_paiement' && (!personal || m.agentId === who.agentId || (status === 'payee' && !m.agentId)))
  const agentView = (row) => {
    const m = view(row, false)
    return personal && m.agentId !== who.agentId ? redactForAgent(m) : m
  }

  if (request.method === 'GET' && !id) {
    if (!who) return json({ error: 'Code agent incorrect' }, 401)
    const since = Date.now() - 7 * 24 * 3600 * 1000
    const { results } = await env.DB.prepare(
      "SELECT rev, status, data FROM missions WHERE status NOT IN ('livree', 'annulee') OR updated_at > ? ORDER BY created_at DESC LIMIT 200",
    ).bind(since).all()
    return json({ missions: results.filter((r) => visible(JSON.parse(r.data), r.status)).map(agentView) })
  }

  if (request.method === 'POST' && !id) {
    // Garde-fou contre les fausses commandes en série : 10 nouvelles missions par heure et par adresse IP.
    if ((await hit(env.DB, `mission:${clientIp(request)}`, 3600_000)) > MISSIONS_PER_IP_HOUR) {
      return json({ error: 'Trop de commandes envoyées depuis cet appareil. Réessayez plus tard ou contactez le support.' }, 429)
    }
    const body = await request.json().catch(() => null)
    const m = body?.mission
    if (!m || !/^MIS-[A-Z0-9]{4,12}$/.test(m.id ?? '') || typeof m.token !== 'string' || m.token.length < 16 || typeof m.otp !== 'string') {
      return json({ error: 'Mission invalide' }, 400)
    }
    // Le client paie AVANT l'achat (un médicament sorti de la pharmacie ne peut pas être rendu) : toute nouvelle
    // mission attend la confirmation du paiement par l'administration avant d'être proposée aux agents.
    if (m.status !== 'payee' && m.status !== 'attente_paiement') return json({ error: 'Statut de mission invalide' }, 400)
    m.status = 'attente_paiement'
    delete m.agentId
    // Commande passée depuis un compte patient connecté : elle reste visible dans « Mes commandes » sur tout téléphone.
    delete m.ownerId
    const bearer = bearerToken(request)
    if (bearer) {
      const owner = await sessionUser(env, bearer)
      if (owner) m.ownerId = owner.id
    }
    const amount = Math.round(Number(m.estimate?.total) || 0)
    m.payment = { method: 'Wave', amount }
    const data = JSON.stringify(stripSecrets(m))
    if (data.length > MAX_MISSION_BYTES) return json({ error: 'Mission trop volumineuse (photos)' }, 413)
    const now = Date.now()
    const res = await env.DB.prepare('INSERT OR IGNORE INTO missions (id, rev, status, token, otp, data, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?)')
      .bind(m.id, m.status, m.token, m.otp, data, now, now).run()
    if (!res.meta?.changes) return json({ error: 'Cette mission existe déjà' }, 409)
    return json({ rev: 1 })
  }

  if (!id) return json({ error: 'Méthode non autorisée' }, 405)
  const row = await env.DB.prepare('SELECT rev, status, token, otp, data FROM missions WHERE id = ?').bind(id).first()
  if (!row) return json({ error: 'Mission introuvable' }, 404)
  const isPatient = token.length >= 16 && token === row.token
  const stored = JSON.parse(row.data)
  if (!isPatient && (!who || !visible(stored, row.status))) return json({ error: 'Accès refusé' }, 401)
  const reply = (r) => (isPatient ? view(r, true) : agentView(r))

  if (request.method === 'GET') return json({ mission: reply(row) })

  if (request.method === 'PUT') {
    const body = await request.json().catch(() => null)
    let m = body?.mission
    if (!m || m.id !== id) return json({ error: 'Mission invalide' }, 400)
    if (body.baseRev !== row.rev) return json({ error: 'La mission a été modifiée entre-temps', mission: reply(row) }, 409)
    if (isPatient) {
      // Le patient peut seulement annuler, avant l'achat : seule l'administration confirme un paiement (route /paiement).
      if (m.status !== row.status && !(m.status === 'annulee' && PATIENT_CAN_CANCEL.includes(row.status))) {
        return json({ error: "Le paiement n'a pas encore été confirmé par PHARMA CI", mission: reply(row) }, 403)
      }
      const complementRef = text(m.payment?.complement?.reference, 60)
      const reference = typeof m.payment?.reference === 'string' ? m.payment.reference.trim().slice(0, 60) : stored.payment?.reference
      m.payment = { ...stored.payment, reference, declaredAt: reference && reference !== stored.payment?.reference ? new Date().toISOString() : stored.payment?.declaredAt }
      if (reference !== stored.payment?.reference) delete m.payment.refusedNote
      // Facture supérieure à l'estimation : le patient paie la différence et donne la référence de ce second paiement.
      if (row.status === 'ecart_prix' && complementRef && complementRef !== stored.payment?.complement?.reference) {
        m.payment.complement = { amount: priceGap(stored), reference: complementRef, declaredAt: new Date().toISOString() }
      }
      m.estimate = stored.estimate
      m.invoice = stored.invoice
      if (stored.ownerId) m.ownerId = stored.ownerId
      else delete m.ownerId
    } else {
      if (row.status === 'attente_paiement' && who.role !== 'admin') return json({ error: "Le paiement de cette mission n'est pas encore confirmé" }, 403)
      // Un agent avec un code personnel ne peut prendre qu'une mission libre, pour lui-même, ou suivre les siennes.
      if (personal && (m.agentId ?? stored.agentId) !== who.agentId) return json({ error: "Cette mission n'est pas la vôtre" }, 403)
      if (stored.agentId && m.agentId !== stored.agentId && who.role !== 'admin') return json({ error: 'Mission déjà prise par un autre agent' }, 409)
      // Les informations du patient restent celles qu'il a envoyées (l'agent ne peut pas les changer).
      const kept = {}
      for (const k of PATIENT_FIELDS) if (stored[k] !== undefined) kept[k] = stored[k]
      const { masked: _m, ...rest } = m
      m = { ...rest, ...kept }
      // Une facture supérieure à l'estimation attend le paiement de la différence ; une facture déposée ne change plus.
      if (row.status === 'ecart_prix' || BOUGHT.includes(row.status)) m.invoice = stored.invoice
      if (BOUGHT.includes(m.status) && (row.status === 'ecart_prix' || (!BOUGHT.includes(row.status) && priceGap(m) > 0))) {
        return json({ error: "Le patient n'a pas encore payé la différence entre la facture et l'estimation", mission: reply(row) }, 403)
      }
      // Seul le code donné par le patient permet à un agent de déclarer la mission livrée.
      if (m.status === 'livree' && row.status !== 'livree' && String(body.otp ?? '').trim() !== row.otp) {
        return json({ error: 'Code de livraison incorrect' }, 403)
      }
    }
    const data = JSON.stringify(stripSecrets(m))
    if (data.length > MAX_MISSION_BYTES) return json({ error: 'Mission trop volumineuse (photos)' }, 413)
    const res = await env.DB.prepare('UPDATE missions SET rev = rev + 1, status = ?, data = ?, updated_at = ? WHERE id = ? AND rev = ?')
      .bind(m.status, data, Date.now(), id, row.rev).run()
    if (!res.meta?.changes) {
      const fresh = await env.DB.prepare('SELECT rev, status, token, otp, data FROM missions WHERE id = ?').bind(id).first()
      return json({ error: 'La mission a été modifiée entre-temps', mission: reply(fresh) }, 409)
    }
    return json({ rev: row.rev + 1 })
  }
  return json({ error: 'Méthode non autorisée' }, 405)
}

/* ------------------------------------------------------------------------------------------------
 * Agents enregistrés (même base).
 *
 *  GET    /agents        liste des agents (admin) ; un agent avec un code personnel ne reçoit que son profil
 *  PUT    /agents/:id    { agent } crée ou met à jour un profil (un agent : seulement le sien)
 *  DELETE /agents/:id    retire un agent (administratrice seulement ; son code personnel est aussi désactivé)
 * ---------------------------------------------------------------------------------------------- */
const AGENT_FIELDS = ['name', 'phone', 'zone', 'vehicle', 'available', 'position', 'rating', 'completed', 'earnings', 'photo']

async function handleAgents(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données n'est pas encore activée (liaison D1 « DB »)." }, 503)
  const r = await requireAgent(request, env, json)
  if (r.response) return r.response
  const who = r.who
  await ensureSchema(env.DB)
  const id = decodeURIComponent(url.pathname.split('/')[2] ?? '')

  if (request.method === 'GET' && !id) {
    const { results } = who.role === 'agent'
      ? await env.DB.prepare('SELECT data, updated_at FROM agents WHERE id = ?').bind(who.agentId).all()
      : await env.DB.prepare('SELECT data, updated_at FROM agents ORDER BY created_at').all()
    return json({ agents: results.map((row) => ({ ...JSON.parse(row.data), lastSeen: new Date(row.updated_at).toISOString() })) })
  }
  if (!/^ag-[A-Za-z0-9]{4,40}$/.test(id)) return json({ error: 'Agent invalide' }, 400)

  if (request.method === 'PUT') {
    if (who.role === 'agent' && id !== who.agentId) return json({ error: 'Vous ne pouvez modifier que votre propre profil' }, 403)
    const body = await request.json().catch(() => null)
    const a = body?.agent
    if (!a || a.id !== id || typeof a.name !== 'string' || !a.name.trim()) return json({ error: 'Agent invalide' }, 400)
    const clean = { id }
    for (const k of AGENT_FIELDS) if (a[k] !== undefined) clean[k] = a[k]
    const data = JSON.stringify(clean)
    if (data.length > 20_000) return json({ error: 'Profil trop volumineux' }, 413)
    const now = Date.now()
    await env.DB.prepare('INSERT INTO agents (id, data, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .bind(id, data, now, now).run()
    return json({ ok: true })
  }
  if (request.method === 'DELETE') {
    if (who.role !== 'admin') return json({ error: "Seule l'administration peut retirer un agent" }, 403)
    await env.DB.prepare('DELETE FROM agents WHERE id = ?').bind(id).run()
    await env.DB.prepare('UPDATE codes SET active = 0, revoked_at = ? WHERE agent_id = ? AND active = 1').bind(Date.now(), id).run()
    return json({ ok: true })
  }
  return json({ error: 'Méthode non autorisée' }, 405)
}

/* ------------------------------------------------------------------------------------------------
 * Assureurs partenaires (rubrique « Trouver une assurance »). Lecture publique ; ajout, modification
 * et suppression réservés à l'administratrice (code ADMIN_CODE).
 *
 *  GET    /partners       liste des assureurs et de leurs produits
 *  PUT    /partners/:id   { partner } crée ou met à jour un assureur
 *  DELETE /partners/:id   retire un assureur
 * ---------------------------------------------------------------------------------------------- */
const MAX_PARTNER_BYTES = 60_000

async function handlePartners(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données n'est pas encore activée (liaison D1 « DB »)." }, 503)
  await ensureSchema(env.DB)
  const id = decodeURIComponent(url.pathname.split('/')[2] ?? '')

  if (request.method === 'GET' && !id) {
    const { results } = await env.DB.prepare('SELECT data, updated_at FROM partners ORDER BY created_at').all()
    return json({ partners: results.map((r) => ({ ...JSON.parse(r.data), updatedAt: new Date(r.updated_at).toISOString() })) })
  }
  if (!env.ADMIN_CODE) return json({ error: "Le code administrateur n'est pas encore configuré (secret ADMIN_CODE chez Cloudflare)." }, 503)
  if (await tooManyFailures(request, env)) return json({ error: TOO_MANY }, 429)
  if (!(await isAdmin(request, env))) {
    await recordFailure(request, env)
    return json({ error: 'Code administrateur incorrect' }, 401)
  }
  if (!/^ins-[A-Za-z0-9]{4,40}$/.test(id)) return json({ error: 'Assureur invalide' }, 400)

  if (request.method === 'PUT') {
    const p = (await request.json().catch(() => null))?.partner
    if (!p || p.id !== id || typeof p.name !== 'string' || !p.name.trim() || !Array.isArray(p.products)) return json({ error: 'Assureur invalide' }, 400)
    const { updatedAt: _u, ...rest } = p
    const data = JSON.stringify(rest)
    if (data.length > MAX_PARTNER_BYTES) return json({ error: 'Fiche assureur trop longue' }, 413)
    const now = Date.now()
    await env.DB.prepare('INSERT INTO partners (id, data, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .bind(id, data, now, now).run()
    return json({ ok: true })
  }
  if (request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM partners WHERE id = ?').bind(id).run()
    return json({ ok: true })
  }
  return json({ error: 'Méthode non autorisée' }, 405)
}

/* ------------------------------------------------------------------------------------------------
 * Support PHARMA CI : les clients et les agents contactent le service administratif en cas de souci.
 *
 *  GET    /support          coordonnées du service (téléphone, WhatsApp, e-mail, horaires) : lecture publique
 *  PUT    /support          { contact } modifie ces coordonnées (code ADMIN_CODE)
 *  POST   /tickets          { ticket } nouveau signalement (client ou agent) ; renvoie le secret de suivi
 *  GET    /tickets/:id      suivi d'un signalement par son auteur (en-tête X-Ticket-Token) ou par l'admin
 *  GET    /tickets          liste de tous les signalements (code ADMIN_CODE)
 *  PUT    /tickets/:id      { status, reply } réponse et statut (code ADMIN_CODE)
 *  DELETE /tickets/:id      supprime un signalement (code ADMIN_CODE)
 * ---------------------------------------------------------------------------------------------- */
const TICKET_STATUS = ['nouveau', 'en_cours', 'resolu']
const TICKET_LIMITS = { name: 80, phone: 30, category: 40, subject: 120, message: 3000, missionId: 40, reply: 3000 }

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Signalement tel que renvoyé ; la note interne de l'admin n'est montrée qu'à l'admin. */
function ticketView(row, forAdmin = true) {
  const { adminNote, ...data } = JSON.parse(row.data)
  return { ...data, ...(forAdmin && adminNote ? { adminNote } : {}), id: row.id, status: row.status, createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString() }
}

async function handleSupport(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données n'est pas encore activée (liaison D1 « DB »)." }, 503)
  await ensureSchema(env.DB)
  const [, root, rawId] = url.pathname.split('/')
  const id = decodeURIComponent(rawId ?? '')
  const adminRequired = () =>
    !env.ADMIN_CODE
      ? json({ error: "Le code administrateur n'est pas encore configuré (secret ADMIN_CODE chez Cloudflare)." }, 503)
      : json({ error: 'Code administrateur incorrect' }, 401)

  if (root === 'support') {
    if (request.method === 'GET') {
      const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'support'").first()
      return json({ contact: row ? JSON.parse(row.value) : {} })
    }
    if (request.method === 'PUT') {
      if (!(await isAdmin(request, env))) return adminRequired()
      const c = (await request.json().catch(() => null))?.contact
      if (!c || typeof c !== 'object') return json({ error: 'Coordonnées invalides' }, 400)
      const contact = { phone: text(c.phone, 30), whatsapp: text(c.whatsapp, 30), email: text(c.email, 120), hours: text(c.hours, 200), note: text(c.note, 500) }
      await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('support', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .bind(JSON.stringify(contact), Date.now()).run()
      return json({ ok: true, contact })
    }
    return json({ error: 'Méthode non autorisée' }, 405)
  }

  // /tickets
  if (request.method === 'POST' && !id) {
    const t = (await request.json().catch(() => null))?.ticket
    if (!t || !/^SUP-[A-Z0-9]{4,12}$/.test(t.id ?? '')) return json({ error: 'Signalement invalide' }, 400)
    const from = t.from === 'agent' ? 'agent' : 'client'
    const message = text(t.message, TICKET_LIMITS.message)
    const phone = text(t.phone, TICKET_LIMITS.phone)
    if (message.length < 5) return json({ error: 'Décrivez le problème en quelques mots.' }, 400)
    if (!phone) return json({ error: 'Indiquez un numéro de téléphone pour être rappelé.' }, 400)
    const data = {
      from,
      name: text(t.name, TICKET_LIMITS.name),
      phone,
      category: text(t.category, TICKET_LIMITS.category) || 'autre',
      subject: text(t.subject, TICKET_LIMITS.subject),
      message,
      missionId: text(t.missionId, TICKET_LIMITS.missionId) || undefined,
      agentId: from === 'agent' ? text(t.agentId, 40) || undefined : undefined,
    }
    // Garde-fou contre l'envoi en boucle : 20 signalements ouverts au plus par numéro.
    const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets WHERE status != 'resolu' AND json_extract(data, '$.phone') = ?").bind(phone).first()
    if ((open?.n ?? 0) >= 20) return json({ error: 'Trop de signalements en attente pour ce numéro. Le service vous recontacte.' }, 429)
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
    const now = Date.now()
    try {
      await env.DB.prepare('INSERT INTO tickets (id, status, token, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(t.id, 'nouveau', token, JSON.stringify(data), now, now).run()
    } catch {
      return json({ error: 'Ce signalement existe déjà' }, 409)
    }
    return json({ ok: true, id: t.id, token })
  }

  if (request.method === 'GET' && id) {
    const row = await env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first()
    if (!row) return json({ error: 'Signalement introuvable' }, 404)
    const admin = await isAdmin(request, env)
    if (!admin && (request.headers.get('X-Ticket-Token') ?? '') !== row.token) return json({ error: 'Accès refusé' }, 403)
    return json({ ticket: ticketView(row, admin) })
  }

  if (!(await isAdmin(request, env))) return adminRequired()

  if (request.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM tickets ORDER BY created_at DESC LIMIT 500').all()
    return json({ tickets: results.map((r) => ticketView(r)) })
  }
  if (!id) return json({ error: 'Signalement manquant' }, 400)
  if (request.method === 'PUT') {
    const body = await request.json().catch(() => null)
    const row = await env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first()
    if (!row) return json({ error: 'Signalement introuvable' }, 404)
    const status = TICKET_STATUS.includes(body?.status) ? body.status : row.status
    const data = JSON.parse(row.data)
    if (typeof body?.reply === 'string') {
      data.reply = text(body.reply, TICKET_LIMITS.reply) || undefined
      data.repliedAt = data.reply ? new Date().toISOString() : undefined
    }
    if (typeof body?.adminNote === 'string') data.adminNote = text(body.adminNote, 1000) || undefined
    const now = Date.now()
    await env.DB.prepare('UPDATE tickets SET status = ?, data = ?, updated_at = ? WHERE id = ?').bind(status, JSON.stringify(data), now, id).run()
    return json({ ok: true, ticket: ticketView({ ...row, status, data: JSON.stringify(data), updated_at: now }) })
  }
  if (request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM tickets WHERE id = ?').bind(id).run()
    return json({ ok: true })
  }
  return json({ error: 'Méthode non autorisée' }, 405)
}

/* ------------------------------------------------------------------------------------------------
 * Paiement Wave AVANT l'achat des médicaments.
 *
 *  GET  /payment                    coordonnées Wave du marchand (QR code, lien, nom) : lecture publique
 *  PUT  /payment                    { payment } modifie ces coordonnées (code ADMIN_CODE)
 *  GET  /payments-pending           missions en attente de paiement, avec la référence donnée par le client (ADMIN_CODE),
 *                                   et différences de prix (facture > estimation) déclarées payées
 *  PUT  /missions/:id/paiement      { decision: 'recu' | 'introuvable' | 'rembourse', note? } (ADMIN_CODE)
 *        « recu » : la mission passe « payée » et part chez les agents (différence de prix : l'agent peut livrer) ;
 *        « introuvable » : le client est prévenu ; « rembourse » : mission annulée ou livrée, client remboursé.
 *
 * Le client paie avec le QR code Wave du marchand, puis saisit la référence de sa transaction ; l'administratrice la
 * retrouve dans Wave Business et confirme. Aucune mission n'est proposée aux agents avant cette confirmation.
 * ---------------------------------------------------------------------------------------------- */
const MAX_PAYMENT_BYTES = 400_000

async function handlePayment(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données n'est pas encore activée (liaison D1 « DB »)." }, 503)
  await ensureSchema(env.DB)
  if (url.pathname === '/payment' && request.method === 'GET') {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'payment'").first()
    return json({ payment: row ? JSON.parse(row.value) : {} })
  }
  if (!env.ADMIN_CODE) return json({ error: "Le code administrateur n'est pas encore configuré (secret ADMIN_CODE chez Cloudflare)." }, 503)
  if (await tooManyFailures(request, env)) return json({ error: TOO_MANY }, 429)
  if (!(await isAdmin(request, env))) {
    await recordFailure(request, env)
    return json({ error: 'Code administrateur incorrect' }, 401)
  }

  if (url.pathname === '/payment' && request.method === 'PUT') {
    const p = (await request.json().catch(() => null))?.payment
    if (!p || typeof p !== 'object') return json({ error: 'Coordonnées de paiement invalides' }, 400)
    const qr = typeof p.waveQr === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(p.waveQr) ? p.waveQr : ''
    const link = text(p.waveLink, 300)
    const payment = { waveQr: qr, waveLink: /^https:\/\//.test(link) ? link : '', waveName: text(p.waveName, 80), waveNumber: text(p.waveNumber, 30), note: text(p.note, 500) }
    const value = JSON.stringify(payment)
    if (value.length > MAX_PAYMENT_BYTES) return json({ error: 'Image du QR code trop lourde' }, 413)
    await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('payment', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .bind(value, Date.now()).run()
    return json({ ok: true, payment })
  }

  if (url.pathname === '/payments-pending' && request.method === 'GET') {
    const { results } = await env.DB.prepare("SELECT rev, status, data FROM missions WHERE status = 'attente_paiement' OR (status = 'ecart_prix' AND json_extract(data, '$.payment.complement.reference') IS NOT NULL) ORDER BY created_at DESC LIMIT 200").all()
    return json({ missions: results.map((r) => view(r, false)) })
  }

  const id = decodeURIComponent(url.pathname.split('/')[2] ?? '')
  if (request.method !== 'PUT' || !id) return json({ error: 'Méthode non autorisée' }, 405)
  const body = await request.json().catch(() => null)
  const row = await env.DB.prepare('SELECT rev, status, data FROM missions WHERE id = ?').bind(id).first()
  if (!row) return json({ error: 'Mission introuvable' }, 404)
  const m = JSON.parse(row.data)
  const refund = body?.decision === 'rembourse'
  const complement = row.status === 'ecart_prix' ? m.payment?.complement : undefined
  if (refund ? !['annulee', 'livree'].includes(row.status) || m.payment?.refundedAt : row.status !== 'attente_paiement' && !complement) {
    return json({ error: refund ? 'Cette mission ne peut pas être remboursée (en cours ou déjà remboursée)' : "Cette mission n'attend pas de paiement" }, 409)
  }
  const at = new Date().toISOString()
  let status = row.status
  if (refund) {
    m.payment = { ...m.payment, refundedAt: at }
    m.timeline = [...(m.timeline ?? []), { at, status: 'info', label: 'Remboursement effectué par PHARMA CI' }]
  } else if (body?.decision === 'recu') {
    status = complement ? 'achat_effectue' : 'payee'
    m.status = status
    const paid = { ...(complement ?? m.payment), confirmedAt: at }
    delete paid.refusedNote
    m.payment = complement ? { ...m.payment, complement: paid } : paid
    if (complement) m.priceDecision = 'accepte'
    m.timeline = [...(m.timeline ?? []), { at, status, label: complement
      ? `Différence de ${paid.amount} FCFA reçue et vérifiée par PHARMA CI — livraison possible`
      : `Paiement Wave reçu et vérifié par PHARMA CI (${paid.amount ?? '—'} FCFA) — mission envoyée aux agents` }]
  } else if (body?.decision === 'introuvable') {
    const note = text(body.note, 300) || 'Paiement introuvable dans Wave. Vérifiez la référence de votre transaction ou contactez le support.'
    m.payment = complement ? { ...m.payment, complement: { ...complement, refusedNote: note } } : { ...m.payment, refusedNote: note }
    m.timeline = [...(m.timeline ?? []), { at, status: 'info', label: `Paiement non trouvé : ${note}` }]
  } else return json({ error: 'Décision invalide' }, 400)
  const res = await env.DB.prepare('UPDATE missions SET rev = rev + 1, status = ?, data = ?, updated_at = ? WHERE id = ? AND rev = ?')
    .bind(status, JSON.stringify(m), Date.now(), id, row.rev).run()
  if (!res.meta?.changes) return json({ error: 'La mission a été modifiée entre-temps, réessayez' }, 409)
  return json({ ok: true, rev: row.rev + 1 })
}

/* ------------------------------------------------------------------------------------------------
 * Comptes de connexion : chacun se connecte avec son numéro de téléphone ivoirien et son mot de passe.
 *
 *  POST /auth/register  { name, phone, password }            crée un compte patient → { token, user }
 *  POST /auth/activate  { kind: 'agent' | 'admin', code, name, phone, password }
 *                        agent : code personnel remis par l'administration (Admin → Agents), utilisable une seule fois ;
 *                        admin : code ADMIN_CODE (sert aussi à retrouver l'accès si l'administratrice oublie son mot de passe)
 *  POST /auth/login     { phone, password }                   → { token, user }
 *  GET  /auth/me        (Authorization: Bearer <token>)       → { user }
 *  PUT  /auth/me        { name?, profile? }                   met à jour le nom et l'adresse du compte
 *  PUT  /auth/password  { current, password }                 change le mot de passe (les autres appareils sont déconnectés)
 *  POST /auth/logout                                           ferme la session de cet appareil
 *  GET  /auth/missions                                         commandes du patient connecté (pour les retrouver sur un autre téléphone)
 *
 *  GET  /users          liste des comptes — administration
 *  PUT  /users/:id      { active?: boolean, resetPassword?: true } désactive / réactive un compte ou donne un mot de passe
 *                        provisoire (montré une seule fois) — administration
 *  POST /users          { role: 'agent' | 'admin', name, phone } l'administration crée le compte d'un agent (ou d'une autre
 *                        personne de l'administration) → { user, temporaryPassword } (montré une seule fois)
 *  POST /users/logout-all  déconnecte tous les comptes sur tous les téléphones (sauf la session qui le demande) — administration
 *  DELETE /users/:id    supprime un compte (et ses avis ; un agent perd aussi son accès) — administration, pas son propre compte
 *  POST /users/purge    { essais?: boolean, comptes?: false } supprime tous les comptes patients et agents (les comptes administration restent) ;
 *                        avec essais : supprime aussi toutes les commandes et tous les signalements au support — administration
 *
 * La session (« pcs_… ») s'envoie aussi à la place d'un code dans X-Agent-Code / X-Admin-Code : les écrans
 * Agent et Admin existants fonctionnent sans autre changement. Mots de passe : PBKDF2-SHA256, 100 000 tours.
 * ---------------------------------------------------------------------------------------------- */
const SESSION_DAYS = 180
const PASSWORD_MIN = 6
const REGISTER_PER_IP_HOUR = 5
const PBKDF2_ROUNDS = 100_000

const isSessionToken = (v) => typeof v === 'string' && /^pcs_[A-Za-z0-9_-]{30,80}$/.test(v)

function bearerToken(request) {
  const h = request.headers.get('Authorization') ?? ''
  const t = h.startsWith('Bearer ') ? h.slice(7).trim() : ''
  return isSessionToken(t) ? t : ''
}

/** Numéro ivoirien (10 chiffres) sans espaces ni indicatif, ou '' s'il n'est pas valide. */
function normalizePhone(input) {
  let d = String(input ?? '').replace(/[^\d+]/g, '')
  if (d.startsWith('+225')) d = d.slice(4)
  else if (d.startsWith('00225')) d = d.slice(5)
  else if (d.startsWith('225') && d.length === 13) d = d.slice(3)
  return /^(01|05|07|21|25|27)\d{8}$/.test(d) ? d : ''
}

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

async function pbkdf2(password, salt, rounds) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256))
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `pbkdf2$${PBKDF2_ROUNDS}$${b64u(salt)}$${b64u(await pbkdf2(password, salt, PBKDF2_ROUNDS))}`
}

async function checkPassword(password, stored) {
  const [kind, rounds, salt, hash] = String(stored ?? '').split('$')
  if (kind !== 'pbkdf2' || !salt || !hash) return false
  const got = b64u(await pbkdf2(password, fromB64u(salt), Number(rounds)))
  // Comparaison à durée constante.
  let diff = got.length ^ hash.length
  for (let i = 0; i < Math.min(got.length, hash.length); i++) diff |= got.charCodeAt(i) ^ hash.charCodeAt(i)
  return diff === 0
}

function userView(row) {
  const profile = row.profile ? JSON.parse(row.profile) : {}
  return {
    id: row.id, name: row.name, phone: row.phone, role: row.role, ...(row.agent_id ? { agentId: row.agent_id } : {}),
    active: !!row.active, profile, createdAt: new Date(row.created_at).toISOString(),
  }
}

/** Compte derrière une session valide (null si expirée, compte désactivé ou code agent retiré par l'administration). */
async function sessionUser(env, token) {
  if (!env.DB || !isSessionToken(token)) return null
  await ensureSchema(env.DB)
  const row = await env.DB.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1')
    .bind(await sha256(token), Date.now()).first()
  if (!row) return null
  if (row.role === 'agent') {
    const code = await env.DB.prepare('SELECT active FROM codes WHERE agent_id = ?').bind(row.agent_id).first()
    if (!code?.active) return null
  }
  return userView(row)
}

async function openSession(env, userId) {
  const token = `pcs_${b64u(crypto.getRandomValues(new Uint8Array(32)))}`
  const now = Date.now()
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), userId, now, now + SESSION_DAYS * 86_400_000).run()
  // Ménage : sessions expirées.
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run()
  return token
}

function readCredentials(body) {
  const phone = normalizePhone(body?.phone)
  const password = typeof body?.password === 'string' ? body.password : ''
  const name = text(body?.name, 80)
  if (!phone) return { error: 'Numéro de téléphone invalide : 10 chiffres commençant par 01, 05, 07, 21, 25 ou 27.' }
  if (password.length < PASSWORD_MIN) return { error: `Le mot de passe doit contenir au moins ${PASSWORD_MIN} caractères.` }
  if (password.length > 200) return { error: 'Mot de passe trop long.' }
  return { phone, password, name }
}

const PHONE_TAKEN = 'Ce numéro a déjà un compte PHARMA CI. Connectez-vous (ou « Mot de passe oublié ? »).'

async function handleAuth(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données n'est pas encore activée (liaison D1 « DB »)." }, 503)
  await ensureSchema(env.DB)
  const action = url.pathname.split('/')[2] ?? ''
  const method = request.method
  const now = Date.now()

  if (method === 'POST' && action === 'register') {
    if ((await hit(env.DB, `compte:${clientIp(request)}`, 3600_000)) > REGISTER_PER_IP_HOUR) {
      return json({ error: 'Trop de comptes créés depuis cet appareil. Réessayez dans une heure.' }, 429)
    }
    const c = readCredentials(await request.json().catch(() => null))
    if (c.error) return json({ error: c.error }, 400)
    if (c.name.length < 2) return json({ error: 'Indiquez votre nom.' }, 400)
    const id = `us-${randomCode().toLowerCase()}`
    const res = await env.DB.prepare("INSERT OR IGNORE INTO users (id, phone, name, role, pass, profile, active, created_at, updated_at) VALUES (?, ?, ?, 'patient', ?, '{}', 1, ?, ?)")
      .bind(id, c.phone, c.name, await hashPassword(c.password), now, now).run()
    if (!res.meta?.changes) return json({ error: PHONE_TAKEN }, 409)
    const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first()
    return json({ token: await openSession(env, id), user: userView(row) })
  }

  if (method === 'POST' && action === 'activate') {
    if (await tooManyFailures(request, env)) return json({ error: TOO_MANY }, 429)
    const body = await request.json().catch(() => null)
    const c = readCredentials(body)
    if (c.error) return json({ error: c.error }, 400)
    const code = text(body?.code, 100)
    const kind = body?.kind === 'admin' ? 'admin' : 'agent'
    let agent = null
    if (kind === 'admin') {
      if (!env.ADMIN_CODE) return json({ error: "Le code administrateur n'est pas encore configuré (secret ADMIN_CODE chez Cloudflare)." }, 503)
      if (code !== env.ADMIN_CODE) {
        await recordFailure(request, env)
        return json({ error: 'Code administrateur incorrect' }, 401)
      }
    } else {
      agent = await env.DB.prepare('SELECT agent_id, name FROM codes WHERE code_hash = ? AND active = 1').bind(await sha256(code)).first()
      if (!agent) {
        await recordFailure(request, env)
        return json({ error: "Code d'activation incorrect, déjà utilisé ou désactivé. Demandez un nouveau code à l'administration PHARMA CI." }, 401)
      }
    }
    const pass = await hashPassword(c.password)
    const existing = await env.DB.prepare('SELECT * FROM users WHERE phone = ?').bind(c.phone).first()
    let id = existing?.id
    if (existing) {
      // Un compte existe déjà pour ce numéro (par ex. compte patient) : il devient agent / administrateur.
      // Pour un agent, il faut le mot de passe de ce compte ; le code ADMIN_CODE permet aussi de redéfinir le mot de passe.
      if (kind === 'agent' && !(await checkPassword(c.password, existing.pass))) {
        await recordFailure(request, env)
        return json({ error: 'Ce numéro a déjà un compte : saisissez le mot de passe de ce compte pour le transformer en compte agent.' }, 409)
      }
      if (kind === 'agent' && existing.role === 'admin') return json({ error: 'Ce numéro est celui d’un compte administrateur.' }, 409)
      await env.DB.prepare('UPDATE users SET role = ?, agent_id = ?, name = ?, pass = ?, active = 1, updated_at = ? WHERE id = ?')
        .bind(kind, agent?.agent_id ?? null, c.name || existing.name, pass, now, id).run()
      if (kind === 'admin') await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run()
    } else {
      id = `us-${randomCode().toLowerCase()}`
      await env.DB.prepare("INSERT INTO users (id, phone, name, role, agent_id, pass, profile, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '{}', 1, ?, ?)")
        .bind(id, c.phone, c.name || agent?.name || 'Administration', kind, agent?.agent_id ?? null, pass, now, now).run()
    }
    // Le code d'activation d'un agent ne sert qu'une fois (l'agent reste actif tant que l'administration ne le retire pas).
    if (agent) await env.DB.prepare('UPDATE codes SET code_hash = ? WHERE agent_id = ?').bind(await sha256(`utilise:${crypto.randomUUID()}`), agent.agent_id).run()
    const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first()
    return json({ token: await openSession(env, id), user: userView(row) })
  }

  if (method === 'POST' && action === 'login') {
    if (await tooManyFailures(request, env)) return json({ error: TOO_MANY }, 429)
    const body = await request.json().catch(() => null)
    const phone = normalizePhone(body?.phone)
    const password = typeof body?.password === 'string' ? body.password : ''
    const row = phone ? await env.DB.prepare('SELECT * FROM users WHERE phone = ?').bind(phone).first() : null
    if (!row || !(await checkPassword(password, row.pass))) {
      await recordFailure(request, env)
      return json({ error: 'Numéro ou mot de passe incorrect.' }, 401)
    }
    if (!row.active) return json({ error: 'Ce compte a été désactivé. Contactez le support PHARMA CI.' }, 403)
    if (row.role === 'agent') {
      const code = await env.DB.prepare('SELECT active FROM codes WHERE agent_id = ?').bind(row.agent_id).first()
      if (!code?.active) return json({ error: "Votre accès agent a été retiré par l'administration PHARMA CI." }, 403)
    }
    return json({ token: await openSession(env, row.id), user: userView(row) })
  }

  // Les autres actions demandent une session.
  const token = bearerToken(request)
  const user = token ? await sessionUser(env, token) : null
  if (!user) return json({ error: 'Session expirée : reconnectez-vous.' }, 401)

  if (action === 'me' && method === 'GET') return json({ user })
  if (action === 'me' && method === 'PUT') {
    const body = await request.json().catch(() => null)
    const name = text(body?.name, 80) || user.name
    const p = body?.profile && typeof body.profile === 'object' ? body.profile : user.profile
    const profile = { address: text(p.address, 300), commune: text(p.commune, 80) }
    await env.DB.prepare('UPDATE users SET name = ?, profile = ?, updated_at = ? WHERE id = ?').bind(name, JSON.stringify(profile), now, user.id).run()
    return json({ user: { ...user, name, profile } })
  }
  if (action === 'password' && method === 'PUT') {
    const body = await request.json().catch(() => null)
    const row = await env.DB.prepare('SELECT pass FROM users WHERE id = ?').bind(user.id).first()
    if (!(await checkPassword(typeof body?.current === 'string' ? body.current : '', row.pass))) {
      await recordFailure(request, env)
      return json({ error: 'Mot de passe actuel incorrect.' }, 401)
    }
    const next = typeof body?.password === 'string' ? body.password : ''
    if (next.length < PASSWORD_MIN || next.length > 200) return json({ error: `Le mot de passe doit contenir au moins ${PASSWORD_MIN} caractères.` }, 400)
    await env.DB.prepare('UPDATE users SET pass = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(next), now, user.id).run()
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, await sha256(token)).run()
    return json({ ok: true })
  }
  if (action === 'logout' && method === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
    return json({ ok: true })
  }
  if (action === 'missions' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT rev, status, token, otp, data FROM missions WHERE json_extract(data, \'$.ownerId\') = ? ORDER BY created_at DESC LIMIT 100').bind(user.id).all()
    return json({ missions: results.map((r) => ({ ...view(r, true), token: r.token })) })
  }
  return json({ error: 'Méthode non autorisée' }, 405)
}

async function handleUsers(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données n'est pas encore activée (liaison D1 « DB »)." }, 503)
  if (await tooManyFailures(request, env)) return json({ error: TOO_MANY }, 429)
  if (!(await isAdmin(request, env))) {
    if (request.headers.get('X-Admin-Code')) await recordFailure(request, env)
    return json({ error: 'Réservé à l’administration' }, 401)
  }
  await ensureSchema(env.DB)
  const id = decodeURIComponent(url.pathname.split('/')[2] ?? '')
  /** Supprime des comptes : sessions, avis, et pour un agent son accès (codes) et sa fiche (agents). */
  const removeUsers = async (rows) => {
    for (const u of rows) {
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id).run()
      await env.DB.prepare('DELETE FROM reviews WHERE user_id = ?').bind(u.id).run()
      if (u.agent_id) {
        await env.DB.prepare('DELETE FROM codes WHERE agent_id = ?').bind(u.agent_id).run()
        await env.DB.prepare('DELETE FROM agents WHERE id = ?').bind(u.agent_id).run()
      }
      await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(u.id).run()
    }
  }
  const caller = await (async () => {
    const own = request.headers.get('X-Admin-Code') ?? ''
    return isSessionToken(own) ? await sessionUser(env, own) : null
  })()
  if (request.method === 'POST' && id === 'purge') {
    const body = await request.json().catch(() => null)
    // { comptes: false, essais: true } : seulement les commandes et signalements (les comptes restent).
    const withAccounts = body?.comptes !== false
    const { results } = withAccounts ? await env.DB.prepare("SELECT id, agent_id FROM users WHERE role != 'admin'").all() : { results: [] }
    await removeUsers(results)
    // Agents créés avant les comptes (anciens codes, fiches sans compte) : retirés aussi.
    const codes = withAccounts ? await env.DB.prepare('DELETE FROM codes').run() : { meta: { changes: 0 } }
    if (withAccounts) await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('commun_ferme', '1', ?) ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at").bind(Date.now()).run()
    const agents = withAccounts ? await env.DB.prepare('DELETE FROM agents').run() : { meta: { changes: 0 } }
    let missions = 0
    let tickets = 0
    if (body?.essais) {
      missions = (await env.DB.prepare('DELETE FROM missions').run()).meta?.changes ?? 0
      tickets = (await env.DB.prepare('DELETE FROM tickets').run()).meta?.changes ?? 0
      const at = new Date().toISOString()
      await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('missions_effacees', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(at, Date.now()).run()
    }
    return json({ ok: true, comptes: results.length, agents: results.filter((u) => u.agent_id).length + Math.max(codes.meta?.changes ?? 0, agents.meta?.changes ?? 0), missions, tickets })
  }
  if (request.method === 'DELETE' && id) {
    const row = await env.DB.prepare('SELECT id, agent_id FROM users WHERE id = ?').bind(id).first()
    if (!row) return json({ error: 'Compte introuvable' }, 404)
    if (caller?.id === id) return json({ error: 'Vous ne pouvez pas supprimer votre propre compte.' }, 400)
    await removeUsers([row])
    return json({ ok: true })
  }
  if (request.method === 'POST' && id === 'logout-all') {
    // Tout le monde est déconnecté ; la session de l'administratrice qui appuie sur le bouton reste ouverte.
    const own = request.headers.get('X-Admin-Code') ?? ''
    const keep = isSessionToken(own) ? await sha256(own) : ''
    const res = await env.DB.prepare('DELETE FROM sessions WHERE token_hash != ?').bind(keep).run()
    return json({ ok: true, closed: res.meta?.changes ?? 0 })
  }
  if (request.method === 'POST' && !id) {
    const body = await request.json().catch(() => null)
    const role = body?.role === 'admin' ? 'admin' : 'agent'
    const phone = normalizePhone(body?.phone)
    const name = text(body?.name, 80)
    if (name.length < 2) return json({ error: 'Indiquez le nom de la personne.' }, 400)
    if (!phone) return json({ error: 'Numéro de téléphone invalide : 10 chiffres commençant par 01, 05, 07, 21, 25 ou 27.' }, 400)
    const now = Date.now()
    const temporary = randomCode().slice(0, 8)
    const pass = await hashPassword(temporary)
    let agentId = null
    if (role === 'agent') {
      // Fiche d'accès de l'agent (table codes) : le retirer dans Admin → Agents coupe son accès.
      agentId = `ag-${randomCode().toLowerCase()}`
      await env.DB.prepare('INSERT INTO codes (agent_id, name, code_hash, active, created_at) VALUES (?, ?, ?, 1, ?)')
        .bind(agentId, name, await sha256(`compte:${crypto.randomUUID()}`), now).run()
    }
    const existing = await env.DB.prepare('SELECT id FROM users WHERE phone = ?').bind(phone).first()
    let userId = existing?.id
    if (existing) {
      // Ce numéro a déjà un compte (par ex. patient) : il devient agent / administration, avec un mot de passe provisoire.
      await env.DB.prepare('UPDATE users SET role = ?, agent_id = ?, name = ?, pass = ?, active = 1, updated_at = ? WHERE id = ?')
        .bind(role, agentId, name, pass, now, userId).run()
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run()
    } else {
      userId = `us-${randomCode().toLowerCase()}`
      await env.DB.prepare("INSERT INTO users (id, phone, name, role, agent_id, pass, profile, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '{}', 1, ?, ?)")
        .bind(userId, phone, name, role, agentId, pass, now, now).run()
    }
    const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first()
    return json({ user: userView(row), temporaryPassword: temporary })
  }
  if (request.method === 'GET' && !id) {
    const { results } = await env.DB.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 1000').all()
    return json({ users: results.map(userView) })
  }
  if (request.method === 'PUT' && id) {
    const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first()
    if (!row) return json({ error: 'Compte introuvable' }, 404)
    const body = await request.json().catch(() => null)
    const now = Date.now()
    let temporary
    if (typeof body?.active === 'boolean') {
      await env.DB.prepare('UPDATE users SET active = ?, updated_at = ? WHERE id = ?').bind(body.active ? 1 : 0, now, id).run()
      if (!body.active) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run()
    }
    if (body?.resetPassword) {
      temporary = randomCode().slice(0, 8)
      await env.DB.prepare('UPDATE users SET pass = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(temporary), now, id).run()
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run()
    }
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first()
    return json({ user: userView(fresh), ...(temporary ? { temporaryPassword: temporary } : {}) })
  }
  return json({ error: 'Méthode non autorisée' }, 405)
}

/* ------------------------------------------------------------------------------------------------
 * Avis et notes des clients sur les pharmacies.
 *
 * Seul un client connecté (compte patient, voir handleAuth) peut noter une pharmacie : une note de 1 à 5 étoiles et un
 * commentaire facultatif. Un seul avis par compte et par pharmacie (le renvoyer le modifie). L'avis est publié tout de
 * suite ; l'administration peut le masquer, le republier ou le supprimer (Admin → Avis). Les visiteurs peuvent signaler
 * un avis abusif : il remonte en tête de la liste de l'administration. Le numéro de téléphone de l'auteur n'est jamais
 * montré au public (seulement son prénom et l'initiale de son nom).
 *
 *  GET    /reviews/summary            notes moyennes de toutes les pharmacies { ratings: { <pharmacyId>: [moyenne, nombre] } }
 *  GET    /reviews?pharmacy=<id>      avis publiés d'une pharmacie (+ « mine » : l'avis du client connecté, même masqué)
 *  POST   /reviews                    { pharmacyId, rating, comment } publie ou modifie son avis — client connecté
 *  DELETE /reviews/:id                retire un avis — son auteur ou l'administration
 *  POST   /reviews/:id/report         signale un avis abusif (une fois par appareil / compte)
 *  GET    /reviews?all=1              tous les avis, signalés d'abord — administration
 *  PUT    /reviews/:id                { status: 'publie' | 'masque' } — administration
 * ---------------------------------------------------------------------------------------------- */
const REVIEW_STATUS = ['publie', 'masque']
const REVIEW_COMMENT_MAX = 600
const REVIEWS_PER_USER_HOUR = 20
const REPORTS_PER_IP_HOUR = 20

/** « Awa Koné » → « Awa K. » : l'avis reste personnel sans exposer l'identité complète du client. */
function publicAuthor(name) {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'Client PHARMA CI'
  const first = parts[0].slice(0, 30)
  return parts.length > 1 ? `${first} ${parts[parts.length - 1][0].toUpperCase()}.` : first
}

function reviewView(row, forAdmin = false) {
  return {
    id: row.id, pharmacyId: row.pharmacy_id, author: row.author, rating: row.rating, comment: row.comment, status: row.status,
    createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
    ...(forAdmin ? { userId: row.user_id, reports: row.reports } : {}),
  }
}

async function handleReviews(request, env, url, json) {
  if (!env.DB) return json({ error: "La base de données n'est pas encore activée (liaison D1 « DB »)." }, 503)
  await ensureSchema(env.DB)
  const [, , rawId, sub] = url.pathname.split('/')
  const id = decodeURIComponent(rawId ?? '')
  const method = request.method
  const now = Date.now()
  const adminDenied = async () => {
    if (await tooManyFailures(request, env)) return json({ error: TOO_MANY }, 429)
    if (await isAdmin(request, env)) return null
    if (request.headers.get('X-Admin-Code')) await recordFailure(request, env)
    return json({ error: 'Réservé à l’administration' }, 401)
  }

  // Notes moyennes, pour les étoiles de l'annuaire (lecture publique, mise en cache 5 minutes).
  if (method === 'GET' && id === 'summary') {
    const { results } = await env.DB.prepare("SELECT pharmacy_id, AVG(rating) AS avg, COUNT(*) AS n FROM reviews WHERE status = 'publie' GROUP BY pharmacy_id").all()
    const ratings = {}
    for (const r of results) ratings[r.pharmacy_id] = [Math.round(r.avg * 10) / 10, r.n]
    const res = json({ ratings })
    res.headers.set('Cache-Control', 'public, max-age=300')
    return res
  }

  if (method === 'GET' && !id) {
    if (url.searchParams.has('all')) {
      const denied = await adminDenied()
      if (denied) return denied
      const { results } = await env.DB.prepare('SELECT * FROM reviews ORDER BY (reports > 0 AND status = \'publie\') DESC, updated_at DESC LIMIT 2000').all()
      return json({ reviews: results.map((r) => reviewView(r, true)) })
    }
    const pharmacyId = text(url.searchParams.get('pharmacy'), 120)
    if (!pharmacyId) return json({ error: 'Pharmacie manquante' }, 400)
    const stats = await env.DB.prepare("SELECT AVG(rating) AS avg, COUNT(*) AS n FROM reviews WHERE pharmacy_id = ? AND status = 'publie'").bind(pharmacyId).first()
    const dist = await env.DB.prepare("SELECT rating, COUNT(*) AS n FROM reviews WHERE pharmacy_id = ? AND status = 'publie' GROUP BY rating").bind(pharmacyId).all()
    const { results } = await env.DB.prepare("SELECT * FROM reviews WHERE pharmacy_id = ? AND status = 'publie' ORDER BY updated_at DESC LIMIT 100").bind(pharmacyId).all()
    const user = await sessionUser(env, bearerToken(request))
    const mine = user ? await env.DB.prepare('SELECT * FROM reviews WHERE pharmacy_id = ? AND user_id = ?').bind(pharmacyId, user.id).first() : null
    const counts = [0, 0, 0, 0, 0]
    for (const r of dist.results) if (r.rating >= 1 && r.rating <= 5) counts[r.rating - 1] = r.n
    return json({
      summary: { average: stats?.n ? Math.round(stats.avg * 10) / 10 : 0, count: stats?.n ?? 0, counts },
      reviews: results.map((r) => reviewView(r)),
      ...(mine ? { mine: reviewView(mine) } : {}),
    })
  }

  if (method === 'POST' && !id) {
    const user = await sessionUser(env, bearerToken(request))
    if (!user) return json({ error: 'Connectez-vous à votre compte PHARMA CI pour donner votre avis.' }, 401)
    if (user.role !== 'patient') return json({ error: 'Seuls les comptes clients peuvent noter une pharmacie.' }, 403)
    if ((await hit(env.DB, `avis:${user.id}`, 3600_000)) > REVIEWS_PER_USER_HOUR) return json({ error: 'Trop d’avis envoyés. Réessayez dans une heure.' }, 429)
    const body = await request.json().catch(() => null)
    const pharmacyId = text(body?.pharmacyId, 120)
    const rating = Number(body?.rating)
    const comment = text(body?.comment, REVIEW_COMMENT_MAX)
    if (!pharmacyId || !/^[A-Za-z0-9_.:-]+$/.test(pharmacyId)) return json({ error: 'Pharmacie invalide' }, 400)
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return json({ error: 'Choisissez une note de 1 à 5 étoiles.' }, 400)
    const existing = await env.DB.prepare('SELECT * FROM reviews WHERE pharmacy_id = ? AND user_id = ?').bind(pharmacyId, user.id).first()
    if (existing) {
      // Un avis masqué par l'administration reste masqué quand son auteur le modifie.
      await env.DB.prepare("UPDATE reviews SET rating = ?, comment = ?, author = ?, reports = 0, reported_by = '[]', updated_at = ? WHERE id = ?")
        .bind(rating, comment, publicAuthor(user.name), now, existing.id).run()
    } else {
      await env.DB.prepare("INSERT INTO reviews (id, pharmacy_id, user_id, author, rating, comment, status, reports, reported_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'publie', 0, '[]', ?, ?)")
        .bind(`av-${randomCode().toLowerCase()}`, pharmacyId, user.id, publicAuthor(user.name), rating, comment, now, now).run()
    }
    const row = await env.DB.prepare('SELECT * FROM reviews WHERE pharmacy_id = ? AND user_id = ?').bind(pharmacyId, user.id).first()
    return json({ review: reviewView(row) })
  }

  if (!/^av-[a-z0-9]{4,40}$/.test(id)) return json({ error: 'Avis introuvable' }, 404)
  const row = await env.DB.prepare('SELECT * FROM reviews WHERE id = ?').bind(id).first()
  if (!row) return json({ error: 'Avis introuvable' }, 404)

  if (method === 'POST' && sub === 'report') {
    if ((await hit(env.DB, `signal-avis:${clientIp(request)}`, 3600_000)) > REPORTS_PER_IP_HOUR) return json({ error: 'Trop de signalements. Réessayez plus tard.' }, 429)
    const user = await sessionUser(env, bearerToken(request))
    const who = user ? `u:${user.id}` : `ip:${await sha256(clientIp(request))}`.slice(0, 40)
    const by = JSON.parse(row.reported_by || '[]')
    if (!by.includes(who)) {
      by.push(who)
      await env.DB.prepare('UPDATE reviews SET reports = ?, reported_by = ? WHERE id = ?').bind(by.length, JSON.stringify(by.slice(-50)), id).run()
    }
    return json({ ok: true })
  }

  if (method === 'DELETE' && !sub) {
    const user = await sessionUser(env, bearerToken(request))
    if (!(user && user.id === row.user_id)) {
      const denied = await adminDenied()
      if (denied) return denied
    }
    await env.DB.prepare('DELETE FROM reviews WHERE id = ?').bind(id).run()
    return json({ ok: true })
  }

  if (method === 'PUT' && !sub) {
    const denied = await adminDenied()
    if (denied) return denied
    const status = (await request.json().catch(() => null))?.status
    if (!REVIEW_STATUS.includes(status)) return json({ error: 'Statut invalide' }, 400)
    // Republier un avis signalé vaut « vérifié » : les signalements sont remis à zéro.
    await env.DB.prepare("UPDATE reviews SET status = ?, reports = CASE WHEN ? = 'publie' THEN 0 ELSE reports END, reported_by = CASE WHEN ? = 'publie' THEN '[]' ELSE reported_by END WHERE id = ?")
      .bind(status, status, status, id).run()
    const fresh = await env.DB.prepare('SELECT * FROM reviews WHERE id = ?').bind(id).first()
    return json({ review: reviewView(fresh, true) })
  }
  return json({ error: 'Méthode non autorisée' }, 405)
}
