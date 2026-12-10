/**
 * Optional governing-language clause: one extra row at the end of the
 * bilingual output stating, in both languages, which version prevails if the
 * two differ — or that both are equally authentic. Off by default.
 *
 * The row is an ordinary paragraph pair appended to the source and
 * translation blocks, so every output format and layout carries it unchanged.
 */
import type { SourceBlock } from './document-extract'
import type { Lang, LangPair } from './langs'

export type GoverningChoice = 'off' | 'source' | 'target' | 'equal'

export const GOVERNING_CHOICES: readonly GoverningChoice[] = ['off', 'source', 'target', 'equal']

/** Language names as each language writes them inside the clause. */
const NAME: Record<Lang, Record<Lang, string>> = {
  en: { kr: 'Korean', en: 'English', ru: 'Russian', jp: 'Japanese' },
  kr: { kr: '한국어', en: '영어', ru: '러시아어', jp: '일본어' },
  // Prepositional case, as in "на английском языке".
  ru: { kr: 'корейском', en: 'английском', ru: 'русском', jp: 'японском' },
  jp: { kr: '韓国語', en: '英語', ru: 'ロシア語', jp: '日本語' },
}

/** The clause in `lang`, for a document written in `pair.source` and `pair.target`. */
export function governingClause(lang: Lang, pair: LangPair, choice: Exclude<GoverningChoice, 'off'>): string {
  const n = NAME[lang]
  const a = n[pair.source]
  const b = n[pair.target]
  const g = choice === 'source' ? a : choice === 'target' ? b : ''
  switch (lang) {
    case 'en':
      return choice === 'equal'
        ? `This Agreement is made in the ${a} and ${b} languages, and both versions are equally authentic.`
        : `This Agreement is made in the ${a} and ${b} languages. In the event of any inconsistency between the two versions, the ${g} version shall prevail.`
    case 'kr':
      // Every Korean language name here ends in 어, so 와 / 로 always fit.
      return choice === 'equal'
        ? `본 계약은 ${a}와 ${b}로 각각 작성되며, 두 언어본은 동등한 효력을 가진다.`
        : `본 계약은 ${a}와 ${b}로 각각 작성된다. 두 언어본의 내용이 서로 다른 경우 ${g}본이 우선한다.`
    case 'ru':
      return choice === 'equal'
        ? `Настоящий Договор составлен на ${a} и ${b} языках, оба текста имеют одинаковую юридическую силу.`
        : `Настоящий Договор составлен на ${a} и ${b} языках. В случае расхождений между текстами преимущественную силу имеет текст на ${g} языке.`
    case 'jp':
      return choice === 'equal'
        ? `本契約は${a}及び${b}により作成され、両言語版はいずれも等しく正文とする。`
        : `本契約は${a}及び${b}により作成される。両言語版の間に相違がある場合は、${g}版が優先する。`
  }
}

/**
 * Append the clause row to a translated document. A blank template (no
 * translations) is left as it is.
 */
export function withGoverningClause(
  blocks: SourceBlock[],
  pair: LangPair,
  translations: SourceBlock[] | undefined,
  choice: GoverningChoice,
): { blocks: SourceBlock[]; translations: SourceBlock[] | undefined } {
  if (choice === 'off' || !translations) return { blocks, translations }
  return {
    blocks: [...blocks, { kind: 'paragraph', text: governingClause(pair.source, pair, choice) }],
    translations: [...translations, { kind: 'paragraph', text: governingClause(pair.target, pair, choice) }],
  }
}
