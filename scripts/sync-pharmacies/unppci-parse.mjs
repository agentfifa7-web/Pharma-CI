/** Pages du site de l'UNPPCI → articles « TOUR DE GARDE DU MOIS DE … » et documents PDF qu'ils contiennent. */
import { load } from 'cheerio'
import { strip } from './communes.mjs'
import { MONTHS } from './roster-parse.mjs'

/** Liste des articles → [{ id, month: 'AAAA-MM' }] */
export function monthArticles(html) {
  const $ = load(html)
  return $('a[href*="p=articles&id="]').toArray().flatMap((a) => {
    const m = strip($(a).find('.articleListTitle').text()).match(/TOUR DE GARDE DU MOIS DE? ([A-Z]+) (\d{4})/)
    const n = m ? MONTHS.indexOf(m[1]) + 1 : 0
    return n ? [{ id: $(a).attr('href').match(/id=(\d+)/)[1], month: `${m[2]}-${String(n).padStart(2, '0')}` }] : []
  })
}

/** Article d'un mois → numéros des documents : Abidjan, intérieur, feuilles rectificatives (« SEMAINE DU … »). */
export function monthDocs(html) {
  const $ = load(html)
  const docs = { abidjan: undefined, interior: undefined, corrections: [] }
  for (const a of $('a[onclick*="downloads.php?id="]').toArray()) {
    const id = $(a).attr('onclick').match(/id=(\d+)/)[1]
    const label = strip($(a).text())
    if (/SEMAINE/.test(label)) docs.corrections.push(id)
    else if (/INTERIEUR/.test(label)) docs.interior = id
    else if (/GARDE/.test(label)) docs.abidjan = id
  }
  return docs
}
