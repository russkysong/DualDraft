<script lang="ts">
  import type { SourceBlock } from './document-extract'
  import { tick } from 'svelte'
  import { LANGS, type LangPair } from './langs'
  import { outputFileName, type OutputFormat, type OutputKind } from './output-name'
  import { reviewIssues, type ReviewIssue } from './review-checks'
  import { splitArticleParagraph, paragraphIndentCss, paragraphIndentation, translatedArticleBody, translatedArticleHeading, type IndentationMode } from './indentation'
  import { paragraphAlignment, sourceRunStyle, translatedHighlightRuns } from './source-format'
  import {
    isBlockEdited,
    replaceParagraphText,
    replaceTableCell,
    revertBlock,
    revertTableCell,
    visibleReviewIndices,
    type ReviewFilter,
  } from './review-model'

  interface Props {
    sourceBlocks: SourceBlock[]
    draftBlocks: SourceBlock[]
    originalDraftBlocks: SourceBlock[]
    reviewed: Set<number>
    pair: LangPair
    fileName: string
    outputBase: string
    outputKind: OutputKind
    lastDownloadName: string | null
    building: boolean
    recoveryEnabled: boolean
    recoveryStatus: 'off' | 'saving' | 'saved' | 'unavailable'
    outputFormat: OutputFormat
    indentation?: IndentationMode
    onIndentationChange?: (mode: IndentationMode) => void
    onDraftChange: (next: SourceBlock[]) => void
    onReviewedChange: (next: Set<number>) => void
    onRecoveryChange: (enabled: boolean) => void
    onFormatChange: (format: OutputFormat) => void
    onOutputBase: (value: string) => void
    onNewDocument: () => void
    onDownload: () => void
    /** Re-run the engine for one row; the fresh draft replaces the row. */
    onRetranslate?: (blockIndex: number) => void
    /** The row currently being re-translated, if any. */
    retranslatingRow?: number | null
    /** Last re-translate error, shown under its row. */
    retranslateFailure?: { blockIndex: number; message: string } | null
  }

  let {
    sourceBlocks,
    draftBlocks,
    originalDraftBlocks,
    reviewed,
    pair,
    fileName,
    outputBase,
    outputKind,
    lastDownloadName,
    building,
    recoveryEnabled,
    recoveryStatus,
    outputFormat,
    indentation = 'original',
    onIndentationChange,
    onDraftChange,
    onReviewedChange,
    onRecoveryChange,
    onFormatChange,
    onOutputBase,
    onNewDocument,
    onDownload,
    onRetranslate,
    retranslatingRow = null,
    retranslateFailure = null,
  }: Props = $props()

  let query = $state('')
  let filter = $state<ReviewFilter>('all')
  let position = $state(0)
  let editingHighlightRow = $state<number>()
  let toolbarHeight = $state(0)
  let filterSelect: HTMLSelectElement
  const contentLang = { kr: 'ko', en: 'en', ru: 'ru', jp: 'ja' }

  let issues = $derived(reviewIssues(sourceBlocks, draftBlocks, pair))
  let issueBlocks = $derived(new Set(issues.map((issue) => issue.blockIndex)))
  let allIndices = $derived(visibleReviewIndices({
    source: sourceBlocks,
    draft: draftBlocks,
    original: originalDraftBlocks,
    reviewed,
    query: '',
    filter: 'all',
  }))
  let visibleIndices = $derived(visibleReviewIndices({
    source: sourceBlocks,
    draft: draftBlocks,
    original: originalDraftBlocks,
    reviewed,
    query,
    filter,
    issueBlocks,
  }))
  let editedCount = $derived(allIndices.filter((i) => isBlockEdited(draftBlocks[i], originalDraftBlocks[i])).length)
  let reviewedCount = $derived(allIndices.filter((i) => reviewed.has(i)).length)
  let issueCount = $derived(issueBlocks.size)

  function issuesFor(blockIndex: number): ReviewIssue[] {
    return issues.filter((issue) => issue.blockIndex === blockIndex)
  }
  let currentPosition = $derived(visibleIndices.length === 0 ? 0 : Math.min(position, visibleIndices.length - 1))

  $effect(() => {
    if (position >= visibleIndices.length) position = Math.max(0, visibleIndices.length - 1)
  })

  function displayRowFor(blockIndex: number): number {
    return allIndices.indexOf(blockIndex) + 1
  }

  function setFilter(next: ReviewFilter) {
    filter = next
    position = 0
  }

  function clearSearch() {
    query = ''
    filter = 'all'
    position = 0
  }

  function goTo(next: number) {
    if (visibleIndices.length === 0) return
    position = Math.max(0, Math.min(next, visibleIndices.length - 1))
    const blockIndex = visibleIndices[position]
    requestAnimationFrame(() => {
      const row = document.getElementById(`review-row-${blockIndex}`)
      const editor = row?.querySelector<HTMLElement>('textarea, .edit-highlighted')
      editor?.scrollIntoView({ block: 'start', behavior: 'auto' })
      editor?.focus({ preventScroll: true })
    })
  }

  async function editHighlighted(blockIndex: number) {
    editingHighlightRow = blockIndex
    await tick()
    document.getElementById(`review-draft-${blockIndex}`)?.focus()
  }

  function updateParagraph(blockIndex: number, value: string) {
    onDraftChange(replaceParagraphText(draftBlocks, blockIndex, value))
  }

  function updateTableCell(blockIndex: number, rowIndex: number, cellIndex: number, value: string) {
    onDraftChange(replaceTableCell(draftBlocks, blockIndex, rowIndex, cellIndex, value))
  }

  async function retainRowFocus(blockIndex: number) {
    const previousPosition = visibleIndices.indexOf(blockIndex)
    await tick()
    if (visibleIndices.includes(blockIndex)) return
    if (visibleIndices.length) goTo(Math.min(previousPosition, visibleIndices.length - 1))
    else filterSelect?.focus()
  }

  function revertRow(blockIndex: number) {
    void retainRowFocus(blockIndex)
    onDraftChange(revertBlock(draftBlocks, originalDraftBlocks, blockIndex))
  }

  function revertCell(blockIndex: number, rowIndex: number, cellIndex: number) {
    void retainRowFocus(blockIndex)
    onDraftChange(revertTableCell(draftBlocks, originalDraftBlocks, blockIndex, rowIndex, cellIndex))
  }

  function toggleReviewed(blockIndex: number) {
    void retainRowFocus(blockIndex)
    const next = new Set(reviewed)
    if (next.has(blockIndex)) next.delete(blockIndex)
    else next.add(blockIndex)
    onReviewedChange(next)
  }

  function cellEdited(blockIndex: number, rowIndex: number, cellIndex: number): boolean {
    const draft = draftBlocks[blockIndex]
    const original = originalDraftBlocks[blockIndex]
    return draft?.kind === 'table'
      && original?.kind === 'table'
      && draft.rows[rowIndex]?.[cellIndex] !== original.rows[rowIndex]?.[cellIndex]
  }

  function draftStatus(blockIndex: number): string {
    if (isBlockEdited(draftBlocks[blockIndex], originalDraftBlocks[blockIndex])) return 'Edited draft'
    if (reviewed.has(blockIndex)) return 'Reviewed draft'
    return 'Machine draft'
  }
</script>

{#snippet reviewStatus(blockIndex: number, displayRow: number)}
  {#if retranslateFailure?.blockIndex === blockIndex}
    <p class="review-issue" role="alert">Row {displayRow}: {retranslateFailure.message}</p>
  {/if}
  {#each issuesFor(blockIndex) as issue}
    <p class="review-issue">Row {displayRow}{#if issue.cell}{' · '}Table row {issue.cell.row}, column {issue.cell.column}{/if}: {issue.message}</p>
  {/each}
  <label class="reviewed-check">
    <input type="checkbox" checked={reviewed.has(blockIndex)} onchange={() => toggleReviewed(blockIndex)} disabled={building} />
    Reviewed
  </label>
{/snippet}

<section class="review-workspace" aria-label="Review draft" style:--toolbar-height={`${toolbarHeight}px`}>
  <header class="workspace-heading">
    <div>
      <h2 class="workspace-title">Review your draft</h2>
      <p class="document-identity">{fileName}</p>
    </div>
    <button class="new-document" onclick={onNewDocument} disabled={building}>New document</button>
  </header>

  <div class="review-recovery">
    <label class="recovery-control">
      <input type="checkbox" checked={recoveryEnabled}
        onchange={(event) => onRecoveryChange(event.currentTarget.checked)} disabled={building} />
      Keep a temporary recovery copy until download
    </label>
    <span role="status" class:warning={recoveryStatus === 'unavailable'}>
      {#if recoveryStatus === 'saving'}Saving in this browser…
      {:else if recoveryStatus === 'saved'}Saved in this browser
      {:else if recoveryStatus === 'unavailable'}Recovery unavailable. Keep this tab open.
      {:else}Changes stay in this tab{/if}
    </span>
  </div>

  {#if lastDownloadName}
    <p class="download-receipt" role="status">
      <strong>Download started.</strong> {lastDownloadName}
      <span>Check your browser’s Downloads. You can keep editing and download again.</span>
    </p>
  {/if}

  <div class="review-controls" bind:clientHeight={toolbarHeight}>
    <div class="review-actionbar">
      <p class="review-summary">{LANGS[pair.source].label} → {LANGS[pair.target].label}
        <span>{reviewedCount} of {allIndices.length} rows reviewed</span>
      </p>
      <div class="download-group">
        <label class="indentation-setting"><span>Indentation</span>
          <select aria-label="Indentation" value={indentation} disabled={building}
            onchange={(event) => onIndentationChange?.(event.currentTarget.value as IndentationMode)}>
            <option value="original">Compact (max one level)</option>
            <option value="none">No indentation</option>
          </select>
        </label>
        <div class="format-toggle" role="group" aria-label="Output format">
          <button class="format-option" aria-pressed={outputFormat === 'docx'} disabled={building}
            onclick={() => onFormatChange('docx')}>DOCX</button>
          <button class="format-option" aria-pressed={outputFormat === 'html'} disabled={building}
            onclick={() => onFormatChange('html')}>HTML</button>
        </div>
        <button class="download" onclick={onDownload} disabled={building}>
          {building ? 'Building…' : `Download .${outputFormat}`}
        </button>
      </div>
    </div>
    <div class="review-toolbar">
      <label class="search-label">
        <span>Search source and draft</span>
        <input type="search" placeholder="Find a term or clause" bind:value={query} oninput={() => { position = 0 }} />
      </label>
      <label class="filter-label">
        <span>Show rows</span>
        <select aria-label="Show rows" bind:this={filterSelect} value={filter} onchange={(event) => setFilter(event.currentTarget.value as ReviewFilter)}>
          <option value="all">All · {allIndices.length}</option>
          <option value="edited">Edited · {editedCount}</option>
          <option value="reviewed">Reviewed · {reviewedCount}</option>
          <option value="needs-review">Needs review · {allIndices.length - reviewedCount}</option>
          <option value="issues">Issues · {issueCount}</option>
        </select>
      </label>
      <div class="row-nav">
        <button aria-label="Previous review row" onclick={() => goTo(currentPosition - 1)} disabled={currentPosition <= 0}>
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m12 5-5 5 5 5" /></svg>
        </button>
        <span aria-live="polite">{visibleIndices.length === 0 ? 0 : currentPosition + 1} / {visibleIndices.length}</span>
        <button aria-label="Next review row" onclick={() => goTo(currentPosition + 1)} disabled={currentPosition >= visibleIndices.length - 1}>
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m8 5 5 5-5 5" /></svg>
        </button>
      </div>
    </div>
    <details class="output-options">
      <summary>Document name</summary>
      <label>
        <span>Download name</span>
        <input value={outputBase} oninput={(event) => onOutputBase(event.currentTarget.value)} disabled={building} />
      </label>
      <p>{outputFileName(outputBase, pair, outputKind, outputFormat)}</p>
    </details>
  </div>

  {#if visibleIndices.length === 0}
    <div class="review-empty" role="status">
      <p>No review rows match this search and filter.</p>
      <button class="text-action" onclick={clearSearch}>Clear search and filters</button>
    </div>
  {:else}
    <div class="review-table">
      <div class="column-headings" aria-hidden="true">
        <span>{LANGS[pair.source].label} · Original</span>
        <span>{LANGS[pair.target].label} · Editable draft</span>
      </div>
      {#each visibleIndices as blockIndex (blockIndex)}
        {@const sourceBlock = sourceBlocks[blockIndex]}
        {@const sourceArticle = splitArticleParagraph(sourceBlock)}
        {@const draftBlock = draftBlocks[blockIndex]}
        {@const draftText = draftBlock.kind === 'paragraph'
          ? sourceArticle ? translatedArticleBody(sourceArticle, draftBlock.text) : draftBlock.text
          : ''}
        {@const draftHighlight = translatedHighlightRuns(sourceArticle?.body ?? sourceBlock, draftText)}
        {@const targetHeading = sourceArticle && translatedArticleHeading(sourceArticle.heading.text, pair.target)}
        {@const originalBlock = originalDraftBlocks[blockIndex]}
        {@const displayRow = displayRowFor(blockIndex)}
        {@const edited = isBlockEdited(draftBlock, originalBlock)}
        <div class="review-row" id="review-row-{blockIndex}">
          <div class="review-source lang-{pair.source}" class:table-heading={sourceBlock.kind === 'table'}>
            <div class="review-row-meta"><span>Row {displayRow} · Source
              {#if sourceBlock.kind === 'paragraph' && (sourceBlock.marker || sourceArticle)}<span class="outline-marker" title="Original numbering">{#if sourceArticle?.heading.runs?.length}{#each sourceArticle.heading.runs as run}<span style={sourceRunStyle(run)}>{run.text}</span>{/each}{:else}{sourceArticle?.heading.text ?? sourceBlock.marker}{/if}</span>{/if}
            </span></div>
            {#if sourceBlock.kind === 'paragraph'}
              <div class="source-copy" style={paragraphIndentCss(sourceBlock, indentation)}
                style:text-align={paragraphAlignment(sourceArticle?.body ?? sourceBlock)} lang={contentLang[pair.source]}>
                {#if (sourceArticle?.body.runs ?? sourceBlock.runs)?.length}
                  {#each (sourceArticle?.body.runs ?? sourceBlock.runs ?? []) as run}<span style={sourceRunStyle(run)}>{run.text}</span>{/each}
                {:else}{sourceArticle?.body.text ?? sourceBlock.text}{/if}
              </div>
            {/if}
          </div>

          <div class="review-target lang-{pair.target}" class:edited class:table-heading={sourceBlock.kind === 'table'}>
            <div class="review-row-meta">
              <span>Row {displayRow} · {draftStatus(blockIndex)}
                {#if sourceBlock.kind === 'paragraph' && (sourceBlock.marker || sourceArticle)}<span class="outline-marker" title={sourceArticle ? 'Article heading' : 'Original numbering'}
                  style={sourceArticle && targetHeading ? sourceRunStyle(translatedHighlightRuns(sourceArticle.heading, targetHeading)?.[0] ?? { text: '' }) : undefined}>{targetHeading || sourceBlock.marker}</span>{/if}
              </span>
              <span class="row-actions">
                {#if edited}<button class="text-action" onclick={() => revertRow(blockIndex)}>revert row</button>{/if}
                {#if onRetranslate}<button class="text-action" aria-label="Re-translate row {displayRow}"
                  title={edited ? 'Replaces your edits in this row with a new machine draft' : 'Ask the engine for a new draft of this row'}
                  onclick={() => onRetranslate(blockIndex)}
                  disabled={building || retranslatingRow !== null}>{retranslatingRow === blockIndex ? 're-translating…' : 're-translate'}</button>{/if}
              </span>
            </div>
            {#if draftBlock.kind === 'paragraph'}
              <div class="draft-copy" style={paragraphIndentCss(sourceBlock, indentation)}
                style:text-align={paragraphAlignment(sourceArticle?.body ?? sourceBlock)}
                style:--hanging={`${(paragraphIndentation(sourceBlock, indentation)?.hanging ?? 0) / 20}pt`}>
              {#if draftHighlight && editingHighlightRow !== blockIndex}
                <div class="source-copy" lang={contentLang[pair.target]}>{#each draftHighlight as run}<span style={sourceRunStyle(run)}>{run.text}</span>{/each}</div>
                <button class="text-action edit-highlighted" aria-label="Edit translation for row {displayRow}"
                  onclick={() => editHighlighted(blockIndex)} disabled={building}>Edit text</button>
              {:else}
              <textarea id="review-draft-{blockIndex}" lang={contentLang[pair.target]}
                aria-label="Draft translation for row {displayRow}"
                value={draftText}
                onblur={() => { if (editingHighlightRow === blockIndex) editingHighlightRow = undefined }}
                oninput={(event) => updateParagraph(blockIndex, event.currentTarget.value)}
                disabled={building}
                rows="2"
              ></textarea>
              {/if}
              </div>
              {@render reviewStatus(blockIndex, displayRow)}
            {/if}
          </div>
          {#if sourceBlock.kind === 'table' && draftBlock.kind === 'table'}
            {@const columnCount = Math.max(1, ...sourceBlock.rows.map(row => row.length), ...draftBlock.rows.map(row => row.length))}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex (The scroll region needs focus for keyboard horizontal navigation.) -->
            <div class="paired-table-wrap" role="region" aria-label="Paired table for review row {displayRow}" tabindex="0">
              <table class="paired-table">
                <colgroup>
                  {#each Array(columnCount) as _}<col style:width={`${49 / columnCount}%`} />{/each}
                  <col style:width="2%" />
                  {#each Array(columnCount) as _}<col style:width={`${49 / columnCount}%`} />{/each}
                </colgroup>
                <thead><tr><th colspan={columnCount}>{LANGS[pair.source].label} · Original</th><td class="pair-gap"></td><th colspan={columnCount}>{LANGS[pair.target].label} · Editable draft</th></tr></thead>
                <tbody>
                  {#each Array(Math.max(sourceBlock.rows.length, draftBlock.rows.length)) as _, rowIndex}
                    <tr data-paired-row={rowIndex}>
                      {#each Array(columnCount) as _, cellIndex}<td class="source-cell lang-{pair.source}" lang={contentLang[pair.source]}>{sourceBlock.rows[rowIndex]?.[cellIndex] ?? ''}</td>{/each}
                      <td class="pair-gap"></td>
                      {#each Array(columnCount) as _, cellIndex}
                        <td class="lang-{pair.target}" class:cell-edited={cellEdited(blockIndex, rowIndex, cellIndex)}>
                          {#if cellIndex < (draftBlock.rows[rowIndex]?.length ?? 0)}
                            <textarea lang={contentLang[pair.target]}
                              aria-label="Draft translation for review row {displayRow}, table row {rowIndex + 1}, column {cellIndex + 1}"
                              value={draftBlock.rows[rowIndex][cellIndex]}
                              oninput={(event) => updateTableCell(blockIndex, rowIndex, cellIndex, event.currentTarget.value)}
                              disabled={building} rows="1"></textarea>
                            {#if cellEdited(blockIndex, rowIndex, cellIndex)}<button class="text-action cell-revert" onclick={() => revertCell(blockIndex, rowIndex, cellIndex)}>revert cell</button>{/if}
                          {/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
            <div class="review-target table-review-status">{@render reviewStatus(blockIndex, displayRow)}</div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

</section>

<style>
  .review-workspace { --review-label: 0.875rem; --review-scroll-offset: calc(var(--toolbar-height) + 16px); }
  .workspace-heading, .review-actionbar, .review-toolbar, .review-recovery, .review-row-meta, .row-nav, .download-group {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
  }
  .workspace-heading { justify-content: space-between; align-items: flex-start; margin-bottom: var(--sp-3); }
  .workspace-heading > div { min-width: 0; }
  .workspace-title { margin: 0; font: 600 var(--fs-display)/1.2 var(--serif); }
  .document-identity { margin: var(--sp-2) 0 0; color: var(--text-muted); font-size: var(--fs-sm); overflow-wrap: anywhere; }
  .new-document { flex-shrink: 0; }
  .review-recovery { justify-content: space-between; flex-wrap: wrap; margin-bottom: var(--sp-4); color: var(--text-muted); font-size: var(--fs-sm); }
  .review-recovery .warning { color: var(--error); }
  .download-receipt { margin: 0 0 var(--sp-4); padding: var(--sp-3) 0; border-block: 1px solid var(--border); font-size: var(--fs-sm); overflow-wrap: anywhere; }
  .download-receipt span { display: block; color: var(--text-muted); }
  .review-controls { position: sticky; top: 0; z-index: 2; padding: var(--sp-3) 0; background: var(--bg); border-bottom: 1px solid var(--border-strong); }
  .review-controls:has(details[open]) { position: static; }
  .review-actionbar { justify-content: space-between; align-items: flex-end; }
  .review-summary { margin: 0; font-weight: 500; }
  .review-summary span { display: block; margin-top: 0.15rem; font-weight: 400; font-size: var(--fs-sm); color: var(--text-muted); }
  .download-group { flex-wrap: wrap; align-items: flex-end; gap: var(--sp-2); }
  .indentation-setting { display: flex; flex-direction: column; align-items: flex-start; gap: 0.3rem; font: var(--review-label)/1.5 var(--sans); color: var(--text-muted); }
  .indentation-setting select { padding: 0.45rem 0.5rem; font: var(--fs-sm)/1.5 var(--sans); }
  .format-toggle { display: inline-flex; }
  .format-option { border-radius: 0; font-size: var(--fs-sm); }
  .format-option:first-child { border-radius: var(--r-sm) 0 0 var(--r-sm); }
  .format-option:last-child { border-radius: 0 var(--r-sm) var(--r-sm) 0; border-left: 0; }
  button, input, textarea, select { font: inherit; }
  .row-actions { display: inline-flex; gap: 0.75rem; }
  button, select, input:not([type='checkbox']) { min-height: var(--control-height); border: 1px solid var(--border-strong); border-radius: var(--r-sm); color: var(--text); background: var(--bg-alt); }
  button { padding: 0.45rem 0.75rem; cursor: pointer; }
  button:hover:not(:disabled) { border-color: var(--ink-accent); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.download { color: #fff; border-color: var(--ink-accent); background: var(--ink-accent); }
  button.download:hover:not(:disabled) { background: var(--ink-accent-hover); }
  button[aria-pressed='true'] { color: var(--ink-accent); border-color: var(--ink-accent); background: var(--ink-accent-wash); }
  button.text-action { min-height: 0; padding: 0; border: 0; border-radius: 0; color: var(--ink-accent); background: transparent; text-decoration: underline; text-underline-offset: 3px; }
  .review-toolbar { align-items: flex-end; margin-top: var(--sp-3); }
  .search-label { flex: 1; min-width: 0; }
  .search-label span, .filter-label span, .output-options label span { display: block; margin-bottom: 0.3rem; font-size: var(--review-label); color: var(--text-muted); }
  .search-label input, .output-options input { width: 100%; padding: 0.45rem 0.65rem; }
  .filter-label select { padding: 0.45rem 2rem 0.45rem 0.65rem; max-width: 100%; }
  .row-nav { gap: var(--sp-2); font-variant-numeric: tabular-nums; font-size: var(--fs-sm); color: var(--text-muted); white-space: nowrap; }
  .row-nav button { display: inline-flex; align-items: center; justify-content: center; width: var(--control-height); padding: 0; }
  .output-options { font-size: var(--fs-sm); }
  .output-options summary { cursor: pointer; width: fit-content; align-content: center; color: var(--text-muted); }
  .output-options label { display: block; max-width: 32rem; }
  .output-options p { margin: var(--sp-2) 0 0; color: var(--text-muted); overflow-wrap: anywhere; }
  .review-empty { padding: var(--sp-6); text-align: center; border-bottom: 1px solid var(--border); }
  .review-empty p { margin: 0 0 var(--sp-3); }
  .review-table { overflow: hidden; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-alt); margin-top: var(--sp-4); }
  .column-headings, .review-row { display: grid; grid-template-columns: minmax(0, 1fr) 12px minmax(0, 1fr); }
  .column-headings { padding: 0.7rem 0; font-size: var(--review-label); font-weight: 500; color: var(--text-muted); background: var(--bg-elevated); }
  .column-headings span { padding: 0 var(--sp-4); }
  .column-headings span:last-child { grid-column: 3; }
  .review-row { content-visibility: auto; contain-intrinsic-size: 140px; border-top: 1px solid var(--border); scroll-margin-top: var(--review-scroll-offset); }
  .review-source, .review-target { min-width: 0; padding: var(--sp-4); line-height: 1.65; font-size: 1.05rem; }
  .review-target { grid-column: 3; border-left: 1px solid var(--border); }
  .review-target.edited { background: var(--ink-accent-wash); }
  .review-row-meta { justify-content: space-between; flex-wrap: wrap; margin-bottom: var(--sp-3); font-family: var(--sans); font-size: var(--review-label); color: var(--text-muted); }
  .source-copy { white-space: pre-wrap; overflow-wrap: anywhere; }
  .draft-copy textarea { display: block; text-align: inherit; text-indent: inherit; padding: 0 0.25rem 0 var(--hanging); margin-left: calc(-1 * var(--hanging)); width: calc(100% + var(--hanging)); }
  textarea { width: 100%; min-height: 3.2rem; padding: 0.2rem 0.25rem; resize: vertical; border: 0; border-radius: var(--r-sm); color: var(--text); background: transparent; line-height: 1.65; field-sizing: content; scroll-margin-top: var(--review-scroll-offset); }
  textarea:focus, input:focus-visible, button:focus-visible, select:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  .reviewed-check, .recovery-control { display: inline-flex; align-items: center; gap: 0.45rem; font: var(--fs-sm)/1.5 var(--sans); color: var(--text-muted); }
  .review-issue { margin: var(--sp-2) 0 0; font: var(--fs-sm)/1.4 var(--sans); color: var(--text-muted); }
  .reviewed-check { margin-top: var(--sp-3); min-height: 32px; }
  .outline-marker { margin-inline-start: 0.6rem; color: var(--text); font: 1rem/1.2 var(--serif); font-variant-numeric: tabular-nums; }
  .table-heading { padding-bottom: var(--sp-2); }
  .table-heading .review-row-meta { margin-bottom: 0; }
  .paired-table-wrap { grid-column: 1 / -1; min-width: 0; max-width: 100%; overflow-x: auto; padding: 0 var(--sp-4); }
  .paired-table { width: 100%; min-width: 40rem; border-collapse: collapse; table-layout: fixed; font-size: 1.05rem; line-height: 1.65; }
  .paired-table td, .paired-table th { text-align: left; padding: 0.45rem; border: 1px solid var(--border); vertical-align: top; overflow-wrap: anywhere; }
  .paired-table td.source-cell { white-space: pre-wrap; }
  .paired-table th { text-align: left; font: 500 var(--review-label)/1.5 var(--sans); background: var(--bg-elevated); }
  .paired-table td.pair-gap { border: 0; padding: 0; background: var(--bg-alt); }
  .paired-table textarea { display: block; min-height: var(--control-height); padding: 0; }
  .paired-table td.cell-edited { background: var(--ink-accent-wash); }
  .table-review-status { padding-top: 0; }
  .cell-revert { margin-top: 0.25rem; font-size: var(--review-label); }
  @media (max-width: 640px) {
    .review-workspace { --review-scroll-offset: 16px; }
    .review-controls { position: static; }
    .workspace-heading { gap: var(--sp-2); }
    .workspace-title { font-size: var(--fs-h1); }
    .new-document { font-size: var(--fs-sm); }
    .review-recovery { gap: var(--sp-1); }
    .review-actionbar { flex-wrap: wrap; }
    .review-summary { display: flex; flex-wrap: wrap; column-gap: var(--sp-3); font-size: var(--fs-sm); }
    .review-summary span { margin-top: 0; }
    .download-group { width: 100%; }
    .download-group .download { flex: 1; }
    .indentation-setting { flex-basis: 100%; }
    .indentation-setting select { width: 100%; }
    .review-toolbar { flex-wrap: wrap; gap: var(--sp-2); }
    .search-label { flex-basis: 100%; }
    .filter-label { flex: 1; min-width: 0; }
    .filter-label select { width: 100%; }
    .filter-label span { display: none; }
    .column-headings { display: none; }
    .review-row { grid-template-columns: 1fr; }
    .review-target { grid-column: 1; border-top: 1px solid var(--border); border-left: 0; }
  }
  @media (max-height: 500px) {
    .review-workspace { --review-scroll-offset: 16px; }
    .review-controls { position: static; }
  }
  @media (pointer: coarse) {
    .reviewed-check, .recovery-control { min-height: var(--control-height); }
  }
</style>
