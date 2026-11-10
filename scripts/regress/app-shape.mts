/**
 * Shape one fixture row the way the DualDraft client does before it calls
 * POST /api/translate (src/engine.ts translateParagraphs), using the app's own
 * marker and redaction helpers so the harness sends what the app sends:
 *   - a row that is only an outline marker / redaction label is never sent
 *     (passthrough, rendered verbatim);
 *   - a leading structural marker ("1.12.", "6.3.2.1.", "제1조") is stripped
 *     before sending and re-attached verbatim to the translation;
 *   - Black-Bar redaction labels are swapped for ⟦n⟧ and restored after.
 * Request body: { texts, source, target, mode: 'quality' } (the app default),
 * no X-DD-Unlock header (public, keyless path).
 */
import { LEADING_STRUCTURAL_MARKER, OUTLINE_MARKER_ONLY, REDACTION_LABELS_ONLY } from '../../src/markers.ts'
import { restoreRedactionLabels, substituteRedactionLabels } from '../../src/engine.ts'

/** Mirrors src/engine.ts MAX_BATCH_CHARS; rows longer than this would be split
 * by the app, which this harness does not reproduce (it refuses instead). */
export const APP_MAX_BATCH_CHARS = 20_000
/** Mirrors functions/api/translate.ts MAX_TEXTS. */
export const SERVER_MAX_TEXTS = 8

export type PreparedRow =
  | { kind: 'passthrough'; output: string }
  | { kind: 'send'; body: string; marker: string; labels: string[] }

export function prepareRow(source: string): PreparedRow {
  const trimmed = source.trim()
  if (!trimmed) return { kind: 'passthrough', output: '' }
  if (OUTLINE_MARKER_ONLY.test(trimmed) || REDACTION_LABELS_ONLY.test(trimmed)) {
    return { kind: 'passthrough', output: trimmed }
  }
  const m = trimmed.match(LEADING_STRUCTURAL_MARKER)
  const marker = m ? m[0].trim() : ''
  const afterMarker = m ? trimmed.slice(m[0].length).trim() : trimmed
  const { body, labels } = substituteRedactionLabels(afterMarker)
  if (!body.replace(/⟦\s*([0-9０-９]{1,3})\s*⟧/g, '').trim()) return { kind: 'passthrough', output: trimmed }
  if (body.length > APP_MAX_BATCH_CHARS) {
    throw new Error(`row body is ${body.length} chars; the app would split it (>${APP_MAX_BATCH_CHARS}), harness does not`)
  }
  return { kind: 'send', body, marker, labels }
}

/** Rebuild the displayed row from the engine's translation (app emitWork). */
export function finishRow(prepared: Extract<PreparedRow, { kind: 'send' }>, translation: string): string {
  const joined = restoreRedactionLabels(translation.trim(), prepared.labels)
  return prepared.marker ? `${prepared.marker} ${joined}` : joined
}
