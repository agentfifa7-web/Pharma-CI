import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isMugefList, mergeMugef, mugefEdition, parseMugef } from './mugef-parse.mjs'

const text = readFileSync(new URL('./fixtures/mugef-extrait.txt', import.meta.url), 'utf8')
const items = parseMugef(text)
const byCode = (c) => items.find((x) => x.code === c)

test('édition de la liste MUGEF-CI', () => {
  assert.deepEqual(mugefEdition(text), { date: '2026-09-08', label: 'SEPTEMBRE 2026' })
})

test('lignes simples : code, nom, groupe, DCI, type, prix, régime', () => {
  assert.deepEqual(byCode('3909974'), {
    code: '3909974', name: 'AARLEFLOX COMPRIME 500MG B/10', group: 'ANTIBIOTIQUE, QUINOLONE', dci: 'LÉFLOXACINE',
    categ: 'R', type: 'G', price: 3920, regime: 'IVSPL',
  })
  assert.equal(byCode('3258453').price, 705)
})

test('cellules sur plusieurs lignes, rattachées à la bonne ligne de code', () => {
  assert.equal(byCode('7112216').name, 'A CERUMEN SOLUTION DOUCE D4HYGIENE AURICULAIRE B/10X2ML')
  assert.equal(byCode('2475011').dci, 'PARACETAMOL + PHENYLEPHRINE + CETIRIRIZINE + CHLORPHENIRAMINE')
  assert.equal(byCode('2475011').name, 'AARCOLD BLISTER DE 4 COMPRIMES')
  assert.equal(byCode('3320297').name, 'CFR COMPRIMES PELLICULES SECABLES 250MG B/ 10')
  assert.equal(byCode('3320297').group, 'ANTIBIOTIQUE, CEPHALOSPORINE')
})

test('prix sur la ligne suivante et cellules séparées par une seule espace', () => {
  const a = byCode('2486139')
  assert.equal(a.group, 'GASTRO.E.H., ANTIACIDE ET PANSEMENT GASTROINTESTINAL')
  assert.equal(a.dci, 'ALMAGATE + SIMETHICONE')
  assert.equal(a.price, 4960)
  assert.equal(byCode('3853108').name, 'APMALT EFT COMPRIMES EFFERVESCENTS BTE 12')
  assert.equal(byCode('3853108').group, 'HEMATOLOGIE, ANTIANEMIQUES')
  assert.equal(byCode('3571149').dci, 'BISOPROLOL + PERINDOPRIL')
})

test('fusion dans la base : prix MUGEF, nouvelles fiches, relance sans doublon', () => {
  const rows = [
    { i: 'med-3909974', c: '3909974', n: 'AARLEFLOX COMPRIME 500MG B/l 0', p: 3500, s: 'p' },
    { i: 'med-cmu-abz', n: 'ABZ SUSP BUV FL/10 ML', p: 600, s: 'c', k: 1 },
    { i: 'amm-x', n: 'PRODUIT AIRP', z: 1 },
  ]
  const r1 = mergeMugef(rows, items)
  const lev = rows.find((r) => r.i === 'med-3909974')
  assert.equal(lev.p, 3920)
  assert.equal(lev.s, 'm')
  assert.equal(lev.n, 'AARLEFLOX COMPRIME 500MG B/10')
  assert.equal(lev.d, 'LÉFLOXACINE')
  const abz = rows.find((r) => r.i === 'med-cmu-abz')
  assert.equal(abz.c, '3258453')
  assert.equal(abz.p, 705)
  assert.equal(abz.k, 1)
  const added = rows.filter((r) => r.y)
  assert.equal(added.length, r1.added)
  assert.equal(r1.updated, 2)
  assert.ok(added.every((r) => r.s === 'm' && r.p > 0 && r.c))
  assert.equal(rows.at(-1).i, 'amm-x') // fiches AIRP seules gardées en fin de liste
  const n = rows.length
  const r2 = mergeMugef(rows, items)
  assert.equal(rows.length, n)
  assert.equal(r2.added, r1.added)
  assert.equal(new Set(rows.map((r) => r.i)).size, rows.length)
})

test('repérage des PDF de la liste', () => {
  assert.ok(isMugefList('https://www.mugef-ci.com/wp-content/uploads/2026/09/Liste-des-medicaments-remboursables-Edition-Septembre-2026-11092026.pdf'))
  assert.ok(!isMugefList('https://www.mugef-ci.com/wp-content/uploads/2023/01/CMU-Liste-des-medicaments-remboursables-Edition-Novembre-2022-10112022.pdf'))
  assert.ok(!isMugefList('https://www.mugef-ci.com/wp-content/uploads/2023/01/LISTE-DES-MEDICAMENTS-DU-REGIME-COMPLEMENTAIRE-OBLIGATOIRE-EDITION-NOVEMBRE-2022-V.2.pdf'))
})
