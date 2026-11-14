<script lang="ts">
  import type { Job } from './jobs'

  // Presentational detail panel for a single document's flow: the loaded-file
  // action row (translate / preview / skeleton / cancel) and the rich live
  // loading center (progress ring, stat tiles, pace sparkline, live row sheet).
  // ALL state, timing, and the engine call stay in the parent — this component
  // only renders what it is handed and invokes the callbacks it is given. Per-job
  // timing/progress wiring (binding these to `job` directly) is a later task.
  let {
    job,
    // ---- live run state the panel renders ----
    translating,
    previewing,
    generating,
    jobPhase,
    progress,
    // ---- timing / throughput values (computed in the parent) ----
    engineLabel,
    throughputPpm,
    latencySeries,
    etaLabel,
    etaDisplay,
    displayPct,
    readyAt,
    elapsedMs,
    tipIndex,
    tipMessages,
    // ---- live preview rows ----
    liveItems,
    expandedItems,
    recentlyCopied,
    // ---- display helpers (computed in the parent) ----
    translatableCount,
    previewCount,
    disabledReason,
    formatHms,
    sparkPath,
    // ---- action callbacks ----
    lastDownloadName,
    onTranslate,
    onDownload,
    onPreview,
    onSkeleton,
    onCancel,
    onToggleExpand,
    onCopy,
    paused,
    pauseReason = null,
    onResume,
    floorUsed,
    onOutputBase,
    outputFormat = 'docx',
    outputKind = 'translation',
    showPreview = true,
    showSkeleton = true,
    reviewBeforeDownload = false,
  }: {
    job: Job
    translating: boolean
    previewing: boolean
    generating: boolean
    jobPhase: 'translating' | 'review' | 'building' | 'complete' | null
    progress: { done: number; total: number } | null
    engineLabel: string
    throughputPpm: number | null
    latencySeries: number[]
    etaLabel: string
    etaDisplay: string
    /** Time+work blended percent for the ring/bar (parent-computed). */
    displayPct: number
    readyAt: string
    elapsedMs: number
    tipIndex: number
    tipMessages: string[]
    liveItems: Array<{ index: number; source: string; translation: string }>
    expandedItems: Set<number>
    recentlyCopied: number | null
    translatableCount: number
    previewCount: number
    disabledReason: () => string | null
    formatHms: (ms: number) => string
    sparkPath: (series: number[], w: number, h: number) => string
    lastDownloadName: string | null
    onTranslate: () => void
    onDownload?: () => void
    onPreview: () => void
    onSkeleton: () => void
    onCancel: () => void
    onToggleExpand: (idx: number) => void
    onCopy: (idx: number, text: string) => void
    paused: boolean
    /** offline = connection lost; engine = translation service paused mid-job */
    pauseReason?: 'offline' | 'engine' | null
    onResume: () => void
    floorUsed: boolean
    onOutputBase: (value: string) => void
    /** Extension shown next to the editable base name. */
    outputFormat?: 'docx' | 'html'
    /** Translation vs Fast download kind (skeleton uses its own action). */
    outputKind?: 'translation' | 'fast' | 'skeleton'
    /** Offline multi-file lanes show Preview sample before full translate. */
    showPreview?: boolean
    /** Multi-file can still generate a skeleton .docx offline. */
    showSkeleton?: boolean
    /** Hosted flow opens an editable draft before downloading. */
    reviewBeforeDownload?: boolean
  } = $props()

  // Source/target language ids for the per-language font classes on the live
  // sheet (the `lang-*` rules are global in app.css because the class is dynamic).
  let pair = $derived(job.pair)
  let outputSuffix = $derived(
    pair
      ? `.${pair.source}-${pair.target}${
          outputKind === 'fast' ? '.fast' : outputKind === 'skeleton' ? '.skeleton' : ''
        }.${outputFormat}`
      : `.${outputFormat}`,
  )
  let blocksLength = $derived(job.blocks?.length ?? 0)
</script>

<label class="output-name">
  <span class="output-name-label">Document name</span>
  <span class="output-name-control">
    <input
      value={job.outputBase}
      oninput={(event) => onOutputBase(event.currentTarget.value)}
      disabled={translating || previewing || generating || paused || jobPhase === 'building' || jobPhase === 'complete'}
      aria-describedby={`output-suffix-${job.id}`}
    />
    <span class="output-name-suffix" id={`output-suffix-${job.id}`}>{outputSuffix}</span>
  </span>
</label>

{#if floorUsed}
  <p class="quality-warning" role="status">
    Emergency translation model used for some rows. Review those rows carefully.
  </p>
{/if}

{#if jobPhase === 'complete' && lastDownloadName}
  <section class="completion-receipt" aria-label="Completed document">
    <h2>Draft ready</h2>
    <p role="status">Download started. {lastDownloadName}</p>
    <p>Check your browser’s Downloads. You can download another copy without translating again.</p>
    {#if onDownload}<button class="primary" onclick={onDownload}>Download again</button>{/if}
  </section>
{/if}
{#if jobPhase !== 'review' && jobPhase !== 'building' && !(jobPhase === 'complete' && lastDownloadName)}
<div class="actions">
  {#if paused}
    <!-- Paused state: show Resume button. Live rows and progress remain visible
         below (the loading center renders when translating; here we show
         a standalone paused banner instead). -->
    <div class="paused-banner">
      <span class="paused-icon" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="8" cy="8" r="6.5" />
          <line x1="8" y1="4" x2="8" y2="8.5" />
          <circle cx="8" cy="11" r="0.75" fill="currentColor" stroke="none" />
        </svg>
      </span>
      <span class="paused-label">
        {job.error ?? (pauseReason === 'engine'
          ? 'Translation engine paused.'
          : 'Connection lost — paused.')}
      </span>
      <span class="paused-rows">{job.translated.size > 0 ? `${job.translated.size} row${job.translated.size === 1 ? '' : 's'} saved.` : ''}</span>
    </div>
    <button class="primary" onclick={onResume}>Resume</button>
  {:else if (translating || previewing) && progress}
    <span class="visually-hidden" aria-live="polite">
      {#if previewing}
        Previewing {progress.done} of {progress.total}.
      {:else}
        Translating {progress.done} of {progress.total}.
      {/if}
    </span>
  {:else}
    <button
      class="primary"
      onclick={onTranslate}
      disabled={blocksLength === 0 || generating}
      title={disabledReason() ?? (reviewBeforeDownload ? 'Translate the document, then review and edit your draft before downloading.' : `Translate and download the bilingual .${outputFormat}.`)}
    >
      {reviewBeforeDownload ? 'Translate document' : 'Translate & generate'}
    </button>
    {#if showPreview}
      <button
        onclick={onPreview}
        disabled={blocksLength === 0 || generating}
        title={disabledReason() ?? `Translate the first ${previewCount} substantive paragraphs so you can inspect the output before committing to the full doc.`}
      >
        Preview sample
      </button>
    {/if}
    {#if showSkeleton}
      <button class="quiet" onclick={onSkeleton} disabled={generating || blocksLength === 0}>
        {generating ? 'Generating skeleton…' : 'Skeleton .docx (offline)'}
      </button>
    {/if}
  {/if}
</div>
  {#if reviewBeforeDownload && !paused && !translating && !previewing}
    <p class="action-explanation">Review and edit the translation before downloading.</p>
  {/if}
{/if}

<!-- INTERACTIVE LOADING CENTER —
     Replaces a frozen-looking counter with a centerpiece that gives the
     user multiple ways to feel the work happening:
       1. Big SVG ring with the percentage in the center.
       2. Four stat tiles (count · throughput · ETA · ready-at clock time).
       3. Sparkline showing per-paragraph latency variation, so users know
          whether their machine is keeping up.
       4. Animated progress bar.
       5. Rotating contextual tip.
       6. Live list of completed pairs in matching .docx column proportions —
          every row click-to-expand for full text and one-click copy.
     Designed to be readable and reassuring on both 3-paragraph previews
     and 400-paragraph full-doc runs. -->
{#if (translating || previewing) && progress}
  {@const ringPct = displayPct}
  {@const RING_R = 52}
  {@const RING_C = 2 * Math.PI * RING_R}
  {@const runTitle = jobPhase === 'building' ? `Building .${outputFormat}` : previewing ? 'Previewing' : 'Translating'}
  {@const runAria = previewing ? 'Preview progress' : 'Translation progress'}
  <section class="loading-center" aria-live="polite" aria-busy="true">
    <header class="lc-head">
      <!-- Ring is a circular progressbar. Percent is time+ETA based (with work
           floor) so it advances while a slow batch is still in flight — not
           stuck at 0% until the first row returns. -->
      <div class="lc-ring" role="progressbar" aria-valuetext={`${progress.done} of ${progress.total} rows translated; estimated time remaining ${etaDisplay}`} aria-valuenow={ringPct} aria-valuemin="0" aria-valuemax="100" aria-label={runAria}>
        <svg viewBox="0 0 120 120" width="120" height="120">
          <circle class="lc-ring-track" cx="60" cy="60" r={RING_R} fill="none" stroke-width="8"></circle>
          <circle
            class="lc-ring-fill"
            cx="60"
            cy="60"
            r={RING_R}
            fill="none"
            stroke-width="8"
            stroke-linecap="round"
            stroke-dasharray={RING_C}
            stroke-dashoffset={RING_C * (1 - ringPct / 100)}
            transform="rotate(-90 60 60)"
          ></circle>
        </svg>
        <div class="lc-ring-label">
          <span class="lc-ring-pct">{ringPct}<span class="lc-ring-pct-sym">%</span></span>
          <span class="lc-ring-sub">{jobPhase === 'building' ? 'building' : progress.done >= progress.total ? 'done' : 'of ETA'}</span>
        </div>
      </div>
      <div class="lc-headline">
        <div class="lc-title-row">
          <h2 class="lc-title">{runTitle}</h2>
        </div>
        <p class="lc-tip" aria-live="polite">
          {#if jobPhase === 'building'}
            Preparing {translatableCount} rows for your {outputFormat === 'html' ? 'HTML' : 'Word'} document…
          {:else if previewing && progress.done === 0}
            Sampling {progress.total} paragraph{progress.total === 1 ? '' : 's'} — expect about {etaDisplay} with the current engine.
          {:else}
            {tipMessages[tipIndex]}
          {/if}
        </p>
        {#if jobPhase !== 'building'}
          <div class="lc-actions">
            <button class="lc-cancel" onclick={onCancel}>{previewing ? 'Cancel this preview' : 'Cancel this translation'}</button>
          </div>
        {/if}
      </div>
    </header>

    <div class="progress-summary">
      <div><span>Rows translated</span><strong>{progress.done} <small>/ {progress.total}</small></strong></div>
      <div><span>{etaLabel} · estimated</span><strong>{etaDisplay}</strong></div>
    </div>
    <details class="progress-details">
      <summary>Translation details</summary>
      <p class="provider-detail">Translation provider: <span class="lc-model">{engineLabel}</span></p>
    <div class="lc-stats">
      <div class="lc-tile-group">

        <div class="lc-tiles">
          <div class="lc-tile" title="Rows that need the translation engine (empty cells and marker-only labels are skipped and do not inflate this count).">
            <div class="lc-tile-label">To translate</div>
            <div class="lc-tile-value">{progress.done} <span class="lc-tile-unit">/ {progress.total}</span></div>
          </div>
          <div class="lc-tile">
            <div class="lc-tile-label">Throughput</div>
            <div class="lc-tile-value">
              {#if throughputPpm != null}
                {throughputPpm.toFixed(1)} <span class="lc-tile-unit">/ min</span>
              {:else}
                <span class="lc-tile-warming">measuring…</span>
              {/if}
            </div>
          </div>
          <div class="lc-tile lc-tile--spark" title={latencySeries.length >= 2 ? `Per-paragraph latency. min ${Math.min(...latencySeries).toFixed(1)}s · avg ${(latencySeries.reduce((a,b)=>a+b,0)/latencySeries.length).toFixed(1)}s · max ${Math.max(...latencySeries).toFixed(1)}s` : 'Latency trend (gathering samples)'}>
            <div class="lc-tile-label">Pace</div>
            {#if latencySeries.length >= 2}
              <svg class="lc-spark" viewBox="0 0 120 28" width="120" height="28" aria-hidden="true">
                <path d={sparkPath(latencySeries, 120, 28)} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
              </svg>
            {:else}
              <div class="lc-tile-value"><span class="lc-tile-warming">measuring…</span></div>
            {/if}
          </div>
        </div>
      </div>
      <div class="lc-tile-group">

        <div class="lc-tiles">
          <div class="lc-tile">
            <div class="lc-tile-label">{etaLabel}</div>
            <div class="lc-tile-value">{etaDisplay}</div>
          </div>
          <div class="lc-tile">
            <div class="lc-tile-label">Ready around</div>
            <div class="lc-tile-value">
              {#if jobPhase === 'building'}
                <span class="lc-tile-warming">now</span>
              {:else if readyAt}{readyAt}{:else}<span class="lc-tile-warming">—</span>{/if}
            </div>
          </div>
          <div class="lc-tile lc-tile--small">
            <div class="lc-tile-label">Elapsed</div>
            <div class="lc-tile-value">{formatHms(elapsedMs)}</div>
          </div>
        </div>
      </div>
    </div>

    </details>

    <!-- Animated progress bar — kept alongside the ring because horizontal
         progress is glanceable in a way circles aren't, especially in a
         narrow tab. -->
    <div class="lc-bar" aria-hidden="true">
      <div class="lc-bar-fill" style="transform: scaleX({ringPct / 100})"></div>
    </div>

    {#if liveItems.length > 0}
      {@const rows = liveItems.slice(-12)}
      <div class="lc-list">
        <div class="lc-list-head">
          <span class="eyebrow">translated rows</span>
          <span class="lc-list-meta">click any row to expand · {liveItems.length} done</span>
        </div>
        <!-- The most recent 12 rows, rendered as one continuous two-column
             sheet — the bilingual document assembling itself. Each row is
             interactive: click toggles full text, copy grabs the
             translation. The newest row carries the accent. -->
        <div class="lc-sheet">
          {#each rows as item, i (item.index)}
            {@const expanded = expandedItems.has(item.index)}
            <div class="lc-row" class:lc-row--expanded={expanded} class:lc-row--latest={i === rows.length - 1}>
              <button
                type="button"
                class="lc-row-toggle"
                aria-expanded={expanded}
                onclick={() => onToggleExpand(item.index)}
                title={expanded ? 'Click to collapse' : 'Click to expand full text'}
              >
                <span class="lc-row-num">{item.index + 1}</span>
                <span class="lc-row-chev">{expanded ? '▾' : '▸'}</span>
              </button>
              <div class="lc-row-pair">
                <div class="lc-cell lc-src lang-{pair?.source}" class:lc-cell--clamp={!expanded}>{item.source}</div>
                <div class="lc-cell lc-tgt lang-{pair?.target}" class:lc-cell--clamp={!expanded}>{item.translation || '…'}</div>
              </div>
              <button
                type="button"
                class="lc-copy"
                onclick={() => onCopy(item.index, item.translation)}
                title="Copy translation to clipboard"
                aria-label="Copy translation"
              >
                {recentlyCopied === item.index ? '✓ copied' : 'copy'}
              </button>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </section>
{/if}

<!-- Paused state: show already-translated rows so the user can see what was
     saved, and knows resuming will only fetch the remaining ones. -->
{#if paused && liveItems.length > 0}
  {@const rows = liveItems.slice(-12)}
  <section class="loading-center paused-center" aria-label="Paused — translated rows so far">
    <div class="lc-list">
      <div class="lc-list-head">
        <span class="eyebrow">translated rows</span>
        <span class="lc-list-meta">{liveItems.length} row{liveItems.length === 1 ? '' : 's'} saved — resume to continue</span>
      </div>
      <div class="lc-sheet">
        {#each rows as item, i (item.index)}
          {@const expanded = expandedItems.has(item.index)}
          <div class="lc-row" class:lc-row--expanded={expanded} class:lc-row--latest={i === rows.length - 1}>
            <button
              type="button"
              class="lc-row-toggle"
              aria-expanded={expanded}
              onclick={() => onToggleExpand(item.index)}
              title={expanded ? 'Click to collapse' : 'Click to expand full text'}
            >
              <span class="lc-row-num">{item.index + 1}</span>
              <span class="lc-row-chev">{expanded ? '▾' : '▸'}</span>
            </button>
            <div class="lc-row-pair">
              <div class="lc-cell lc-src lang-{pair?.source}" class:lc-cell--clamp={!expanded}>{item.source}</div>
              <div class="lc-cell lc-tgt lang-{pair?.target}" class:lc-cell--clamp={!expanded}>{item.translation || '…'}</div>
            </div>
            <button
              type="button"
              class="lc-copy"
              onclick={() => onCopy(item.index, item.translation)}
              title="Copy translation to clipboard"
              aria-label="Copy translation"
            >
              {recentlyCopied === item.index ? '✓ copied' : 'copy'}
            </button>
          </div>
        {/each}
      </div>
    </div>
  </section>
{/if}

<style>
  .completion-receipt { margin-top: var(--sp-4); padding-top: var(--sp-4); border-top: 1px solid var(--border); }
  .completion-receipt h2 { margin: 0 0 var(--sp-2); font: 600 var(--fs-h2)/1.3 var(--serif); }
  .completion-receipt p { margin: 0 0 var(--sp-3); color: var(--text-muted); font-size: var(--fs-sm); overflow-wrap: anywhere; }
  /* ---------- shared primitives the moved markup depends on ----------
     Duplicated from App.svelte's scoped block because Svelte <style> is
     component-scoped: the action row and cancel button render here, so they
     need the base button styles here too. Declarations are identical to App. */
  button {
    min-height: var(--control-height);
    padding: 0.5rem 0.95rem;
    font-size: var(--fs-sm);
    font-family: inherit;
    cursor: pointer;
    border: 1px solid var(--border-strong);
    background: var(--bg-alt);
    color: var(--text);
    border-radius: var(--r-sm);
    transition:
      border-color var(--dur-fast),
      background var(--dur-fast),
      color var(--dur-fast),
      box-shadow var(--dur-fast),
      transform var(--dur-fast);
  }
  button:hover:not(:disabled) {
    border-color: var(--text-muted);
    background: var(--bg-elevated);
  }
  button:active:not(:disabled) {
    transform: translateY(1px);
  }
  button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  /* Primary = the one accent moment in the chrome; lifts on hover. */
  button.primary {
    padding: 0.6rem 1.15rem;
    font-size: var(--fs-body);
    font-weight: 500;
    background: var(--ink-accent);
    color: #fff;
    border-color: var(--ink-accent);
    box-shadow: var(--shadow-1);
  }
  button.primary:hover:not(:disabled) {
    background: var(--ink-accent-hover);
    border-color: var(--ink-accent-hover);
    color: #fff;
    box-shadow: var(--shadow-2);
    transform: translateY(-1px);
  }
  button.primary:active:not(:disabled) {
    transform: translateY(0);
    box-shadow: var(--shadow-1);
  }
  /* Quiet tertiary action — present but never competing with the primary. */
  button.quiet {
    border-color: transparent;
    background: none;
    color: var(--text-muted);
  }
  button.quiet:hover:not(:disabled) {
    background: none;
    border-color: transparent;
    color: var(--text);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  /* Section eyebrow — used by the stat-group labels and the live-rows header. */
  .eyebrow {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    margin: 0 0 0.8rem;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.18em;
    color: var(--text-faint);
  }

  /* ---------- actions ---------- */
  .output-name {
    display: grid;
    gap: 0.35rem;
    margin-bottom: 1rem;
  }
  .output-name-label {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    font-weight: 500;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--text-muted);
  }
  .output-name-control {
    display: flex;
    align-items: stretch;
    max-width: 34rem;
    min-width: 0;
    width: 100%;
  }
  .output-name input {
    min-width: 0;
    min-height: var(--control-height);
    flex: 1 1 auto;
    padding: 0.58rem 0.7rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-sm) 0 0 var(--r-sm);
    background: var(--bg-alt);
    color: var(--text);
    font: inherit;
  }
  .output-name input:focus-visible {
    outline: 2px solid var(--ink-accent);
    outline-offset: 2px;
    position: relative;
    z-index: 1;
  }
  .output-name input:disabled { opacity: 0.65; }
  .output-name-suffix {
    display: inline-flex;
    align-items: center;
    padding: 0.58rem 0.7rem;
    border: 1px solid var(--border-strong);
    border-left: 0;
    border-radius: 0 var(--r-sm) var(--r-sm) 0;
    background: var(--bg-elevated);
    color: var(--text-muted);
    font-family: var(--mono);
    font-size: var(--fs-sm);
    white-space: nowrap;
  }
  .quality-warning {
    max-width: 46rem;
    margin: 0 0 1rem;
    padding: 0.65rem 0.8rem;
    border: 1px solid var(--warning-border, #c7923e);
    border-radius: var(--r-sm);
    background: var(--warning-bg, #fff8e8);
    color: var(--text);
    font-size: var(--fs-sm);
    line-height: 1.45;
  }
  .actions {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    margin-bottom: 1.25rem;
    flex-wrap: wrap;
  }
  .progress {
    margin: 0;
    font-size: 0.9rem;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  /* ============================================================
   *  INTERACTIVE LOADING CENTER
   *  A focused, multi-layered progress UI for runs that may take
   *  minutes or seconds depending on document size and provider. Designed so a user
   *  can step away for any duration and come back to a clear
   *  picture of what's happening.
   * ============================================================ */
  .loading-center {
    margin-top: var(--sp-5);
    padding: 1.4rem 1.25rem;
    background: var(--bg-alt);
    border: 1px solid var(--border);
    /* 2px accent rule along the top: this is the live "page". */
    border-top: 2px solid var(--ink-accent);
    border-radius: var(--r-lg);
    display: flex;
    flex-direction: column;
    gap: var(--sp-5);
    box-shadow: var(--shadow-3);
  }

  /* Header layout: ring on the left, headline + cancel on the right. */
  .lc-head {
    display: flex;
    align-items: center;
    gap: 1.5rem;
    flex-wrap: wrap;
  }

  /* Circular SVG ring acting as the visual anchor. The label sits over
   * the SVG center via absolute positioning. */
  .lc-ring {
    position: relative;
    flex: 0 0 auto;
    width: 120px;
    height: 120px;
  }
  .lc-ring svg { display: block; }
  .lc-ring-track { stroke: var(--border); }
  .lc-ring-fill {
    stroke: var(--ink-accent);
    /* Smooth fill on each progress increment — purely cosmetic. */
    transition: stroke-dashoffset var(--dur-slow) var(--ease-out);
  }
  .lc-ring-label {
    position: absolute; inset: 0;
    display: flex; flex-direction: column;
    align-items: center; justify-content: center;
    pointer-events: none;
  }
  .lc-ring-pct {
    font-family: var(--serif);
    font-size: 2rem;
    font-weight: 600;
    color: var(--text);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    line-height: 1;
  }
  .lc-ring-pct-sym {
    font-family: var(--mono);
    font-size: 0.9rem;
    color: var(--text-muted);
    margin-left: 1px;
  }
  .lc-ring-sub {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    text-transform: uppercase;
    letter-spacing: 0.14em;
    color: var(--text-faint);
    margin-top: 0.2rem;
  }

  /* Headline column: title + tip + cancel. */
  .lc-headline {
    flex: 1 1 280px;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    min-width: 0;
  }
  .lc-title-row {
    display: flex;
    align-items: center;
    gap: 0.55rem;
  }
  .action-explanation { margin: 0 0 var(--sp-5); color: var(--text-muted); font-size: var(--fs-sm); }
  .progress-summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-4); }
  .progress-summary span { display: block; font-size: var(--fs-sm); color: var(--text-muted); }
  .progress-summary strong { display: block; margin-top: var(--sp-1); font-size: var(--fs-h2); font-variant-numeric: tabular-nums; font-weight: 500; }
  .progress-summary small { color: var(--text-muted); font-size: var(--fs-body); }
  .progress-details { border-top: 1px solid var(--border); padding-top: var(--sp-2); }
  .progress-details summary { cursor: pointer; font-size: var(--fs-sm); padding-block: var(--sp-2); }
  .provider-detail { color: var(--text-muted); font-size: var(--fs-sm); }
  .lc-title {
    margin: 0;
    font-family: var(--serif);
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .lc-model {
    padding: 2px 9px;
    background: var(--ink-accent-wash);
    color: var(--ink-accent);
    border-radius: var(--r-pill);
    font-family: var(--mono);
    font-size: var(--fs-micro);
    letter-spacing: 0.04em;
  }
  .lc-tip {
    margin: 0;
    color: var(--text-muted);
    font-size: var(--fs-sm);
    line-height: 1.55;
    font-style: italic;
    animation: lc-tipfade 0.45s ease-out;
    min-height: 1.5em;
  }
  @keyframes lc-tipfade {
    from { opacity: 0; transform: translateY(2px); }
    to   { opacity: 1; transform: none; }
  }
  .lc-actions {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.15rem;
  }
  .lc-cancel {
    padding: 0.45rem 1rem;
    font-size: var(--fs-sm);
  }

  /* Stat tiles, grouped into "progress" and "timing" so six numbers don't
   * read as one undifferentiated wall. */
  .lc-stats {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-4);
  }
  .lc-tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
  }
  .lc-tile {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    padding: 0.6rem 0.7rem 0.65rem;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;
    box-shadow: var(--shadow-1);
  }
  .lc-tile-label {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--text-faint);
    font-weight: 500;
  }
  .lc-tile-value {
    font-family: var(--mono);
    font-size: 1.05rem;
    font-weight: 500;
    color: var(--text);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.01em;
    line-height: 1.2;
  }
  .lc-tile-unit {
    font-size: 0.82rem;
    color: var(--text-muted);
    font-weight: 400;
  }
  .lc-tile-warming {
    color: var(--text-faint);
    font-size: 0.82rem;
    font-style: italic;
    font-weight: 400;
  }
  .lc-tile--spark {
    color: var(--ink-accent);
    justify-content: space-between;
  }
  .lc-spark {
    margin-top: 0.2rem;
    overflow: visible;
  }

  /* Horizontal progress bar — glanceable in a way the circle isn't. */
  .lc-bar {
    height: 8px;
    border-radius: var(--r-pill);
    background: var(--bg);
    overflow: hidden;
    border: 1px solid var(--border);
  }
  .lc-bar-fill {
    height: 100%;
    background: var(--ink-accent);
    width: 100%;
    transform-origin: left;
    transition: transform var(--dur-slow) var(--ease-out);
  }

  /* Completed pairs render as one continuous two-column sheet — the bilingual
   * document assembling itself in real time. */
  .lc-list {
    display: flex;
    flex-direction: column;
    padding-top: 0.3rem;
  }
  .lc-list-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: 0 0.2rem 0.4rem;
    border-bottom: 1px solid var(--border);
    margin-bottom: 0.5rem;
  }
  .lc-list-head .eyebrow {
    margin: 0;
  }
  .lc-list-meta {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-faint);
    letter-spacing: 0.02em;
  }

  .lc-sheet {
    border: 1px solid var(--border);
    border-radius: var(--r-md);
    background: var(--bg-alt);
    overflow: hidden;
  }
  .lc-row {
    display: grid;
    grid-template-columns: 30px 1fr 60px;
    align-items: start;
    gap: 0.5rem;
    padding: 0.6rem 0.7rem;
    border-top: 1px solid var(--border);
    transition: background var(--dur-fast);
    animation: lc-rowin 0.35s var(--ease-out);
  }
  .lc-row:first-child { border-top: none; }
  .lc-row:hover { background: var(--bg); }
  .lc-row--expanded { background: var(--bg); }
  /* The newest completed row carries the accent — the eye lands on what just
   * finished. */
  .lc-row--latest { background: var(--ink-accent-wash); }
  .lc-row--latest .lc-row-num { color: var(--ink-accent); }
  @keyframes lc-rowin {
    from { opacity: 0; transform: translateY(4px); }
    to   { opacity: 1; transform: none; }
  }

  /* Row number reads as a manuscript line number in the margin. */
  .lc-row-toggle {
    all: unset;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 0.2rem;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-faint);
    font-variant-numeric: tabular-nums;
    padding: 0 0.1rem;
    border-radius: var(--r-sm);
  }
  .lc-row-toggle:hover { color: var(--ink-accent); }
  .lc-row-toggle:focus-visible {
    outline: var(--focus-ring);
    outline-offset: var(--focus-offset);
  }
  .lc-row-num { font-weight: 500; }
  .lc-row-chev {
    color: var(--text-faint);
    font-size: 0.7rem;
    transition: transform var(--dur-fast);
  }
  .lc-row--expanded .lc-row-chev { color: var(--ink-accent); }

  .lc-row-pair {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 12px minmax(0, 1fr);
    gap: 0;
    min-width: 0;
  }
  .lc-row-pair > .lc-cell:nth-child(1) { grid-column: 1; }
  .lc-row-pair > .lc-cell:nth-child(2) { grid-column: 3; }

  .lc-cell {
    padding: 0 0.6rem;
    font-size: 0.86rem;
    line-height: 1.55;
    color: var(--text);
    word-break: break-word;
  }
  .lc-cell--clamp {
    /* Two-line clamp by default; expansion removes this class. */
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  /* Translation column: the bound-book gutter rule + a faint ink wash, matching
   * the preview and the .docx output (no coloured text). */
  .lc-tgt {
    border-left: 1px solid var(--border);
    background: var(--accent-soft);
    border-radius: 0 var(--r-sm) var(--r-sm) 0;
  }

  .lc-copy {
    all: unset;
    box-sizing: border-box;
    cursor: pointer;
    align-self: start;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-muted);
    padding: 3px 8px;
    border-radius: var(--r-sm);
    background: var(--bg-alt);
    border: 1px solid var(--border);
    text-align: center;
    min-width: 0;
    width: 100%;
    transition: color var(--dur-fast), border-color var(--dur-fast), background var(--dur-fast);
  }
  .lc-copy:hover {
    color: var(--ink-accent);
    border-color: var(--ink-accent);
  }
  .lc-copy:focus-visible {
    outline: var(--focus-ring);
    outline-offset: var(--focus-offset);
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

  /* Mobile overrides for the loading center. These live after the loading
     styles they override; otherwise the base desktop grid wins in the cascade. */
  @media (max-width: 640px) {
    .lc-head {
      gap: 1rem;
      align-items: flex-start;
    }
    .lc-title-row {
      flex-wrap: wrap;
    }
    .lc-ring {
      width: 96px;
      height: 96px;
    }
    .lc-ring svg {
      width: 96px;
      height: 96px;
    }
    .lc-ring-pct {
      font-size: 1.5rem;
    }
    .lc-stats {
      grid-template-columns: 1fr;
    }
    .lc-tiles {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .lc-tile--spark,
    .lc-tile--small {
      grid-column: 1 / -1;
    }
    .lc-list-head {
      flex-direction: column;
      align-items: flex-start;
      gap: 0.25rem;
    }
    .lc-row {
      grid-template-columns: 22px 1fr 52px;
    }
    .lc-row-pair {
      grid-template-columns: 1fr;
    }
    .lc-row-pair > .lc-cell:nth-child(1),
    .lc-row-pair > .lc-cell:nth-child(2) {
      grid-column: 1;
    }
    .lc-row-pair > .lc-tgt {
      border-left: none;
      border-top: 1px dashed var(--border);
      padding-top: 0.4rem;
      margin-top: 0.4rem;
    }
    .paused-banner { flex-wrap: wrap; align-items: flex-start; }
    .paused-label { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .paused-rows { flex-basis: 100%; padding-inline-start: 1.4rem; }
  }

  /* ---------- paused state ---------- */
  /* Inline banner shown in the actions row when the connection drops. */
  .paused-banner {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }
  .paused-icon {
    display: inline-flex;
    color: var(--ink-accent);
    flex: 0 0 auto;
  }
  .paused-label {
    color: var(--text);
    font-weight: 500;
  }
  .paused-rows {
    color: var(--text-muted);
  }
  /* The paused live-rows panel reuses the loading-center card but drops the
   * accent top rule and spinner — just a calm rows-saved view. */
  .paused-center {
    border-top: 1px solid var(--border);
  }
  @media (pointer: coarse) {
    .lc-row { grid-template-columns: var(--control-height) minmax(0, 1fr) 52px; }
    .lc-row-toggle, .lc-copy { min-height: var(--control-height); }
  }
</style>
