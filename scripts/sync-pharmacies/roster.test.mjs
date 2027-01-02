import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRoster, groupRoster, mergeRoster, parseAbidjan, parseEntry, parseInterior, parseSubPeriod, parseWeek } from './roster-parse.mjs'
import { monthArticles, monthDocs } from './unppci-parse.mjs'

const C = ' '.repeat(50)
const ABIDJAN = `                        TOUR DE GARDE DU MOIS D’OCTOBRE 2026
                         SEMAINE DU SAMEDI 03 AU VENDREDI 09 OCTOBRE 2026
${C}Permanence 24 h/24 h
${C}ABOBO
PHCIE DU CENTRE / M. OUATTARA YACOUBA MARIUS – TEL. 07 47 85 90 09/ 01 40 27 54 76/ 05 85 02 61 52 / ABOBO
AVOCATIER VOIE EXPRESS ANYAMA PRES DE L’HOTEL DU CENTRE

${C}II PLATEAUX
PHCIE ANGRE / MME KOFFI AISSATOU CISSE - 22 42 11 06 / 57 04 SUR PROLONGEMENT BD LATRILLE
${C}YOPOUGON
Secteur 1 PHCIE STE MARIE / M. KOUAME – TEL. 01 03 33 94 73
YOPOUGON ANDOKOUA

                         SEMAINE DU SAMEDI 31 OCTOBRE AU VENDREDI 06 NOVEMBRE 2026
${C}ABOBO
PHCIE AZUR / M. CHINTOH ARMSTRONG - TEL. 07 59 85 10 59 / 01 40 27 50 02
ROUTE DU ZOO PLATEAU DOKUI AZUR
`
const INTERIOR = `                         SEMAINE DU SAMEDI 10 AU VENDREDI 16 OCTOBRE 2026
SINFRA            PHCIE KAVOUDROH (GDE) / M. TOURE MAMADOU – TEL. 27 30 68 07 11 / 07 79 78 87 22
                  QUARTIER DIOULABOUGOU

SONGON / KM 17    PHCIE NOTRE DAME DE LA PAIX / MME MIAN – TEL. 07 58 17 62 25/
                  01 42 24 16 78/ ADIAPODOUME A COTE DU RESTAURANT
                    TOUR DE GARDE DU MOIS D’OCTOBRE 2026 (VILLES DE L’INTERIEUR)
                                              SOUS SECTION DE BONDOUKOU
                                              SAMEDI 26 SEPTEMBRE AU SAMEDI 03 OCTOBRE 2026:
PHCIE DU ZANZAN / M. AFFRE KOUASSI FELIX - TEL. 27 35 91 56 09 / 07 07 02 92 64
                                              SOUS SECTION OUME
LUNDI 26 OCTOBRE AU DIMANCHE 01 NOVEMBRE: PHCIE SOURCE DE VIE / M. ESSE ABLE CYRILLE –
                                                 TEL. 07 67 33 81 31 / 27 21 74 86 39
`

test('semaines du tour de garde (samedi 8 h → samedi suivant 8 h)', () => {
  assert.deepEqual(parseWeek('SEMAINE DU SAMEDI 03 AU VENDREDI 09 OCTOBRE 2026'), {
    start: '2026-10-03T08:00:00.000Z', end: '2026-10-10T08:00:00.000Z', label: 'Semaine du samedi 3 au vendredi 9 octobre 2026',
  })
  assert.equal(parseWeek('SEMAINE DU SAMEDI 31 OCTOBRE AU VENDREDI 06 NOVEMBRE 2026').end, '2026-11-07T08:00:00.000Z')
  assert.equal(parseWeek('PERMANENCE 24 H/24'), undefined)
})

test('ligne de pharmacie : nom, numéros, adresse', () => {
  const e = parseEntry('PHCIE STE RITA SARLU / M. N’GORAN MONIQUE – TEL. 27 34 72 58 17 / 58 18/ ROUTE DU GABON RES MARACANA')
  assert.equal(e.name, 'STE RITA')
  assert.deepEqual(e.phones, ['2734725817'])
  assert.equal(e.address, 'Route du Gabon Res Maracana')
})

test('document d’Abidjan : communes, sous-zones et semaines', () => {
  const list = parseAbidjan(ABIDJAN)
  assert.deepEqual(list.map((e) => [e.week.slice(0, 10), e.commune, e.name]), [
    ['2026-10-03', 'Abobo', 'DU CENTRE'],
    ['2026-10-03', 'Cocody', 'ANGRE'],
    ['2026-10-03', 'Yopougon', 'STE MARIE'],
    ['2026-10-31', 'Abobo', 'AZUR'],
  ])
  assert.deepEqual(list[0].phones, ['0747859009', '0140275476', '0585026152'])
  assert.match(list[0].address, /^Abobo Avocatier/)
  assert.equal(list[1].address, 'Sur Prolongement Bd Latrille') // ancien numéro à 8 chiffres écarté
})

test('document de l’intérieur : ville en colonne de gauche', () => {
  const list = parseInterior(INTERIOR)
  assert.deepEqual(list.map((e) => [e.city, e.commune, e.name]), [
    ['Sinfra', 'Sinfra', 'KAVOUDROH'], ['Abidjan', 'Songon', 'NOTRE DAME DE LA PAIX'], ['Bondoukou', 'Bondoukou', 'DU ZANZAN'], ['Oumé', 'Oumé', 'SOURCE DE VIE'],
  ])
  assert.deepEqual(list[1].phones, ['0758176225', '0142241678'])
  // Sous-sections : calendrier propre (couvre aussi les 1er et 2 octobre ; Oumé change le lundi)
  assert.deepEqual([list[2].week, list[2].end], ['2026-09-26T08:00:00.000Z', '2026-10-03T08:00:00.000Z'])
  assert.deepEqual([list[3].week, list[3].end, list[3].phones], ['2026-10-26T08:00:00.000Z', '2026-11-02T08:00:00.000Z', ['0767338131', '2721748639']])
})

test('fusion : semaines de garde, ajout des pharmacies inconnues, garde de la semaine en cours', () => {
  const weeks = [parseWeek('SEMAINE DU SAMEDI 03 AU VENDREDI 09 OCTOBRE 2026'), parseWeek('SEMAINE DU SAMEDI 31 OCTOBRE AU VENDREDI 06 NOVEMBRE 2026')]
  const rosters = [{ weeks, entries: parseAbidjan(ABIDJAN) }]
  const base = { id: 'pg-1', city: 'Abidjan', region: '', position: { lat: 5.43, lng: -4.03 }, hours: [], services: [], gardeGroup: -1 }
  const data = {
    garde: { start: '2026-10-03T00:00:00.000Z', end: '2026-10-10T08:00:00.000Z', label: 'ancienne' },
    counts: { total: 3, garde: 1 },
    pharmacies: [
      { ...base, id: 'pg-1', name: 'Pharmacie du Centre', commune: 'Abobo', phone: '+225 07 47 85 90 09', garde: { start: '2026-10-03T00:00:00.000Z', end: '2026-10-10T08:00:00.000Z' } },
      { ...base, id: 'pg-2', name: 'Pharmacie Azur', commune: 'Abobo', phone: '' },
      { ...base, id: 'pg-3', name: 'Pharmacie Autre', commune: 'Abobo', phone: '', garde: { start: '2026-10-03T00:00:00.000Z', end: '2026-10-10T08:00:00.000Z' } },
    ],
  }
  const out = mergeRoster(data, rosters, new Date('2026-11-02T12:00:00Z'))
  const byId = Object.fromEntries(out.pharmacies.map((p) => [p.id, p]))
  assert.deepEqual(byId['pg-1'].gardes, [{ start: '2026-10-03T08:00:00.000Z', end: '2026-10-10T08:00:00.000Z' }])
  assert.equal(byId['pg-1'].garde, undefined) // semaine passée
  assert.deepEqual(byId['pg-2'].garde, { start: '2026-10-31T08:00:00.000Z', end: '2026-11-07T08:00:00.000Z' })
  assert.equal(byId['pg-2'].phone, '+225 07 59 85 10 59') // numéro complété depuis le document
  assert.equal(byId['pg-3'].garde, undefined) // le document fait foi sur sa période
  assert.equal(out.garde.start, '2026-10-31T08:00:00.000Z')
  assert.equal(out.counts.garde, 1)
  const added = out.pharmacies.filter((p) => p.id.startsWith('rs-'))
  assert.deepEqual(added.map((p) => [p.name, p.commune]).sort(), [['Pharmacie Angre', 'Cocody'], ['Pharmacie Ste Marie', 'Yopougon']])
  // Idempotent
  const again = mergeRoster(out, rosters, new Date('2026-11-02T12:00:00Z'))
  assert.deepEqual([again.pharmacies, again.garde, again.counts], [out.pharmacies, out.garde, out.counts])
})

test('semaine à cheval sur deux années', () => {
  assert.equal(parseWeek('SEMAINE DU SAMEDI 26 DECEMBRE 2026 AU VENDREDI 01 JANVIER 2027').start, '2026-12-26T08:00:00.000Z')
  assert.equal(parseSubPeriod('SAMEDI 26 DECEMBRE 2026 AU SAMEDI 02 JANVIER 2027 : PHCIE ASET').start, '2026-12-26T08:00:00.000Z')
  assert.equal(parseSubPeriod('LUNDI 28 DECEMBRE AU DIMANCHE 03 JANVIER : PHCIE X', '2026-12-26T08:00:00.000Z').start, '2026-12-28T08:00:00.000Z')
  assert.equal(parseSubPeriod('LUNDI 28 DECEMBRE AU DIMANCHE 03 JANVIER : PHCIE X', '2027-01-30T08:00:00.000Z').start, '2026-12-28T08:00:00.000Z')
})

test('même pharmacie, commune notée différemment : une seule fiche', () => {
  const e = { city: 'Abidjan', name: 'PANACEA', phones: ['0711848345'] }
  const groups = groupRoster([{ ...e, week: 'a', commune: 'Bingerville' }, { ...e, week: 'b', commune: 'Cocody' }, { ...e, week: 'c', commune: 'Cocody', phones: ['0100000000'] }])
  assert.deepEqual(groups.map((g) => g.weeks.length), [2, 1])
  assert.equal(groupRoster([{ ...e, week: 'a', commune: 'Cocody' }, { ...e, week: 'b', commune: 'Bingerville', quartier: 'Bingerville' }])[0].commune, 'Bingerville')
})

test('mois suivant pas encore publié : la garde publiée ailleurs est conservée', () => {
  const garde = { start: '2027-01-02T00:00:00.000Z', end: '2027-01-09T08:00:00.000Z' }
  const data = { garde, counts: {}, pharmacies: [{ id: 'pg-1', name: 'Pharmacie X', city: 'Abidjan', commune: 'Abobo', phone: '', garde }] }
  const out = mergeRoster(data, [{ weeks: [parseWeek('SEMAINE DU SAMEDI 26 DECEMBRE 2026 AU VENDREDI 01 JANVIER 2027')], entries: [] }], new Date('2027-01-02T12:00:00Z'))
  assert.deepEqual([out.pharmacies[0].garde, out.garde], [garde, garde])
})

const page = (head, pad, label, n) => `${head}\n${pad}${label}${Array.from({ length: n }, (_, i) => `\nPHCIE ${label} N${i} / M. X – TEL. 07 00 00 00 ${10 + i}`).join('')}\n`
const W1 = 'SEMAINE DU SAMEDI 05 AU VENDREDI 11 DECEMBRE 2026'
const W2 = 'SEMAINE DU SAMEDI 12 AU VENDREDI 18 DECEMBRE 2026'

test('mois complet : feuille rectificative appliquée, document mal lu refusé', () => {
  const abj = [W1, W2].map((w) => page(w, C, 'ABOBO', 40) + `${C}COCODY\nPHCIE ANCIENNE / M. X – TEL. 07 11 11 11 11\n` + page('', C, 'YOPOUGON', 40)).join('')
  const int = [W1, W2].map((w) => page(w, '', 'DALOA', 40)).join('')
  const fix = `${W2}\n${C}COCODY\nPHCIE REMPLACANTE / M. X – TEL. 07 22 22 22 22\n`
  const cocody = buildRoster('2026-12', abj, int, [fix]).entries.filter((e) => e.commune === 'Cocody')
  assert.deepEqual(cocody.map((e) => [e.week.slice(0, 10), e.name]), [['2026-12-05', 'ANCIENNE'], ['2026-12-12', 'REMPLACANTE']])
  assert.throws(() => buildRoster('2026-12', abj, page(W1, '', 'DALOA', 40)), /intérieur : 0/)
  assert.throws(() => buildRoster('2027-01', abj, int), /2027-01/)
})

test('site de l’UNPPCI : articles du mois et documents à télécharger', () => {
  const list = '<a href="?p=articles&id=304"><div class="articleListTitle">TOUR DE GARDE DU MOIS DE D&Eacute;CEMBRE 2026</div></a><a href="?p=articles&id=300"><div class="articleListTitle">TOUR DE GARDE DU MOIS D\'AO&Ucirc;T 2026</div></a><a href="?p=articles&id=1"><div class="articleListTitle">Communiqué</div></a>'
  assert.deepEqual(monthArticles(list), [{ id: '304', month: '2026-12' }, { id: '300', month: '2026-08' }])
  const link = (id, t) => `<a href="javascript:;" onclick="window.open('controllers/downloads.php?id=${id}','ipost')">\n ${t} </a>`
  assert.deepEqual(monthDocs(link(991, 'GARDE OCTOBRE 2026') + link(992, 'GARDE INTERIEUR OCTOBRE 2026') + link(993, 'SEMAINE DU 17 AU 23 OCTOBRE 2026')), { abidjan: '991', interior: '992', corrections: ['993'] })
})

test('« PHARMACIE » en toutes lettres, ancien fixe à 8 chiffres, fiche provisoire en double', () => {
  const abj = `${W1}\n${C}BINGERVILLE\nPHCIE HAVILA / M. X – TEL. 07 68 70 45 46\nPHARMACIE DU PALAIS / MME Y – TEL. 27 22 55 79 07/\nPHARMACIE EN FACE DU MARCHE\n`
  const entries = parseAbidjan(abj)
  assert.deepEqual(entries.map((e) => [e.name, e.phones]), [['HAVILA', ['0768704546']], ['DU PALAIS', ['2722557907']]])
  const garde = { start: '2026-12-05T00:00:00.000Z', end: '2026-12-12T08:00:00.000Z' }
  const base = { city: 'Abidjan', commune: 'Abobo' }
  const out = mergeRoster({ counts: {}, pharmacies: [{ ...base, id: 'pg-1', name: 'Pharmacie du Palais', phone: '22 55 79 07' }, { ...base, id: 'pg-g-havila-km17', name: 'Pharmacie Havila', city: 'Km 17', phone: '', garde }] }, [{ weeks: [parseWeek(W1)], entries }], new Date('2026-12-06T12:00:00Z'))
  assert.deepEqual(out.pharmacies.map((p) => [p.id, !!p.garde]), [['pg-1', true], ['rs-havila-abidjan-bingerville', true]])
})

test('erreurs connues de l’annuaire : corrigées à chaque fusion, sans doublon', () => {
  const p = (id, name) => ({ id, name, city: 'Abidjan', commune: 'Yopougon', phone: '', position: { lat: 5.35187, lng: -3.98008 } })
  const entry = { start: '2026-12-26T08:00:00.000Z', week: '2026-12-26T08:00:00.000Z', name: 'MERE DE GRACES', city: 'Abidjan', commune: 'Attécoubé', phones: ['0556004354'] }
  const roster = { weeks: [{ start: entry.start, end: '2027-01-02T08:00:00.000Z', label: 'x' }], entries: [entry] }
  const out = mergeRoster({ pharmacies: [p('pg-11049', 'Pharmacie Mère de Graces'), p('pg-10235', 'A'), p('pg-11048', 'A')] }, [roster], new Date('2026-12-30T12:00:00Z')).pharmacies
  assert.deepEqual(out.map((x) => [x.id, x.commune, !!x.garde]), [['pg-11049', 'Attécoubé', true], ['pg-10235', 'Attécoubé', false]])
  assert.ok(out[0].position.lng < -4.05 && out[0].positionApprox)
})

test('doublons de l’annuaire : une seule fiche, qui reçoit la garde', () => {
  const p = (id, city, phone, garde) => ({ id, name: id, city, commune: city, phone, garde, position: { lat: 5.4, lng: -4 } })
  const garde = { start: '2027-02-06T00:00:00.000Z', end: '2027-02-13T08:00:00.000Z' }
  const out = mergeRoster({ pharmacies: [
    p('pg-9782', 'Korhogo', '24 00 29 52', garde), p('pg-10774', 'Abidjan', '24 00 29 52'),
    p('pg-g-ptt-abidjan', 'Abidjan', '+225 27 21 26 98 83', garde), p('pg-10349', 'Abidjan', '21 26 98 83'),
    p('pg-g-seule-abidjan', 'Abidjan', '', garde), p('pg-9777', 'Korhogo', ''),
  ] }, [], new Date('2027-02-07T12:00:00Z')).pharmacies
  // pg-9777 sans sa jumelle : conservée, on ne perd jamais une pharmacie.
  assert.deepEqual(out.map((x) => [x.id, !!x.garde]), [['pg-10774', true], ['pg-10349', true], ['pg-g-seule-abidjan', true], ['pg-9777', false]])
  assert.equal(out[1].phone, '+225 27 21 26 98 83')
})

test('même numéro avant nom voisin : la garde ne va pas à une autre pharmacie de la ville', () => {
  const city = { city: 'Yamoussoukro', commune: 'Yamoussoukro' }
  const [w1, w2] = ['2026-12-05T08:00:00.000Z', '2026-12-12T08:00:00.000Z']
  const roster = { weeks: [{ start: w1, end: w2, label: 'a' }, { start: w2, end: '2026-12-19T08:00:00.000Z', label: 'b' }], entries: [
    { ...city, week: w1, name: 'DE YAMOUSSOUKRO', phones: ['2730640412'] },
    { ...city, week: w2, name: 'LES MAGNOLIAS', phones: ['0768776069'] },
  ] }
  const out = mergeRoster({ pharmacies: [{ ...city, id: 'pg-9352', name: 'Pharmacie les Magnolias de Yamoussoukro', phone: '68 77 60 69', position: { lat: 6.81, lng: -5.25 } }, { ...city, id: 'pg-1', name: 'Pharmacie X', phone: '30 64 04 12', position: { lat: 6.8, lng: -5.2 } }] }, [roster], new Date('2026-12-13T12:00:00Z')).pharmacies
  assert.equal(out.find((p) => p.id === 'pg-1').gardes[0].start, w1)
  assert.equal(out.find((p) => p.id === 'pg-1').phone, '+225 27 30 64 04 12')
})

test('commune : celle du document officiel prime sur celle de l’annuaire', () => {
  const week = { start: '2027-01-02T08:00:00.000Z', end: '2027-01-09T08:00:00.000Z', label: '' }
  const boissy = { id: 'pg-1', name: 'Pharmacie Boissy', city: 'Abidjan', commune: 'Abobo', phone: '+225 27 23 45 65 59', position: { lat: 5.327, lng: -4.051 } }
  const entry = { week: week.start, city: 'Abidjan', commune: 'Yopougon', name: 'BOISSY', phones: ['2723456559'] }
  const out = mergeRoster({ pharmacies: [boissy], counts: {} }, [{ weeks: [week], entries: [entry] }], new Date('2027-01-02T12:00:00Z'))
  assert.deepEqual(out.pharmacies.map((p) => [p.id, p.commune]), [['pg-1', 'Yopougon']])
})
