# Focused Review Workspace Design

**Date:** 2026-07-10  
**Status:** Approved for implementation planning  
**Scope:** Hosted single-document app and matching landing-page presentation

## Context

DualDraft already has a verified first-pass review step in commit `a74f7f6`:
after translation, source blocks render on the left, translated blocks render in
editable fields on the right, and the edited blocks are used to generate the
two-column DOCX.

The next iteration turns that basic editor into a focused review workspace. It
must remain recognizably DualDraft: warm paper surfaces, editorial serif text,
monospaced metadata, restrained drafting-blue, thin rules, compact radii, and
the same source/spacer/translation proportions as the generated DOCX and the
landing page.

This is not a Word replacement or a translation-management system. It is the
smallest workspace that makes a machine draft practical to inspect, correct,
and download.

## Goals

- Make the post-translation review step the product's central working surface.
- Keep each source block visibly paired with its editable draft block.
- Help users find, navigate, review, edit, and revert rows in long documents.
- Preserve edits if the user explicitly enables temporary local recovery.
- Generate the final DOCX from the edited draft without changing the existing
  source parsing, translation, marker, table-shape, or DOCX-format contracts.
- Present the same `translate -> review -> download` product story on the
  landing page.

## Non-goals

- Accounts, cloud projects, collaboration, comments, assignments, or sharing.
- A visual page-layout editor for fonts, images, pagination, margins, or
  arbitrary table geometry.
- Translation memory, terminology management, OCR, or additional languages.
- Server-side storage of source documents, translated drafts, or edits.
- Changes to the canonical two-column DOCX format.
- Changing the downloaded multi-file build; it keeps its current automatic
  lane workflow in this iteration.

## Primary Flow

1. The user drops a supported file and chooses the language pair.
2. The existing three-paragraph preview remains available as a quick quality
   check.
3. Full translation runs with the existing progress and live-row feedback.
4. Completion opens `03 Review` instead of immediately downloading.
5. The user searches, filters, navigates, edits, reverts, and optionally marks
   rows reviewed.
6. `Download .docx` builds from the current editable draft blocks.
7. A successful download shows the existing completion state and clears any
   temporary recovery copy.

Download is never blocked by unreviewed rows. DualDraft produces a review draft,
not a certified final translation.

## Visual Direction

### Scene

A translator or legal reviewer works through a formal document on a bright
office screen, focused and cautious, with the source always visible beside the
machine draft.

### System

- **Color strategy:** Restrained. Paper neutrals with drafting-blue reserved for
  the primary action, active filters, edited-row markers, and focus states.
- **Typography:** Existing system sans for controls, existing editorial serif
  and language-specific stacks for document text, existing mono for metadata.
- **Geometry:** Existing 4/8/12 px radius scale and thin document rules. No
  dashboard sidebar, oversized cards, glass, or generic SaaS chrome.
- **Document grid:** `1fr 12px 1fr`, matching the canonical DOCX
  `source | spacer | translation` source/spacer/translation proportions.
- **Progression:** Existing `01 Document -> 02 Languages -> 03 Review` rhythm.

The landing-page app preview must render the same review state, not a separate
visual language.

## Workspace Layout

### Header and File Bar

The existing DualDraft header remains unchanged. The review surface begins with
the `03 Review` section label and a file bar containing:

- output filename;
- source-to-target language pair;
- total review-row count;
- local-recovery status when enabled;
- one primary `Download .docx` action.

The file bar may become sticky within the document flow, but it must not create
a separate application shell or obscure content.

### Review Toolbar

The toolbar contains only controls that materially help document review:

- one search field covering source and draft text;
- `All`, `Edited`, `Reviewed`, and `Needs review` filters with counts;
- previous and next controls for the current filtered result;
- a current position such as `14 / 42`.

Search and filtering are browser-local derived state. They never call the
translation proxy.

### Paired Rows

Each paragraph is one CSS grid row containing the source cell and editable draft
cell. Both cells share one outer row boundary and therefore always have the same
height.

Row identity is repeated consistently in both columns:

- `Row 14 · Source` on the left;
- `Row 14 · Edited draft`, `Row 14 · Machine draft`, or
  `Row 14 · Reviewed draft` on the right.

The textarea receives its accessible name through `aria-label`; there is no
extra visible `Translation of row 14` label inside the field. This avoids the
misaligned extra line rejected during visual review.

The source is immutable. The target uses a native textarea and the existing
target-language font stack. A thin drafting-blue inset rule identifies an edited
row. `Revert row` restores that target from the original machine draft.

### Review Status

Editing and review are separate states. An unchanged translation can still be
reviewed, and an edited translation is not automatically assumed approved.

Each draft row has a compact native `Reviewed` checkbox in its metadata line.
Review status is optional and informational; it never blocks download. Counts
drive the `Reviewed` and `Needs review` filters.

### Tables

Table blocks remain one outer paired review row. Within each side, render the
real nested row/cell grid rather than flattening source cells into a joined
string. Target cells use per-cell textareas. Source and target table shapes come
from the existing shape-parallel block contract and must remain identical.

### Mobile

At narrow widths, each outer review row stacks vertically:

1. source metadata and text;
2. draft metadata and editable field.

The two pieces remain within one bordered row group, so the pairing is never
lost. The toolbar wraps naturally; Download becomes full-width when necessary.

## Data Model

`blocks: SourceBlock[]` remains the immutable source and `reviewBlocks:
SourceBlock[]` remains the canonical editable draft.

When translation completes, create one deep-cloned `originalReviewBlocks`
snapshot. It serves two purposes:

- edited-state detection by comparing draft text with the original machine
  draft;
- per-row and per-table-cell revert.

Review metadata is a `Set<number>` of reviewed outer block indices. Review
status therefore matches the visible paired row group: one paragraph block or
one paired table block. Edit detection remains precise at paragraph or table-
cell level, and table cells may be reverted individually. Search text, filter
counts, visible rows, and edited state are derived; they are not stored as
competing copies of document data.

The final DOCX build continues to receive the original `blocks`, language pair,
and current `reviewBlocks`. Existing shape validation remains the last guard
before generation.

## Component Boundaries

### `src/ReviewWorkspace.svelte`

Owns the review presentation and local interaction state:

- search query and active filter;
- current result position;
- reviewed block indices;
- row focus and scrolling;
- edit detection and revert actions;
- paired paragraph and table rendering;
- responsive workspace styling.

It receives the source blocks, editable review blocks, original draft snapshot,
language pair, filename metadata, and download/recovery callbacks. It does not
translate text or build DOCX files.

### `src/App.svelte`

Continues to own file parsing, language selection, translation lifecycle,
errors, and DOCX generation. It creates the original draft snapshot, displays
the workspace during `jobPhase === 'review'`, and clears review state when the
file changes or download succeeds.

### `src/review-storage.ts`

A small native IndexedDB wrapper for one active single-document review record.
No dependency is added. Storage failures are returned as typed results instead
of throwing into the editing flow.

### `landing/index.html`

Keeps the existing design system while updating the product mockup and relevant
copy to show the approved review workspace and the consistent
`translate -> review -> download` story.

## Temporary Local Recovery

Document content must never be silently persisted. Recovery is opt-in from the
review workspace with clear copy:

> Save a temporary recovery copy in this browser until download.

When enabled, IndexedDB stores one active record containing the minimum state
required to resume:

- source and current draft blocks;
- original machine-draft snapshot;
- reviewed block indices;
- language pair, filename, output base, and timestamp.

The record is device-local and never sent to DualDraft's proxy. It is deleted
after successful download, `change file`, explicit clearing, or 24-hour expiry
checked at startup. Startup offers `Resume local review` or `Discard`; it does
not resume invisibly.

If IndexedDB is unavailable, full, or denied, the workspace shows:

> Local recovery is unavailable. Keep this tab open until download.

Editing and download continue normally.

## States

- **Review ready:** all translated blocks shown; no filter; Download enabled.
- **Searching:** matching text is emphasized without changing document content.
- **Filtered:** only matching row groups render; position and counts update.
- **Edited:** blue inset marker and `Revert row` appear.
- **Reviewed:** native checkbox selected; review count updates.
- **No results:** quiet inline message with a clear-search action.
- **Saving recovery:** unobtrusive device-local status.
- **Recovery failed:** non-blocking warning; edits remain in memory.
- **Resume available:** startup banner offering resume or discard.
- **Building DOCX:** existing building state; fields temporarily disabled.
- **Build failed:** return to review with every edit intact.
- **Complete:** existing download-complete panel; temporary recovery cleared.

## Accessibility

- Native search input, textareas, buttons, and checkboxes.
- Every target field has a concise `aria-label` without an additional visible
  label line.
- Source and target languages remain encoded through existing `lang-*` classes
  and appropriate language metadata where available.
- Focus uses the existing high-contrast drafting-blue ring.
- Search/filter position changes move focus only after explicit navigation.
- Edited and reviewed state use text as well as color.
- All meaningful small text uses a contrast-safe token; `--text-faint` is not
  used for essential row metadata.
- Reduced-motion behavior remains unchanged; no content visibility depends on
  animation.

## Performance

- No new dependency and no client-side editor framework.
- Search and status calculations operate on the existing extracted block
  structure.
- Review rows use `content-visibility: auto` with a reasonable intrinsic size
  to reduce offscreen rendering cost while retaining the simple full-document
  DOM model.
- No speculative virtualization. Add it only if measured large-document
  performance remains unacceptable.
- Recovery writes are debounced and run only when recovery is enabled.

## Error and Data-Safety Rules

- Never mutate the source blocks.
- Never clear review data before a successful DOCX build and download trigger.
- A shape mismatch fails before generation and returns to the review surface.
- Search and filter actions never alter document text.
- Revert acts on one paragraph or table cell only and is immediately visible.
- Recovery errors never block editing, review, or download.
- No document content is logged, placed in URLs, or sent anywhere except the
  existing translation request path.

## Acceptance Criteria

1. Full translation opens the harmonized `03 Review` workspace before download.
2. Paragraph source and draft cells share one aligned row boundary on desktop.
3. Row numbers match across source and draft; no visible accessibility label
   adds an extra line inside the draft field.
4. Mobile stacks each source directly above its paired draft inside one row
   group.
5. Search finds source and draft text and supports previous/next navigation.
6. Filters accurately distinguish edited state from explicit reviewed state.
7. Editing and reverting paragraphs and table cells update the canonical
   `reviewBlocks` without changing source blocks.
8. Downloaded DOCX content exactly reflects current draft edits and preserves
   existing marker, table-shape, font, and grid rules.
9. Build failure returns to review with edits intact.
10. Opt-in recovery survives reload, offers resume/discard, stays device-local,
    and clears on download, file change, explicit discard, or expiry.
11. Recovery failure is non-blocking and clearly explained.
12. The landing-page app preview and copy show the same visual review workflow.
13. `npm run check`, `npm run build`, and `npm run build:site` pass.
14. Browser verification covers desktop and 390 px mobile layouts, keyboard
    navigation, paragraph editing, table-cell editing, recovery, failure, and
    downloaded DOCX inspection.

## Implementation Constraints

- Svelte 5 and existing project conventions only.
- No new dependencies.
- Production code remains in `src/`; React UI-kit files remain references only.
- Canonical DOCX format values are unchanged, so `shared/format-spec.md` does
  not require modification.
- The implementation plan must route through the repository's `01-plan ->
  02-implement -> 03-verify` stage contracts.
