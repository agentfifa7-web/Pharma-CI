// Service worker PHARMA CI : rend l'application installable et utilisable hors connexion.
// - Pages et données (/data/*.json) : réseau d'abord, copie en cache si pas de connexion
//   ou si le réseau est trop lent (au-delà de SLOW_MS, la copie en cache est servie et le réseau la remplace en arrière-plan).
// - Fichiers de l'application (/assets/*, noms versionnés) : cache d'abord, tous préchargés à l'installation.
// - Liste des pharmacies (data/pharmacies.json) : enregistrée dès l'installation, pour voir les gardes sans internet
//   même si l'application n'a été ouverte qu'une fois. Les données sont gardées d'une version du site à l'autre.
// - Tuiles de la carte OpenStreetMap déjà affichées : gardées (au plus MAX_TILES) pour la carte hors connexion.
//   Rien n'est téléchargé à l'avance (règles d'utilisation d'OpenStreetMap).
// Ce fichier est un modèle : vite.config.ts y injecte la liste des fichiers construits.
const PRECACHE = __PRECACHE__
const CACHE = `pharma-ci-${PRECACHE.version}`
const SCOPE = new URL(self.registration.scope).pathname
const SLOW_MS = 4000
const DATA_CACHE = 'pharma-ci-data'
const TILE_CACHE = 'pharma-ci-tiles'
const TILE_HOST = 'tile.openstreetmap.org'
const MAX_TILES = 600
const OFFLINE_DATA = ['data/pharmacies.json']

self.addEventListener('install', (event) => {
  event.waitUntil(Promise.all([
    caches.open(CACHE).then((c) => c.addAll([SCOPE, ...PRECACHE.files.map((f) => SCOPE + f)])),
    // Garde hors connexion : on n'attend pas (et on n'échoue pas) si le réseau est mauvais.
    caches.open(DATA_CACHE).then((c) => Promise.all(OFFLINE_DATA.map(async (f) => {
      if (!(await c.match(SCOPE + f, { ignoreVary: true }))) await c.add(SCOPE + f).catch(() => {})
    }))),
  ]))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== DATA_CACHE && k !== TILE_CACHE).map((k) => caches.delete(k)))),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET') return

  if (url.hostname === TILE_HOST) {
    event.respondWith(tile(req))
    return
  }
  if (url.origin !== self.location.origin) return

  if (url.pathname.startsWith(`${SCOPE}assets/`)) {
    event.respondWith(
      caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => save(req, res))),
    )
    return
  }

  const fallback = async () => (await caches.match(req, { ignoreVary: true })) || (req.mode === 'navigate' ? caches.match(SCOPE, { ignoreVary: true }) : undefined)
  const network = fetch(req).then((res) => save(req, res))
  event.waitUntil(network.catch(() => {}))
  event.respondWith(
    new Promise((resolve) => {
      let done = false
      const finish = (res) => { if (!done && res) { done = true; resolve(res) } }
      // Réseau lent : on sert la copie en cache (si elle existe) sans attendre.
      const timer = setTimeout(() => fallback().then(finish), SLOW_MS)
      network
        .then((res) => { clearTimeout(timer); finish(res) })
        .catch(async () => { clearTimeout(timer); finish((await fallback()) || Response.error()) })
    }),
  )
})

function save(req, res) {
  if (res.ok) {
    const copy = res.clone()
    const name = new URL(req.url).pathname.startsWith(`${SCOPE}data/`) ? DATA_CACHE : CACHE
    caches.open(name).then((c) => c.put(req, copy))
  }
  return res
}

// Tuile de carte : copie gardée d'abord (rapide, marche sans internet), sinon réseau.
async function tile(req) {
  const cache = await caches.open(TILE_CACHE)
  const hit = await cache.match(req, { ignoreVary: true })
  if (hit) return hit
  try {
    const res = await fetch(req)
    if (res.ok) {
      await cache.put(req, res.clone())
      trimTiles(cache)
    }
    return res
  } catch {
    return Response.error()
  }
}

let trimming = false
async function trimTiles(cache) {
  if (trimming) return
  trimming = true
  try {
    const keys = await cache.keys()
    // Les plus anciennes d'abord (ordre d'ajout).
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await cache.delete(k)
  } finally {
    trimming = false
  }
}

// Toucher une notification (rappel de traitement, commande prête…) ouvre la bonne page de l'application.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const win = list.find((c) => c.url.startsWith(self.registration.scope))
      if (!win) return self.clients.openWindow(url)
      await win.focus()
      if (win.url !== url && 'navigate' in win) await win.navigate(url).catch(() => {})
    }),
  )
})
