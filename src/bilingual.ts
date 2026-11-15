// @dualdraft-public-stub: public example version; the hosted build overlays the private one.
/**
 * Example two-column bilingual DOCX builder for the public DualDraft tree.
 * The hosted app loads the private format over this file via
 * `scripts/pull-rules.sh` before a full build or deploy.
 *
 * Source on the left, translation on the right, one row per source block.
 * This stub uses a generic even grid and a single serif size.
 */
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ExternalHyperlink,
  Table,
  TableRow,
  TableCell,
  BorderStyle,
  AlignmentType,
  LineRuleType,
  WidthType,
  PageOrientation,
  TableLayoutType,
} from 'docx'
import type { Align, Run, SourceBlock } from './document-extract'
import { LANGS, type Lang, type LangPair } from './langs'
import type { IndentationMode } from './indentation'

// Generic even two-column grid (not the hosted product format).
const COL_SOURCE = 5400
const COL_SPACER = 360
const COL_TARGET = 5400
const TABLE_WIDTH = COL_SOURCE + COL_SPACER + COL_TARGET

const PAGE_W = 11906 // A4 portrait width
const PAGE_H = 16838
const MARGIN = 1440 // 1"
const FOOTER = 284

const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'auto' } as const
const ALL_NO_BORDERS = {
  top: NO_BORDER,
  bottom: NO_BORDER,
  left: NO_BORDER,
  right: NO_BORDER,
  insideHorizontal: NO_BORDER,
  insideVertical: NO_BORDER,
}

const NESTED_BORDER = { style: BorderStyle.SINGLE, size: 4, color: '808080' } as const
const ALL_NESTED_BORDERS = {
  top: NESTED_BORDER,
  bottom: NESTED_BORDER,
  left: NESTED_BORDER,
  right: NESTED_BORDER,
  insideHorizontal: NESTED_BORDER,
  insideVertical: NESTED_BORDER,
}

const CELL_MARGINS = { top: 0, bottom: 0, left: 80, right: 80 }
const NESTED_CELL_MARGINS = { top: 40, bottom: 40, left: 80, right: 80 }

function indentForDepth(depth: number | undefined) {
  return depth && depth > 0 ? { left: depth * 400 } : undefined
}

type ParaSpacing = { line: number; lineRule: (typeof LineRuleType)[keyof typeof LineRuleType]; after?: number }
const CONTENT_SPACING: ParaSpacing = { line: 276, lineRule: LineRuleType.AUTO, after: 200 }
const NESTED_CONTENT_SPACING: ParaSpacing = { line: 276, lineRule: LineRuleType.AUTO }

const FACE = 'serif'
const SIZE = 22 // 11 pt
const FOOTNOTE_LABEL: Record<Lang, string> = { kr: '각주', en: 'Footnote', ru: 'Сноска', jp: '脚注' }

function fontFor(lang: Lang): string {
  return LANGS[lang].docx.font || FACE
}

function runsFor(text: string, lang: Lang, fmt: object = {}): TextRun[] {
  if (!text) return []
  const face = fontFor(lang)
  return [
    new TextRun({
      text,
      font: { ascii: face, hAnsi: face, eastAsia: face, cs: face },
      size: LANGS[lang].docx.sizeHalfPoints || SIZE,
      ...fmt,
    }),
  ]
}

function alignFor(align: Align | undefined) {
  switch (align) {
    case 'center':
      return AlignmentType.CENTER
    case 'right':
      return AlignmentType.RIGHT
    case 'left':
      return AlignmentType.LEFT
    default:
      return AlignmentType.BOTH
  }
}

function paragraphFor(lang: Lang, text: string, spacing: ParaSpacing = CONTENT_SPACING): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.BOTH,
    spacing,
    children: text ? runsFor(text, lang) : [],
  })
}

function paragraphForBlock(
  lang: Lang,
  content: { text: string; runs?: Run[]; align?: Align; footnote?: number; marker?: string; indent?: number },
  spacing: ParaSpacing = CONTENT_SPACING,
): Paragraph {
  const lead =
    content.footnote != null
      ? runsFor(`${FOOTNOTE_LABEL[lang]} ${content.footnote}. `, lang, { bold: true })
      : content.marker
        ? runsFor(`${content.marker} `, lang)
        : []
  const body =
    content.runs && content.runs.length
      ? content.runs.flatMap((run): (TextRun | ExternalHyperlink)[] => {
          const fmt = {
            bold: run.b,
            italics: run.i,
            underline: run.u ? {} : undefined,
            strike: run.strike,
            highlight: run.highlight,
            color: run.color,
            superScript: run.vert === 'super' || undefined,
            subScript: run.vert === 'sub' || undefined,
          }
          if (run.link) {
            return [
              new ExternalHyperlink({
                link: run.link,
                children: runsFor(run.text, lang, { ...fmt, underline: {}, color: '0563C1' }),
              }),
            ]
          }
          return runsFor(run.text, lang, fmt)
        })
      : content.text
        ? runsFor(content.text, lang)
        : []
  return new Paragraph({
    alignment: alignFor(content.align),
    spacing,
    indent: indentForDepth(content.indent),
    children: [...lead, ...body],
  })
}

function spacerParagraph(): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.BOTH,
    spacing: { line: 276, lineRule: LineRuleType.AUTO },
    contextualSpacing: true,
    children: [],
  })
}

function nestedTable(rows: string[][], lang: Lang, cellWidth: number): Table {
  const nCols = Math.max(1, rows[0]?.length ?? 1)
  const colWidth = Math.floor(cellWidth / nCols)
  const tableRows = rows.map(
    (row) =>
      new TableRow({
        cantSplit: false,
        children: row.map(
          (text) =>
            new TableCell({
              width: { size: colWidth, type: WidthType.DXA },
              margins: NESTED_CELL_MARGINS,
              borders: ALL_NESTED_BORDERS,
              children: [paragraphFor(lang, text, NESTED_CONTENT_SPACING)],
            }),
        ),
      }),
  )
  return new Table({
    width: { size: colWidth * nCols, type: WidthType.DXA },
    columnWidths: Array.from({ length: nCols }, () => colWidth),
    layout: TableLayoutType.FIXED,
    borders: ALL_NESTED_BORDERS,
    rows: tableRows,
  })
}

function paragraphRow(
  source: { text: string; runs?: Run[]; align?: Align; footnote?: number; marker?: string; indent?: number },
  translationText: string,
  pair: LangPair,
): TableRow {
  return new TableRow({
    cantSplit: false,
    children: [
      new TableCell({
        width: { size: COL_SOURCE, type: WidthType.DXA },
        margins: CELL_MARGINS,
        borders: ALL_NO_BORDERS,
        children: [paragraphForBlock(pair.source, source)],
      }),
      new TableCell({
        width: { size: COL_SPACER, type: WidthType.DXA },
        margins: CELL_MARGINS,
        borders: ALL_NO_BORDERS,
        children: [spacerParagraph()],
      }),
      new TableCell({
        width: { size: COL_TARGET, type: WidthType.DXA },
        margins: CELL_MARGINS,
        borders: ALL_NO_BORDERS,
        children: [
          paragraphForBlock(pair.target, {
            text: translationText,
            align: source.align,
            footnote: source.footnote,
            marker: source.marker,
            indent: source.indent,
          }),
        ],
      }),
    ],
  })
}

function tableBlockRow(sourceRows: string[][], translationRows: string[][], pair: LangPair): TableRow {
  const innerSource = COL_SOURCE - CELL_MARGINS.left - CELL_MARGINS.right
  const innerTarget = COL_TARGET - CELL_MARGINS.left - CELL_MARGINS.right
  const leftTable = nestedTable(sourceRows, pair.source, innerSource)
  const rightTable = nestedTable(translationRows, pair.target, innerTarget)
  const trailing = () =>
    new Paragraph({ spacing: { line: 60, lineRule: LineRuleType.AUTO }, children: [] })
  return new TableRow({
    cantSplit: false,
    children: [
      new TableCell({
        width: { size: COL_SOURCE, type: WidthType.DXA },
        margins: CELL_MARGINS,
        borders: ALL_NO_BORDERS,
        children: [leftTable, trailing()],
      }),
      new TableCell({
        width: { size: COL_SPACER, type: WidthType.DXA },
        margins: CELL_MARGINS,
        borders: ALL_NO_BORDERS,
        children: [spacerParagraph()],
      }),
      new TableCell({
        width: { size: COL_TARGET, type: WidthType.DXA },
        margins: CELL_MARGINS,
        borders: ALL_NO_BORDERS,
        children: [rightTable, trailing()],
      }),
    ],
  })
}

function emptyMirror(blocks: SourceBlock[]): SourceBlock[] {
  return blocks.map((b) =>
    b.kind === 'paragraph'
      ? { kind: 'paragraph', text: '' }
      : { kind: 'table', rows: b.rows.map((r) => r.map(() => '')) },
  )
}

function assertSameShape(a: SourceBlock[], b: SourceBlock[]): void {
  if (a.length !== b.length) {
    throw new Error(`translations length (${b.length}) must match blocks length (${a.length})`)
  }
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x.kind !== y.kind) {
      throw new Error(`block ${i} kind mismatch: source=${x.kind}, translation=${y.kind}`)
    }
    if (x.kind === 'table' && y.kind === 'table') {
      if (x.rows.length !== y.rows.length) {
        throw new Error(`table block ${i}: row count mismatch`)
      }
      for (let r = 0; r < x.rows.length; r++) {
        if (x.rows[r].length !== y.rows[r].length) {
          throw new Error(`table block ${i}, row ${r}: column count mismatch`)
        }
      }
    }
  }
}

export function buildBilingualDoc(
  blocks: SourceBlock[],
  pair: LangPair,
  translations?: SourceBlock[],
  // Accepted for call compatibility; the public example format ignores it.
  _indentation: IndentationMode = 'original',
): Promise<Blob> {
  const tgt = translations ?? emptyMirror(blocks)
  assertSameShape(blocks, tgt)

  const rows: TableRow[] = blocks.map((b, i) => {
    if (b.kind === 'paragraph') {
      const t = tgt[i] as { kind: 'paragraph'; text: string }
      return paragraphRow(b, t.text, pair)
    }
    const t = tgt[i] as { kind: 'table'; rows: string[][] }
    return tableBlockRow(b.rows, t.rows, pair)
  })

  const table = new Table({
    alignment: AlignmentType.CENTER,
    width: { size: TABLE_WIDTH, type: WidthType.DXA },
    columnWidths: [COL_SOURCE, COL_SPACER, COL_TARGET],
    layout: TableLayoutType.FIXED,
    borders: ALL_NO_BORDERS,
    rows,
  })

  const defaultEastAsia =
    (LANGS[pair.source].docx.eastAsia && LANGS[pair.source].docx.font) ||
    (LANGS[pair.target].docx.eastAsia && LANGS[pair.target].docx.font) ||
    FACE

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: {
              ascii: FACE,
              eastAsia: defaultEastAsia,
              hAnsi: FACE,
              cs: FACE,
            },
            size: 22,
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: PAGE_W, height: PAGE_H, orientation: PageOrientation.PORTRAIT },
            margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN, footer: FOOTER, header: 0, gutter: 0 },
          },
        },
        children: [table],
      },
    ],
  })

  return Packer.toBlob(doc)
}
