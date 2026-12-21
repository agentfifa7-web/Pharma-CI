// Référencement (Google) et aperçus de partage (WhatsApp, Facebook) — lancé après « vite build ».
//
// GitHub Pages ne sait servir que des fichiers : sans ce script, un lien direct comme
// https://www.pharma-ci.org/garde renvoie une erreur 404 (la page s'affiche quand même grâce à 404.html,
// mais Google ne l'indexe pas) et toutes les pages portent le même titre « PHARMA CI ».
//
// Ce script écrit, dans dist/, une copie de index.html par adresse publique (pages du menu, chaque
// pharmacie, chaque médicament, chaque article) avec son titre, sa description, son adresse canonique,
// ses balises d'aperçu (Open Graph) et, pour les pharmacies, une fiche structurée (schema.org).
// Il écrit aussi sitemap.xml, robots.txt et un 404.html marqué « ne pas indexer ».
//
// Usage : node scripts/seo/prerender.mjs [dist]
//   Adresse du site : variable SITE_URL, sinon public/CNAME (https://<domaine>), sinon https://www.pharma-ci.org
//   Préfixe (site publié dans un sous-dossier) : variable BASE_PATH, ex. /Pharma-CI/ (par défaut /)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIST = process.argv[2] ?? join(ROOT, 'dist')
const cname = existsSync(join(ROOT, 'public/CNAME')) ? readFileSync(join(ROOT, 'public/CNAME'), 'utf8').trim() : ''
const BASE = ('/' + (process.env.BASE_PATH ?? '/').replace(/^\/+|\/+$/g, '') + '/').replace('//', '/')
const ORIGIN = (process.env.SITE_URL || (cname ? `https://${cname}` : 'https://www.pharma-ci.org')).replace(/\/+$/, '')
const SITE = ORIGIN + BASE.replace(/\/$/, '')

const PAGES = JSON.parse(readFileSync(join(ROOT, 'src/data/seo-pages.json'), 'utf8'))
const readData = (f) => JSON.parse(readFileSync(join(DIST, 'data', f), 'utf8'))

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s)
const fullTitle = (t) => (t ? `${t} · PHARMA CI` : PAGES['/'][0])
const url = (path) => SITE + (path === '/' ? '/' : encodeURI(path))
const price = (n) => new Intl.NumberFormat('fr-FR').format(n).replace(/\s/g, ' ')
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s\-/(])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())

const TEMPLATE = readFileSync(join(DIST, 'index.html'), 'utf8')
if (!TEMPLATE.includes('<title>') || !TEMPLATE.includes('<div id="root">')) throw new Error('dist/index.html inattendu')

/** Page HTML complète pour une adresse. */
function render(template, { title, description, canonical, noindex = false, type = 'website', jsonld, heading }) {
  const head = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}" />`,
    noindex ? '<meta name="robots" content="noindex" />' : `<link rel="canonical" href="${esc(canonical)}" />`,
    `<meta property="og:site_name" content="PHARMA CI" />`,
    `<meta property="og:locale" content="fr_CI" />`,
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    canonical ? `<meta property="og:url" content="${esc(canonical)}" />` : '',
    `<meta property="og:image" content="${esc(SITE + '/og-image.png')}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>` : '',
  ].filter(Boolean).join('\n    ')
  let html = template
    .replace(/<title>[\s\S]*?<\/title>/, '')
    .replace(/\s*<meta name="description"[^>]*>/, '')
    .replace('</head>', `  ${head}\n  </head>`)
  // Texte lisible sans JavaScript (robots, aperçus) dans l'écran de chargement, remplacé par l'application au démarrage.
  if (heading) {
    html = html.replace(
      /<div style="font-size:14px;opacity:\.85">[^<]*<\/div>/,
      `<h1 style="margin:0 24px;font-size:16px;font-weight:600;text-align:center">${esc(heading)}</h1>` +
        `<p style="margin:0 24px;max-width:560px;font-size:13px;opacity:.85;text-align:center">${esc(description)}</p>`,
    )
  }
  return html
}

function write(path, html) {
  const file = path === '/' ? join(DIST, 'index.html') : join(DIST, path.replace(/^\//, ''), 'index.html')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, html)
}

const sitemap = []
let count = 0
function page(path, opts, { inSitemap = true, lastmod } = {}) {
  const canonical = opts.canonical ?? url(path)
  write(path, render(TEMPLATE, { ...opts, canonical }))
  if (inSitemap) sitemap.push({ loc: url(path), lastmod })
  count++
}

const pharmaData = readData('pharmacies.json')
const medData = readData('medicaments.json')
const newsData = readData('actualites.json')
const day = (iso) => (iso ? iso.slice(0, 10) : undefined)

// 404.html : servi par GitHub Pages pour toute adresse inconnue (l'application s'y charge quand même).
writeFileSync(join(DIST, '404.html'), render(TEMPLATE, { title: fullTitle('Page introuvable'), description: PAGES['/'][1], noindex: true }))

// Pages du menu (les pages personnelles — commandes, profil… — ne sont pas référencées).
for (const [path, [title, description]] of Object.entries(PAGES)) {
  if (!description) continue
  const lastmod = ['/', '/garde', '/pharmacies', '/carte'].includes(path) ? day(pharmaData.generatedAt) : path === '/medicaments' ? day(medData.generatedAt) : undefined
  page(path, { title: path === '/' ? title : fullTitle(title), description, heading: path === '/' ? title : title }, { lastmod })
}

sitemap.push({ loc: SITE + '/confidentialite.html' })

// Une page par pharmacie.
for (const p of pharmaData.pharmacies) {
  const where = [p.commune, p.city && p.city !== p.commune ? p.city : ''].filter(Boolean).join(', ')
  const title = `${p.name}${where ? ` — ${where}` : ''}`
  const description = cut(
    `${p.name}${where ? ` à ${where}` : ''} : adresse${p.address && p.address !== where ? ` (${p.address})` : ''}, ${p.phone ? `téléphone ${p.phone}, ` : ''}horaires, jours de garde et itinéraire.`,
    300,
  )
  const path = `/pharmacies/${p.id}`
  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'Pharmacy',
    name: p.name,
    url: url(path),
    ...(p.phone ? { telephone: p.phone } : {}),
    address: { '@type': 'PostalAddress', streetAddress: p.address || undefined, addressLocality: p.commune || p.city || undefined, addressRegion: p.region || undefined, addressCountry: 'CI' },
    ...(p.position && !p.positionApprox ? { geo: { '@type': 'GeoCoordinates', latitude: p.position.lat, longitude: p.position.lng } } : {}),
  }
  page(path, { title: fullTitle(title), description, heading: title, type: 'place', jsonld }, { lastmod: day(pharmaData.generatedAt) })
}

// Une page par médicament.
for (const m of medData.medications) {
  const name = titleCase(m.n)
  const title = `${name} : prix en Côte d'Ivoire`
  const description = cut(
    `${name}${m.f ? ` (${m.f.toLowerCase()})` : ''}${m.p ? ` : prix public ${price(m.p)} FCFA en Côte d'Ivoire` : ''}. Équivalents génériques, prise en charge CMU et pharmacies.`,
    300,
  )
  page(`/medicaments/${m.i}`, { title: fullTitle(title), description, heading: title }, { lastmod: day(medData.generatedAt) })
}

// Articles d'actualité : contenu repris d'autres sites, l'adresse canonique reste celle de l'article d'origine.
for (const a of newsData.articles) {
  page(
    `/actualites/${a.id}`,
    { title: fullTitle(cut(a.title, 90)), description: cut(a.excerpt || a.title, 300), heading: a.title, type: 'article', canonical: a.url || undefined },
    { inSitemap: false },
  )
}

writeFileSync(
  join(DIST, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    sitemap.map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('\n') +
    '\n</urlset>\n',
)
writeFileSync(
  join(DIST, 'robots.txt'),
  `User-agent: *\nAllow: /\nDisallow: ${BASE}admin\nDisallow: ${BASE}agent\n\nSitemap: ${SITE}/sitemap.xml\n`,
)

console.log(`Référencement : ${count} pages, ${sitemap.length} adresses dans sitemap.xml (${SITE})`)
