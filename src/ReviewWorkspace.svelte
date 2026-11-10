<script lang="ts">
  import { onDestroy } from 'svelte'
  import type { SourceBlock } from './document-extract'
  import type { LangPair } from './langs'
  import type { OutputFormat } from './output-name'
  import {
    isBlockEdited,
    replaceParagraphText,
    replaceTableCell,
    revertBlock,
    revertTableCell,
    visibleReviewIndices,
    type ReviewFilter,
  } from './review-model'
  import {
    countBySeverity,
    describeLocation,
    plural,
    parseGlossary,
    parsePatterns,
    qaFindings,
    type QaCache,
    type QaFinding,
    type QaSeverity,
    PATTERN_TIMEOUT_MESSAGE,
    PATTERN_UNAVAILABLE_MESSAGE,
    type ParseError,
  } from './qa-checks'
  import { PatternRunner, workerLike } from './qa-patterns'
  import PatternWorker from './qa-pattern-worker.ts?worker&inline'
  import { qaSettings } from './qa-settings.svelte'

  interface Props {
    sourceBlocks: SourceBlock[]
    draftBlocks: SourceBlock[]
    originalDraftBlocks: SourceBlock[]
    reviewed: Set<number>
    pair: LangPair
    fileName: string
    rowCount: number
    building: boolean
    recoveryEnabled: boolean
    recoveryStatus: 'off' | 'saving' | 'saved' | 'unavailable'
    outputFormat: OutputFormat
    onDraftChange: (next: SourceBlock[]) => void
    onReviewedChange: (next: Set<number>) => void
    onRecoveryChange: (enabled: boolean) => void
    onFormatChange: (format: OutputFormat) => void
    onDownload: () => void
  }

  let {
    sourceBlocks,
    draftBlocks,
    originalDraftBlocks,
    reviewed,
    pair,
    fileName,
    rowCount,
    building,
    recoveryEnabled,
    recoveryStatus,
    outputFormat,
    onDraftChange,
    onReviewedChange,
    onRecoveryChange,
    onFormatChange,
    onDownload,
  }: Props = $props()

  let glossary = $derived(parseGlossary(qaSettings.glossary))
  let patterns = $derived(parsePatterns(qaSettings.patterns))
  // Patterns run in a worker with a time limit, so a runaway expression cannot
  // freeze the page; results arrive later and bump patternVersion.
  let patternVersion = $state(0)
  const patternRunner = new PatternRunner({
    createWorker: () => workerLike(new PatternWorker()),
    onChange: () => patternVersion++,
  })
  onDestroy(() => patternRunner.dispose())
  let qaOptions = $derived.by(() => {
    void patternVersion
    patternRunner.setPatterns(patterns.patterns)
    return { pair, glossary: glossary.terms, patterns: patterns.patterns, patternMatches: patternRunner.matcher }
  })
  let patternRunErrors = $derived.by((): ParseError[] => {
    void qaOptions
    if (patternRunner.unavailable && patterns.lines.length > 0) {
      return [{ line: patterns.lines[0], message: PATTERN_UNAVAILABLE_MESSAGE }]
    }
    return [...patternRunner.timedOut].map((i) => ({ line: patterns.lines[i], message: PATTERN_TIMEOUT_MESSAGE }))
  })
  // Fresh cache whenever the options change; edits then only re-check the rows they touch.
  let qaCache = $derived.by((): QaCache => {
    void qaOptions
    return new Map()
  })
  let issues = $derived(qaFindings(sourceBlocks, draftBlocks, qaOptions, qaCache))
  let issueBlocks = $derived(new Set(issues.map((issue) => issue.location.blockIndex)))
  let issueCount = $derived(issueBlocks.size)
  let severityCounts = $derived(countBySeverity(issues))

  const SEVERITY_LABEL: Record<QaSeverity, string> = { error: 'Error', warning: 'Warning', info: 'Note' }

  function issuesFor(blockIndex: number): QaFinding[] {
    return issues.filter((issue) => issue.location.blockIndex === blockIndex)
  }

  function issueWhere(issue: QaFinding): string {
    return describeLocation(issue.location)
  }

  // Screen readers hear the counts once typing settles, through a polite live
  // region; the summary itself sits inside <details> and is not announced.
  const ANNOUNCE_DELAY_MS = 800
  let countsText = $derived(
    `${plural(severityCounts.error, 'error')}, ${plural(severityCounts.warning, 'warning')}, ${plural(severityCounts.info, 'note')}`,
  )
  let announcedCounts = $state('')
  let lastCountsText: string | null = null
  $effect(() => {
    const next = countsText
    if (lastCountsText === null) {
      // The first counts are on screen already; announce only later changes.
      lastCountsText = next
      return
    }
    if (next === lastCountsText) return
    const timer = setTimeout(() => {
      lastCountsText = next
      announcedCounts = `Checks: ${next}`
    }, ANNOUNCE_DELAY_MS)
    return () => clearTimeout(timer)
  })

  // Line errors wait until typing pauses, so a half-typed line does not fire
  // an alert on every key. Fixed lines clear at once. Keyed lists keep an
  // error that is still there from being inserted (and announced) again.
  const CONFIG_ERROR_DELAY_MS = 700
  let shownGlossaryErrors = $state<ParseError[]>([])
  let shownPatternErrors = $state<ParseError[]>([])
  function settleErrors(next: ParseError[], show: (errors: ParseError[]) => void) {
    if (next.length === 0) {
      show([])
      return
    }
    const timer = setTimeout(() => show(next), CONFIG_ERROR_DELAY_MS)
    return () => clearTimeout(timer)
  }
  $effect(() => settleErrors(glossary.errors, (errors) => (shownGlossaryErrors = errors)))
  $effect(() => settleErrors([...patterns.errors, ...patternRunErrors], (errors) => (shownPatternErrors = errors)))
  const errorKey = (error: ParseError) => `${error.line}:${error.message}`

  let query = $state('')
  let filter = $state<ReviewFilter>('all')
  let position = $state(0)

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
      row?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      row?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
    })
  }

  function updateParagraph(blockIndex: number, value: string) {
    onDraftChange(replaceParagraphText(draftBlocks, blockIndex, value))
  }

  function updateTableCell(blockIndex: number, rowIndex: number, cellIndex: number, value: string) {
    onDraftChange(replaceTableCell(draftBlocks, blockIndex, rowIndex, cellIndex, value))
  }

  function revertRow(blockIndex: number) {
    onDraftChange(revertBlock(draftBlocks, originalDraftBlocks, blockIndex))
  }

  function revertCell(blockIndex: number, rowIndex: number, cellIndex: number) {
    onDraftChange(revertTableCell(draftBlocks, originalDraftBlocks, blockIndex, rowIndex, cellIndex))
  }

  function toggleReviewed(blockIndex: number) {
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

<section class="review-workspace" aria-label="Review draft">
  <h2 class="workspace-title">Review your draft</h2>
  <p class="workspace-intro">Compare the original and translation below. Edit any draft text, then download when you’re ready.</p>

  <div class="review-filebar">
    <div>
      <strong>{fileName}</strong>
      <p>{pair.source.toUpperCase()} → {pair.target.toUpperCase()} · {rowCount} units</p>
    </div>
    <div class="download-group">
      <div class="format-toggle" role="group" aria-label="Output format">
        <button
          class="format-option"
          aria-pressed={outputFormat === 'docx'}
          disabled={building}
          onclick={() => onFormatChange('docx')}
        >DOCX</button>
        <button
          class="format-option"
          aria-pressed={outputFormat === 'html'}
          disabled={building}
          onclick={() => onFormatChange('html')}
        >HTML</button>
      </div>
      <button class="download" onclick={onDownload} disabled={building}>
        {building ? 'Building…' : `Download .${outputFormat}`}
      </button>
    </div>
  </div>

  <div class="review-toolbar">
    <label class="search-label">
      <span>Search source and draft</span>
      <input
        type="search"
        placeholder="Find a term or clause"
        bind:value={query}
        oninput={() => { position = 0 }}
      />
    </label>
    <div class="filters" aria-label="Review filters">
      <button aria-pressed={filter === 'all'} onclick={() => setFilter('all')}>All {allIndices.length}</button>
      <button aria-pressed={filter === 'edited'} onclick={() => setFilter('edited')}>Edited {editedCount}</button>
      <button aria-pressed={filter === 'reviewed'} onclick={() => setFilter('reviewed')}>Reviewed {reviewedCount}</button>
      <button aria-pressed={filter === 'needs-review'} onclick={() => setFilter('needs-review')}>Needs review {allIndices.length - reviewedCount}</button>
      <button aria-pressed={filter === 'issues'} onclick={() => setFilter('issues')}>Issues · {issueCount}</button>
    </div>
    <div class="row-nav">
      <button aria-label="Previous review row" onclick={() => goTo(currentPosition - 1)} disabled={currentPosition <= 0}>←</button>
      <span>{visibleIndices.length === 0 ? 0 : currentPosition + 1} / {visibleIndices.length}</span>
      <button aria-label="Next review row" onclick={() => goTo(currentPosition + 1)} disabled={currentPosition >= visibleIndices.length - 1}>→</button>
    </div>
  </div>

  <details class="qa-checks">
    <summary>
      Checks · <span class="qa-count severity-error">{plural(severityCounts.error, 'error')}</span>
      · <span class="qa-count severity-warning">{plural(severityCounts.warning, 'warning')}</span>
      · <span class="qa-count severity-info">{plural(severityCounts.info, 'note')}</span>
    </summary>
    <p class="qa-intro">Numbers, dates, times, URLs, emails, brackets, quotes, spacing and doubled words are checked on every row. Add glossary terms and patterns to check those too.</p>
    <div class="qa-inputs">
      <label>
        <span>Glossary · one per line: <code>source = target</code>, optional <code>| avoid: wrong, wrong</code></span>
        <textarea
          aria-label="Glossary terms"
          aria-invalid={shownGlossaryErrors.length > 0}
          aria-describedby={shownGlossaryErrors.length > 0 ? 'qa-glossary-errors' : undefined}
          placeholder="force majeure = 불가항력 | avoid: 포스 마죄르"
          bind:value={qaSettings.glossary}
          rows="3"
        ></textarea>
      </label>
      <label>
        <span>Patterns to keep · one regular expression per line</span>
        <textarea
          aria-label="Patterns to keep"
          aria-invalid={shownPatternErrors.length > 0}
          aria-describedby={shownPatternErrors.length > 0 ? 'qa-pattern-errors' : undefined}
          placeholder={'[A-Z]{2}-\\d{4}'}
          bind:value={qaSettings.patterns}
          rows="3"
        ></textarea>
      </label>
    </div>
    <div id="qa-glossary-errors">
      {#each shownGlossaryErrors as error (errorKey(error))}
        <p class="qa-config-error" role="alert">Glossary line {error.line}: {error.message}</p>
      {/each}
    </div>
    <div id="qa-pattern-errors">
      {#each shownPatternErrors as error (errorKey(error))}
        <p class="qa-config-error" role="alert">Pattern line {error.line}: {error.message}</p>
      {/each}
    </div>
  </details>
  <p class="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{announcedCounts}</p>

  {#if visibleIndices.length === 0}
    <div class="review-empty" role="status">
      <p>No review rows match this search and filter.</p>
      <button class="text-action" onclick={clearSearch}>clear search</button>
    </div>
  {:else}
    <div class="review-table">
      <div class="column-headings" aria-hidden="true">
        <span>Source · Original</span>
        <span>Draft · Translation</span>
      </div>
      {#each visibleIndices as blockIndex (blockIndex)}
        {@const sourceBlock = sourceBlocks[blockIndex]}
        {@const draftBlock = draftBlocks[blockIndex]}
        {@const originalBlock = originalDraftBlocks[blockIndex]}
        {@const displayRow = displayRowFor(blockIndex)}
        {@const edited = isBlockEdited(draftBlock, originalBlock)}
        <div class="review-row" id="review-row-{blockIndex}">
          <div class="review-source lang-{pair.source}">
            <div class="review-row-meta"><span>Row {displayRow} · Source</span><span>locked</span></div>
            {#if sourceBlock.kind === 'paragraph'}
              <div class="source-copy">{sourceBlock.text}</div>
            {:else}
              <table class="nested-table">
                <tbody>
                  {#each sourceBlock.rows as row}
                    <tr>{#each row as cell}<td>{cell}</td>{/each}</tr>
                  {/each}
                </tbody>
              </table>
            {/if}
          </div>

          <div class="review-target lang-{pair.target}" class:edited>
            <div class="review-row-meta">
              <span>Row {displayRow} · {draftStatus(blockIndex)}</span>
              {#if edited}<button class="text-action" onclick={() => revertRow(blockIndex)}>revert row</button>{/if}
            </div>
            {#if draftBlock.kind === 'paragraph'}
              <textarea
                aria-label="Draft translation for row {displayRow}"
                value={draftBlock.text}
                oninput={(event) => updateParagraph(blockIndex, event.currentTarget.value)}
                disabled={building}
                rows="2"
              ></textarea>
            {:else}
              <table class="nested-table draft-table">
                <tbody>
                  {#each draftBlock.rows as row, rowIndex}
                    <tr>
                      {#each row as cell, cellIndex}
                        <td class:cell-edited={cellEdited(blockIndex, rowIndex, cellIndex)}>
                          <textarea
                            aria-label="Draft translation for review row {displayRow}, table row {rowIndex + 1}, column {cellIndex + 1}"
                            value={cell}
                            oninput={(event) => updateTableCell(blockIndex, rowIndex, cellIndex, event.currentTarget.value)}
                            disabled={building}
                            rows="1"
                          ></textarea>
                          {#if cellEdited(blockIndex, rowIndex, cellIndex)}
                            <button class="text-action cell-revert" onclick={() => revertCell(blockIndex, rowIndex, cellIndex)}>revert cell</button>
                          {/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/if}
            {#if issuesFor(blockIndex).length > 0}
              <ul class="review-issues" aria-label="Checks for row {displayRow}">
                {#each issuesFor(blockIndex) as issue}
                  <li class="review-issue severity-{issue.severity}">
                    <span class="issue-severity">{SEVERITY_LABEL[issue.severity]}</span>
                    <span class="issue-message">Row {displayRow}: {issue.message}</span>
                    <span class="issue-where">{issueWhere(issue)}</span>
                  </li>
                {/each}
              </ul>
            {/if}
            <label class="reviewed-check">
              <input type="checkbox" checked={reviewed.has(blockIndex)} onchange={() => toggleReviewed(blockIndex)} disabled={building} />
              Reviewed
            </label>
          </div>
        </div>
      {/each}
    </div>
  {/if}

  <div class="review-footer">
    <label class="recovery-control">
      <input
        type="checkbox"
        checked={recoveryEnabled}
        onchange={(event) => onRecoveryChange(event.currentTarget.checked)}
        disabled={building}
      />
      Save a temporary recovery copy in this browser until download.
    </label>
    <span class:warning={recoveryStatus === 'unavailable'}>
      {#if recoveryStatus === 'saving'}
        saving on this device…
      {:else if recoveryStatus === 'saved'}
        saved on this device
      {:else if recoveryStatus === 'unavailable'}
        Local recovery is unavailable. Keep this tab open until download.
      {:else}
        changes stay in this tab
      {/if}
    </span>
  </div>
</section>

<style>
  .review-workspace {
    margin-top: var(--sp-5);
  }
  .workspace-title { margin: 0; font-family: var(--serif); font-size: var(--fs-display); font-weight: 600; }
  .workspace-intro { margin: var(--sp-2) 0 var(--sp-5); color: var(--text-muted); font-size: var(--fs-body); max-width: 70ch; }
  .review-filebar,
  .review-toolbar,
  .review-footer,
  .review-row-meta,
  .row-nav,
  .filters {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    flex-wrap: wrap;
  }
  .review-filebar {
    justify-content: space-between;
    padding: var(--sp-4);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-alt);
  }
  .review-filebar strong {
    display: block;
    overflow-wrap: anywhere;
  }
  .review-filebar p {
    margin: 0.2rem 0 0;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-muted);
  }
  .download-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .format-toggle {
    display: inline-flex;
  }
  .format-toggle .format-option {
    border-radius: 0;
    font-family: var(--mono);
    font-size: var(--fs-micro);
  }
  .format-toggle .format-option:first-child {
    border-radius: var(--r-sm) 0 0 var(--r-sm);
  }
  .format-toggle .format-option:last-child {
    border-radius: 0 var(--r-sm) var(--r-sm) 0;
    border-left: 0;
  }
  button,
  input,
  textarea {
    font: inherit;
  }
  button {
    min-height: var(--control-height);
    padding: 0.45rem 0.75rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-sm);
    color: var(--text);
    background: var(--bg-alt);
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    border-color: var(--ink-accent);
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  button.download {
    color: #fff;
    border-color: var(--ink-accent);
    background: var(--ink-accent);
  }
  button.download:hover:not(:disabled) {
    background: var(--ink-accent-hover);
  }
  button[aria-pressed='true'] {
    color: var(--ink-accent);
    border-color: var(--ink-accent);
    background: var(--ink-accent-wash);
  }
  button.text-action {
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    color: var(--ink-accent);
    background: transparent;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .review-toolbar {
    padding: var(--sp-4) 0;
    border-bottom: 1px solid var(--border);
  }
  .search-label {
    flex: 1 1 15rem;
    min-width: 0;
  }
  .search-label span {
    display: block;
    margin-bottom: 0.3rem;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-muted);
  }
  .search-label input {
    width: 100%;
    min-height: var(--control-height);
    padding: 0.45rem 0.65rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-sm);
    color: var(--text);
    background: var(--bg-alt);
  }
  .row-nav {
    margin-left: auto;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-muted);
  }
  .review-empty {
    padding: var(--sp-6);
    text-align: center;
    border-bottom: 1px solid var(--border);
  }
  .review-empty p {
    margin: 0 0 var(--sp-3);
  }
  .review-table {
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-alt);
  }
  .column-headings,
  .review-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 12px minmax(0, 1fr);
  }
  .column-headings {
    padding: 0.7rem 0;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--text-muted);
    background: var(--bg-elevated);
  }
  .column-headings span {
    padding: 0 var(--sp-4);
  }
  .column-headings span:last-child {
    grid-column: 3;
  }
  .review-row {
    content-visibility: auto;
    contain-intrinsic-size: 140px;
    border-top: 1px solid var(--border);
  }
  .review-source,
  .review-target {
    min-width: 0;
    padding: var(--sp-4);
    line-height: 1.55;
  }
  .review-target {
    grid-column: 3;
    border-left: 1px solid var(--border);
    background: var(--accent-soft);
  }
  .review-target.edited {
    background: var(--ink-accent-wash);
  }
  .review-row-meta {
    justify-content: space-between;
    margin-bottom: var(--sp-3);
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-muted);
  }
  .source-copy {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  textarea {
    width: 100%;
    min-height: 3.2rem;
    padding: 0.2rem 0.25rem;
    resize: vertical;
    border: 0;
    border-radius: var(--r-sm);
    color: var(--text);
    background: transparent;
    line-height: 1.55;
    field-sizing: content;
  }
  textarea:focus,
  input:focus-visible,
  button:focus-visible {
    outline: var(--focus-ring);
    outline-offset: var(--focus-offset);
  }
  .reviewed-check,
  .recovery-control {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }
  .reviewed-check {
    margin-top: var(--sp-3);
  }
  .nested-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  .nested-table td {
    padding: 0.45rem;
    border: 1px solid var(--border);
    vertical-align: top;
    overflow-wrap: anywhere;
  }
  .draft-table td.cell-edited {
    background: var(--ink-accent-wash);
  }
  .cell-revert {
    margin-top: 0.25rem;
    font-size: var(--fs-micro);
  }
  .review-footer {
    justify-content: space-between;
    padding: var(--sp-4);
    border: 1px solid var(--border);
    border-top: 0;
    border-radius: 0 0 var(--r-lg) var(--r-lg);
    background: var(--bg-elevated);
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }
  .review-footer .warning {
    color: var(--error);
  }
  .qa-checks {
    padding: var(--sp-3) 0;
    border-bottom: 1px solid var(--border);
    font-size: var(--fs-sm);
  }
  .qa-checks summary {
    cursor: pointer;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-muted);
  }
  .qa-intro {
    margin: var(--sp-2) 0;
    color: var(--text-muted);
  }
  .qa-inputs {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    gap: var(--sp-3);
  }
  .qa-inputs span {
    display: block;
    margin-bottom: 0.3rem;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-muted);
  }
  .qa-inputs textarea {
    border: 1px solid var(--border-strong);
    background: var(--bg-alt);
    font-family: var(--mono);
    font-size: var(--fs-sm);
  }
  .visually-hidden {
    position: absolute;
    width: 1px; height: 1px;
    padding: 0; margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .qa-config-error {
    margin: var(--sp-2) 0 0;
    color: var(--error);
  }
  .review-issues {
    margin: var(--sp-3) 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--fs-sm);
  }
  .review-issue {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 0.5rem;
    padding: 0.3rem 0.5rem;
    border-left: 3px solid var(--border-strong);
    background: var(--warning-bg, #fff8e8);
  }
  .review-issue + .review-issue {
    margin-top: 0.25rem;
  }
  .review-issue.severity-error {
    border-left-color: var(--error);
  }
  .issue-severity {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .severity-error .issue-severity,
  .qa-count.severity-error {
    color: var(--error);
  }
  .issue-where {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-muted);
  }
  @media (max-width: 640px) {
    .review-filebar {
      align-items: stretch;
      flex-direction: column;
    }
    .download-group { width: 100%; }
    .download-group .download { flex: 1; width: auto; }
    button.download {
      width: 100%;
    }
    .row-nav {
      margin-left: 0;
    }
    .column-headings {
      display: none;
    }
    .review-row {
      grid-template-columns: 1fr;
    }
    .review-target {
      grid-column: 1;
      border-top: 1px solid var(--border);
      border-left: 0;
    }
    .review-footer {
      align-items: flex-start;
      flex-direction: column;
    }
  }
</style>
