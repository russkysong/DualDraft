<script lang="ts">
  import type { SourceBlock } from './document-extract'
  import { LANGS, LANG_IDS, detectLang, pairLabel, type Lang, type LangPair } from './langs'
  import { detectExt, formatBytes, validateImportFile, validateImportFileCount, type Ext } from './file-meta'
  import { assertHwpxSectionBudget, assertZipBudget } from './import-limits'
  import { createQueue, countTranslatables, MAX_CONCURRENT, type Job, type JobStatus } from './jobs'
  import { initialOutputBase, outputFileName, translationOutputKind, type OutputFormat } from './output-name'
  import { JobController } from './job-controller.svelte'
  import { displayProgressPct, resolveEtaMs, throughputPerMinute } from './progress-timing'
  import FileLane from './FileLane.svelte'
  import JobDetail from './JobDetail.svelte'
  import ReviewWorkspace from './ReviewWorkspace.svelte'
  import { applyRowRetranslation, cloneBlocks, isBlockEdited } from './review-model'
  import {
    clearReviewRecovery,
    loadReviewRecovery,
    newRecoveryRecord,
    saveReviewRecovery,
    type ReviewRecoveryRecord,
  } from './review-storage'
  import {
    translateBlocks,
    translateParagraphs,
    applyBlockTranslations,
    collectBlockTranslatables,
    countTranslationWork,
    countCompletedTranslationWork,
    PausedOfflineError,
    TranslationServiceError,
    setMtEngineRoute,
    setMtModeRoute,
    type EngineId,
    type EngineQuality,
  } from './engine'
  import {
    migrateLegacyStorage,
    captureUnlockFromUrl,
    loadUnlock,
    loadSourceChoice,
    saveSourceChoice,
    loadTargetChoice,
    saveTargetChoice,
    loadMtEngineChoice,
    saveMtEngineChoice,
    loadMtModeChoice,
    saveMtModeChoice,
    loadKeepNames,
    saveKeepNames,
    type MtEngineChoice,
    type MtModeChoice,
    type SourceChoice,
  } from './storage'
  import { setSizeEntitlement, sizeEntitlementFor, maxImportBytes, maxPdfPages } from './size-tiers'
  import { allowsLocalEngine, availableEngine } from './app-environment'
  import type { IndentationMode } from './indentation'
  import { withGoverningClause, type GoverningChoice } from './governing-clause'

  migrateLegacyStorage()
  // Owner unlock: visiting /app/#unlock=<token> once routes this browser's
  // requests to DeepL; everyone else stays on the free Cloudflare AI engine.
  captureUnlockFromUrl()
  // ponytail: plain const, no $state — token is fixed for the session
  const unlocked = loadUnlock() !== ''
  const localAvailable = allowsLocalEngine()
  const initialEngine = loadMtEngineChoice()
  let mtEngineChoice = $state<MtEngineChoice>(initialEngine)
  let mtModeChoice = $state<MtModeChoice>(loadMtModeChoice())
  setMtEngineRoute(initialEngine)
  setMtModeRoute(loadMtModeChoice())
  function refreshSizeEntitlement() {
    setSizeEntitlement(sizeEntitlementFor({ local: mtEngineChoice === 'local', unlocked }))
  }
  refreshSizeEntitlement()
  function selectMtEngine(choice: MtEngineChoice) {
    if (configurationLocked) return
    mtEngineChoice = availableEngine(choice)
    saveMtEngineChoice(mtEngineChoice)
    setMtEngineRoute(mtEngineChoice)
    clearPreview()
    refreshSizeEntitlement()
  }
  function selectMtMode(choice: MtModeChoice) {
    if (configurationLocked) return
    clearPreview()
    mtModeChoice = choice
    saveMtModeChoice(choice)
    setMtModeRoute(choice)
  }

  let fileName = $state<string | null>(null)
  // The dropped File itself, retained so the single-document flow can hand a
  // real Job to JobDetail (and so a later multi-file lane view has the source).
  let currentFile = $state<File | null>(null)
  let outputBase = $state('')
  let outputFormat = $state<OutputFormat>('docx')
  let indentation = $state<IndentationMode>('original')
  let keepNames = $state(loadKeepNames())
  // Per session, not saved: a clause should never appear in a later document unasked.
  let governing = $state<GoverningChoice>('off')
  /** Relative on the hosted site; absolute from the downloaded single file. */
  const NETWORK_PAGE = `${typeof location !== 'undefined' && location.protocol === 'file:' ? 'https://dualdraft.pages.dev' : ''}/what-leaves-your-browser`
  let detected = $state<Lang | null>(null)
  let blocks = $state<SourceBlock[]>([])
  let dragging = $state(false)
  let error = $state<string | null>(null)
  let generating = $state(false)
  // True while a dropped file is being read and parsed into blocks. PDF
  // extraction (worker + per-page) can take 10–15s; without this the empty
  // drop-zone sits motionless and the upload feels frozen.
  let parsing = $state(false)
  /** For PDF files: { done, total } page progress during parsing. null for docx/hwpx or before parse starts. */
  let parseProgress = $state<{ done: number; total: number } | null>(null)
  /** Thumbnail data URL for PDF proof card. null until rendered (or forever for docx/hwpx). */
  let thumbUrl = $state<string | null>(null)

  // Language pair. Source defaults to auto-detect (script frequency over a
  // head+tail window); both selects persist across sessions. The *effective* pair
  // resolves auto → detected language and repairs source==target collisions
  // so downstream code always sees a valid directed pair.
  let sourceChoice = $state<SourceChoice>(loadSourceChoice())
  let targetChoice = $state<Lang>(loadTargetChoice())

  function setSourceChoice(next: SourceChoice) {
    if (configurationLocked) return
    clearPreview()
    sourceChoice = next
    saveSourceChoice(next)
  }
  function setTargetChoice(next: Lang) {
    if (configurationLocked) return
    clearPreview()
    targetChoice = next
    saveTargetChoice(next)
  }

  /** Resolved source: the explicit pick, else the detected language, else
   * Korean (the tool's historic primary source). */
  let effectiveSource = $derived.by(
    (): Lang => (sourceChoice === 'auto' ? (detected ?? 'kr') : sourceChoice),
  )
  /** When the To pick collides with the source, English falls back to Korean
   * and every other source falls back to English. */
  function pairFallbackTarget(source: Lang): Lang {
    return source === 'en' ? 'kr' : 'en'
  }
  /** Resolved target: the pick, unless it collides with the source. */
  let effectiveTarget = $derived.by((): Lang => {
    if (targetChoice !== effectiveSource) return targetChoice
    return pairFallbackTarget(effectiveSource)
  })
  let pair = $derived.by((): LangPair => ({ source: effectiveSource, target: effectiveTarget }))

  // Derived stats: paragraph count, table count, and the total number of
  // translatable units (paragraphs + every cell of every table). The total
  // drives progress bars so the user sees real per-unit progress on docs
  // with large tables, not just "one block" per table.
  let paragraphCount = $derived(blocks.filter((b) => b.kind === 'paragraph').length)
  let tableCount = $derived(blocks.filter((b) => b.kind === 'table').length)
  let translatableCount = $derived(
    blocks.reduce(
      (n, b) => n + (b.kind === 'paragraph' ? 1 : b.rows.reduce((m, r) => m + r.length, 0)),
      0,
    ),
  )

  let translating = $state(false)
  /** null · translating · review · building · complete */
  let jobPhase = $state<'translating' | 'review' | 'building' | 'complete' | null>(null)
  let lastDownloadName = $state<string | null>(null)
  let progress = $state<{ done: number; total: number } | null>(null)
  let aborter = $state<AbortController | null>(null)
  let preview = $state<Array<{ source: string; translation: string }> | null>(null)
  let previewing = $state(false)
  /** Shape-parallel translated blocks held for the review step. Edits mutate
   * text only, so `assertSameShape` in bilingual.ts holds by construction. */
  let reviewBlocks = $state<SourceBlock[] | null>(null)
  /** Immutable translation-engine output used by revert and edited filters. */
  let originalReviewBlocks = $state<SourceBlock[] | null>(null)
  let reviewedBlocks = $state<Set<number>>(new Set())
  let recoveryEnabled = $state(false)
  let recoveryStatus = $state<'off' | 'saving' | 'saved' | 'unavailable'>('off')
  let pendingRecovery = $state<ReviewRecoveryRecord | null>(null)
  let recoveryTimer: ReturnType<typeof setTimeout> | null = null

  $effect(() => {
    let cancelled = false
    void loadReviewRecovery().then((record) => {
      if (!cancelled) pendingRecovery = record
    })
    return () => {
      cancelled = true
      if (recoveryTimer) clearTimeout(recoveryTimer)
    }
  })

  function recoveryInput(draftBlocks: SourceBlock[]) {
    if (!fileName || !originalReviewBlocks) return null
    return newRecoveryRecord({
      fileName,
      outputBase,
      mtMode: mtModeChoice,
      indentation,
      pair,
      sourceBlocks: blocks,
      draftBlocks,
      originalDraftBlocks: originalReviewBlocks,
      reviewed: [...reviewedBlocks],
    })
  }

  function queueRecovery(draftBlocks = reviewBlocks) {
    if (!recoveryEnabled || !draftBlocks) return
    if (recoveryTimer) clearTimeout(recoveryTimer)
    recoveryStatus = 'saving'
    recoveryTimer = setTimeout(async () => {
      const record = recoveryInput(draftBlocks)
      if (!record) return
      recoveryStatus = await saveReviewRecovery(record)
      if (recoveryStatus === 'saved') pendingRecovery = record
    }, 500)
  }

  function updateReviewBlocks(next: SourceBlock[]) {
    reviewBlocks = next
    lastDownloadName = null
    queueRecovery(next)
  }

  /** Row whose fresh machine draft is being fetched from the review screen. */
  let retranslatingRow = $state<number | null>(null)
  let retranslateFailure = $state<{ blockIndex: number; message: string } | null>(null)

  /** Ask the engine for a new draft of one review row (one small request).
   * The fresh draft replaces the row and becomes its new original; the row
   * loses its Reviewed tick because its text changed. */
  async function retranslateRow(blockIndex: number) {
    const source = blocks[blockIndex]
    if (!reviewBlocks || !originalReviewBlocks || !source || retranslatingRow !== null) return
    retranslateFailure = null
    retranslatingRow = blockIndex
    try {
      const [fresh] = await translateBlocks([source], { pair, keepNames, onEngine: noteEngine })
      if (!fresh || !reviewBlocks || !originalReviewBlocks) return
      const next = applyRowRetranslation(reviewBlocks, originalReviewBlocks, blockIndex, fresh)
      originalReviewBlocks = next.original
      if (reviewedBlocks.has(blockIndex)) {
        const reviewed = new Set(reviewedBlocks)
        reviewed.delete(blockIndex)
        reviewedBlocks = reviewed
      }
      updateReviewBlocks(next.draft)
    } catch (e) {
      retranslateFailure = { blockIndex, message: `Re-translate failed: ${errMessage(e)}` }
    } finally {
      retranslatingRow = null
    }
  }

  function updateReviewedBlocks(next: Set<number>) {
    reviewedBlocks = next
    queueRecovery()
  }

  function setRecoveryEnabled(enabled: boolean) {
    recoveryEnabled = enabled
    if (enabled) {
      queueRecovery()
      return
    }
    if (recoveryTimer) clearTimeout(recoveryTimer)
    recoveryTimer = null
    recoveryStatus = 'off'
    pendingRecovery = null
    void clearReviewRecovery()
  }

  function resumeRecoveredReview() {
    const record = pendingRecovery
    if (!record) return
    fileName = record.fileName
    currentFile = null
    outputBase = record.outputBase
    mtModeChoice = record.mtMode ?? 'quality'
    indentation = record.indentation ?? 'original'
    setMtModeRoute(mtModeChoice)
    detected = record.pair.source
    sourceChoice = record.pair.source
    targetChoice = record.pair.target
    blocks = cloneBlocks(record.sourceBlocks)
    originalReviewBlocks = cloneBlocks(record.originalDraftBlocks)
    reviewBlocks = cloneBlocks(record.draftBlocks)
    reviewedBlocks = new Set(record.reviewed)
    recoveryEnabled = true
    recoveryStatus = 'saved'
    jobPhase = 'review'
    pendingRecovery = null
  }

  function discardRecoveredReview() {
    pendingRecovery = null
    void clearReviewRecovery()
  }

  // ---------- Pause / resume state ----------
  /** Accumulates flat-index → translation for every completed item during
   * the current (or paused) run. Seeded back into translateBlocks on resume
   * so only untranslated indices are sent. */
  let translated = $state(new Map<number, string>())
  /** True when a PausedOfflineError was caught, TranslationServiceError paused
   * the run, or the offline event fired mid-translation. File, blocks, pair,
   * and translated are all kept for Resume. */
  let paused = $state(false)
  /** Why the single-doc run paused — drives the Resume banner copy. */
  let pauseReason = $state<'offline' | 'engine' | null>(null)
  /** Transient flag: true only when a paused job is explicitly resumed (not on
   * a fresh start). Gates the "Resuming" aria-live announcement so screen
   * readers hear it on actual resumes, not every new translation. */
  let justResumed = $state(false)
  /** Offline-event listener wired in $effect so it can pre-empt an in-flight
   * job before the engine's retry budget is exhausted. */
  $effect(() => {
    function onOffline() {
      if (translating && !paused) {
        aborter?.abort()
        paused = true
        pauseReason = 'offline'
        translating = false
        progress = null
        stopTipRotation()
        stopElapsedTicker()
        if (jobPhase === 'translating') jobPhase = null
      }
    }
    window.addEventListener('offline', onOffline)
    return () => window.removeEventListener('offline', onOffline)
  })

  /** Coarse lifecycle for the single-document Job handed to JobDetail. The
   * rich live values JobDetail renders (progress, timing, live rows) still flow
   * as separate props from the state below — this only labels the phase. */
  let jobStatus = $derived.by((): JobStatus => {
    if (paused) return 'paused-offline'
    if (error) return 'error'
    if (translating) return 'translating'
    if (jobPhase === 'complete') return 'done'
    if (blocks.length > 0) return 'ready'
    return 'parsing'
  })
  /** The single-document Job. JobDetail consumes `pair`/`blocks` for its
   * per-language render; the rest of the shape is populated for type-fidelity
   * and the later multi-file lane view. */
  let job = $derived<Job | null>(
    currentFile
      ? {
          id: 'single',
          file: currentFile,
          outputBase,
          ext: (detectExt(currentFile.name) ?? 'docx') as Ext,
          sizeBytes: currentFile.size,
          thumb: null,
          status: jobStatus,
          blocks,
          pair,
          progress: progress ?? { done: 0, total: translatableCount },
          translated,
          error,
        }
      : null,
  )

  // ---------- Live-progress UX state ----------
  // Pairs that have completed during the current run. Keep them all (so the
  // user can scroll back through what was just translated) — newest at the
  // bottom because that mirrors how the source paragraphs are read.
  let liveItems = $state<Array<{ index: number; source: string; translation: string }>>([])
  // Wall-clock when the current job started, plus a rolling buffer of the last
  // N paragraph completion timestamps. ETA = mean inter-completion delta over
  // the recent window × remaining count. Using a rolling window (not full
  // history) keeps the estimate responsive: if the model warms up partway
  // through, the ETA recomputes around the new tempo.
  let jobStartMs = $state<number | null>(null)
  let recentCompletions = $state<Array<{ t: number; done: number }>>([])
  /** ETA in milliseconds — live sample rate when available, otherwise a
   * wave-based prior so preview and cold starts still show expected wait. */
  let etaMs = $derived.by((): number | null => {
    if (!progress || progress.total === 0) return null
    if (jobPhase === 'building') return null
    return resolveEtaMs(progress, recentCompletions, elapsedMs)
  })
  let etaLabel = $derived.by((): string => {
    if (jobPhase === 'building') return 'Finishing'
    return 'Time remaining'
  })
  let etaDisplay = $derived.by((): string => {
    if (jobPhase === 'building') return '<1 min'
    if (etaMs != null) return formatHms(etaMs)
    return '…'
  })
  /** Ring/bar % from elapsed+ETA (and work done) — not frozen at 0 until first row. */
  let displayPct = $derived.by((): number =>
    displayProgressPct(progress, elapsedMs, etaMs, { building: jobPhase === 'building' }),
  )
  /** Tip rotator. Bumps every 7 s while a job is in flight; the index drives
   * which TIP_MESSAGE is rendered. Rotation is purely cosmetic — it gives
   * "the system is alive" reassurance without spamming meaningful state. */
  let tipIndex = $state(0)
  let tipTimer: ReturnType<typeof setInterval> | null = null
  /** Tips drawn from real properties of the tool — what's happening now,
   * why exact duration varies. Avoid lies-of-comfort ("almost done!"). */
  const TIP_MESSAGES: string[] = [
    'Some paragraphs take longer than others. The remaining time is an estimate.',
    'Paragraph numbering and outline markers are preserved in your draft.',
    'The original stays beside the translation so you can compare each row.',
    'Bilingual rows are stitched in source order, regardless of completion order.',
    'Review the translated draft before downloading your bilingual document.',
    'Tables are translated cell by cell, then rebuilt as real grids in the output.',
    'Keep this tab open while your document is being translated.',
  ]
  function startTipRotation() {
    stopTipRotation()
    tipIndex = 0
    tipTimer = setInterval(() => {
      tipIndex = (tipIndex + 1) % TIP_MESSAGES.length
    }, 7000)
  }
  function stopTipRotation() {
    if (tipTimer) {
      clearInterval(tipTimer)
      tipTimer = null
    }
  }

  /** Which engine actually served the current/last run: Cloudflare AI for
   * public runs, DeepL on the owner's unlocked path, or Local. Drives the
   * progress label. */
  let engineUsed = $state<EngineId | null>(null)
  let floorUsed = $state(false)
  let experimentalNmt = $state(false)
  function noteEngine(engine: EngineId, quality?: EngineQuality) {
    engineUsed = engine
    if (quality?.degraded) floorUsed = true
    experimentalNmt = !!quality?.experimental
  }
  /** Engine label for the progress header. DeepL on the owner's unlocked
   * path; Cloudflare AI for public translation. */
  let engineLabel = $derived.by((): string =>
    engineUsed === 'deepl'
      ? 'DeepL'
      : engineUsed === 'local'
        ? experimentalNmt
          ? 'Local experimental EN→KR (draft)'
          : 'Local'
        : 'Cloudflare AI',
  )

  // ---------- Interactive loading-center derived stats ----------
  /** Throughput in paragraphs per minute, or null until we have ≥2 samples.
   * Same rolling window the ETA uses, so the two values stay coherent. */
  let throughputPpm = $derived.by((): number | null => {
    return throughputPerMinute(recentCompletions)
  })

  /** Per-paragraph latency series (in seconds) for the sparkline. Computes
   * deltas between consecutive completion timestamps; oldest first so the
   * line draws left-to-right with time. */
  let latencySeries = $derived.by((): number[] => {
    if (recentCompletions.length < 2) return []
    const out: number[] = []
    for (let i = 1; i < recentCompletions.length; i++) {
      const dt = recentCompletions[i].t - recentCompletions[i - 1].t
      const dd = recentCompletions[i].done - recentCompletions[i - 1].done
      if (dt > 0 && dd > 0) out.push(dt / dd / 1000)
    }
    return out.slice(-30)
  })

  /** "Ready around 4:23 PM" — wall-clock estimate. Locale-aware. */
  let readyAt = $derived.by((): string => {
    if (etaMs == null) return ''
    const t = new Date(Date.now() + etaMs)
    return t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  })

  /** Elapsed wall-clock since the run started — useful when ETA isn't ready
   * yet so the user still sees "something is happening". */
  let elapsedMs = $state(0)
  let elapsedTimer: ReturnType<typeof setInterval> | null = null

  function startElapsedTicker() {
    stopElapsedTicker()
    // 250ms so the time-based ring moves within ~1s, not stuck at 0% for multi-second batches.
    elapsedTimer = setInterval(() => {
      if (jobStartMs != null) elapsedMs = performance.now() - jobStartMs
    }, 250)
  }
  function stopElapsedTicker() {
    if (elapsedTimer) {
      clearInterval(elapsedTimer)
      elapsedTimer = null
    }
  }

  /** Indices of completed rows the user has expanded for full-text view.
   * Set rather than array because membership is what matters. */
  let expandedItems = $state(new Set<number>())
  function toggleExpand(idx: number) {
    const next = new Set(expandedItems)
    if (next.has(idx)) next.delete(idx)
    else next.add(idx)
    expandedItems = next
  }

  /** Copy a string to the clipboard with a transient confirmation flash on
   * the button. The flash lives on a per-row "I just copied this" state so
   * each row's button reflects only its own action. */
  let recentlyCopied = $state<number | null>(null)
  async function copyTranslation(idx: number, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      recentlyCopied = idx
      setTimeout(() => {
        if (recentlyCopied === idx) recentlyCopied = null
      }, 1200)
    } catch {
      /* clipboard blocked (Safari with no user gesture, etc.) — no-op,
       * the user can still select-all and copy manually */
    }
  }

  /** Render an SVG sparkline of recent paragraph latencies. We take min/max
   * of the visible window and stretch to fill, so the user sees the *shape*
   * of variation rather than absolute values. Tooltip via title= shows the
   * actual avg/min/max numbers. */
  function sparkPath(series: number[], w: number, h: number): string {
    if (series.length < 2) return ''
    const min = Math.min(...series)
    const max = Math.max(...series)
    const span = max - min || 1
    const stepX = w / (series.length - 1)
    return series
      .map((v, i) => {
        const x = i * stepX
        const y = h - ((v - min) / span) * h
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
      })
      .join(' ')
  }

  /** Pretty elapsed/ETA: 0:42 / 12:05 / 1:14:30. Uses minimum 1 minute :ss
   * so very short jobs still show "0:42" not "42 s", keeping the value
   * width stable in the stat tile. */
  function formatHms(ms: number): string {
    const totalSec = Math.max(0, Math.round(ms / 1000))
    const h = Math.floor(totalSec / 3600)
    const m = Math.floor((totalSec % 3600) / 60)
    const s = totalSec % 60
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  const PREVIEW_COUNT = 3
  const PREVIEW_MIN_CHARS = 50
  /** Flatten every translatable string out of a block stream — paragraphs
   * give one entry, tables give one per cell. Used for language detection
   * and preview sampling. */
  function flattenBlockText(bs: SourceBlock[]): string[] {
    const out: string[] = []
    for (const b of bs) {
      if (b.kind === 'paragraph') out.push(b.text)
      else for (const row of b.rows) for (const cell of row) out.push(cell)
    }
    return out
  }

  function hwpxSectionIndex(name: string): number {
    return Number(name.match(/section(\d+)\.xml$/i)?.[1] ?? Number.MAX_SAFE_INTEGER)
  }

  /** Message for a caught unknown — a non-Error throw otherwise renders
   * "Translation failed: undefined". Library internals (JSZip URLs) stay out
   * of the banner. */
  function errMessage(e: unknown): string {
    const raw = e instanceof Error ? e.message : String(e)
    if (/central directory|is this a zip file/i.test(raw)) {
      return "This file isn't a valid .docx or .hwpx."
    }
    return raw
  }

  async function buildBilingualDocx(
    sourceBlocks: SourceBlock[],
    sourcePair: LangPair,
    translations?: SourceBlock[],
  ): Promise<Blob> {
    const { buildBilingualDoc } = await import('./bilingual')
    return buildBilingualDoc(sourceBlocks, sourcePair, translations, indentation)
  }

  /** Build the chosen output format. HTML is a self-contained string blob;
   * DOCX goes through the docx library. Callers pick via `outputFormat`. */
  async function buildOutputBlob(
    sourceBlocks: SourceBlock[],
    sourcePair: LangPair,
    translations?: SourceBlock[],
    format: OutputFormat = outputFormat,
  ): Promise<Blob> {
    ;({ blocks: sourceBlocks, translations } = withGoverningClause(sourceBlocks, sourcePair, translations, governing))
    if (format === 'html') {
      const { buildBilingualHtml } = await import('./bilingual-html')
      return new Blob([buildBilingualHtml(sourceBlocks, sourcePair, translations, indentation)], { type: 'text/html' })
    }
    return buildBilingualDocx(sourceBlocks, sourcePair, translations)
  }

  /** Abort handle for an in-flight parse — lets the reading state's cancel
   * button actually stop a long PDF extraction instead of looking ignored. */
  let parseAborter: AbortController | null = null
  /** Monotonic token for the single-doc PDF thumbnail race. */
  let thumbToken = 0

  async function handleFile(file: File) {
    error = null
    thumbUrl = null
    parseProgress = null
    const fileCheck = validateImportFile(file)
    if (!fileCheck.ok) {
      error = fileCheck.message
      return
    }
    parsing = true
    parseAborter = new AbortController()
    const parseSignal = parseAborter.signal
    try {
      const buf = await file.arrayBuffer()
      let extracted: SourceBlock[]
      if (fileCheck.ext === 'docx') {
        const [{ default: JSZip }, { extractDocxBlocks }] = await Promise.all([
          import('jszip'),
          import('./document-extract'),
        ])
        const zip = await JSZip.loadAsync(buf)
        assertZipBudget(zip)
        const docXml = await zip.file('word/document.xml')?.async('string')
        if (!docXml) {
          error = 'This file has no word/document.xml — is it a valid .docx?'
          return
        }
        const footnotesXml = await zip.file('word/footnotes.xml')?.async('string')
        const numberingXml = await zip.file('word/numbering.xml')?.async('string')
        const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string')
        // Source-side fidelity (shared/fidelity-notes.md §8): per-run emphasis +
        // alignment, footnote rows, native tables, recovered auto-numbering, and
        // hyperlinks. HWPX + EN-harmonized numbering are later phases.
        extracted = extractDocxBlocks(
          docXml,
          footnotesXml ?? undefined,
          numberingXml ?? undefined,
          relsXml ?? undefined,
        )
      } else if (fileCheck.ext === 'hwpx') {
        const [{ default: JSZip }, { extractHwpxBlocks }] = await Promise.all([
          import('jszip'),
          import('./document-extract'),
        ])
        const zip = await JSZip.loadAsync(buf)
        assertZipBudget(zip)
        const sections = zip
          .file(/^Contents\/section\d+\.xml$/i)
          .sort((a, b) => hwpxSectionIndex(a.name) - hwpxSectionIndex(b.name))
        if (sections.length === 0) {
          error = 'This file has no Contents/section*.xml — is it a valid .hwpx?'
          return
        }
        assertHwpxSectionBudget(sections.length)
        const sectionXmls = await Promise.all(sections.map((section) => section.async('string')))
        extracted = extractHwpxBlocks(sectionXmls)
      } else if (fileCheck.ext === 'txt') {
        const { extractTxtBlocks } = await import('./document-extract')
        extracted = extractTxtBlocks(buf)
      } else if (fileCheck.ext === 'html') {
        const { extractHtmlBlocks, decodeTxt } = await import('./document-extract')
        extracted = extractHtmlBlocks(decodeTxt(buf))
      } else if (fileCheck.ext === 'md') {
        const { extractMdBlocks } = await import('./md-extract')
        extracted = extractMdBlocks(buf)
      } else {
        const { extractParagraphsFromPdf, renderPdfThumb } = await import('./pdf')
        // Kick off thumbnail in parallel — it re-reads the file from its own
        // arrayBuffer so we don't block or double-parse the main extraction.
        // Token-guarded: a slow thumbnail from a replaced file must not land
        // over the newer file's.
        const tok = ++thumbToken
        renderPdfThumb(file).then((url) => { if (tok === thumbToken) thumbUrl = url })
        // PDF path: line-to-paragraph reconstruction plus table detection.
        // See src/pdf.ts — OCR-style one-line-per-paragraph extraction
        // would destroy context, so we merge wrapped lines into semantic
        // paragraphs and recover table grids from positional data.
        extracted = await extractParagraphsFromPdf(
          buf,
          (done, total) => {
            parseProgress = { done, total }
          },
          parseSignal,
        )
      }
      const sample = flattenBlockText(extracted).join(' ')
      detected = detectLang(sample)
      blocks = extracted
      fileName = file.name
      currentFile = file
      outputBase = initialOutputBase(file.name)
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return // cancelled — back to the drop zone, no error
      error = `Failed to read file: ${errMessage(e)}`
    } finally {
      parsing = false
      parseAborter = null
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    dragging = false
    const f = e.dataTransfer?.files?.[0]
    if (f) handleFile(f)
  }

  /** Hidden file input backing the click-to-browse path — drag-and-drop
   * isn't discoverable for everyone, and a click target costs nothing. */
  let fileInput = $state<HTMLInputElement | null>(null)
  function onBrowse(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0]
    if (f) handleFile(f)
    if (fileInput) fileInput.value = ''
  }

  function onDragOver(e: DragEvent) {
    e.preventDefault()
    dragging = true
  }

  function onDragLeave() {
    dragging = false
  }

  /** Swap the effective pair: source becomes target and vice versa. Pins
   * the source explicitly (auto-detect would immediately undo the swap). */
  function swap() {
    const s = effectiveSource
    const t = effectiveTarget
    setSourceChoice(t)
    setTargetChoice(s)
  }

  /** Clear the loaded doc and return to the drop-zone (empty) state. */
  function resetDoc() {
    const hasReviewWork = reviewBlocks && originalReviewBlocks && (
      reviewedBlocks.size > 0 || reviewBlocks.some((block, i) => isBlockEdited(block, originalReviewBlocks![i]))
    )
    if (hasReviewWork && !confirm('Start a new document? This will discard your current review and its temporary recovery copy. Download your draft first if you want to keep it.')) return
    fileName = null
    currentFile = null
    outputBase = ''
    detected = null
    blocks = []
    preview = null
    reviewBlocks = null
    originalReviewBlocks = null
    reviewedBlocks = new Set()
    recoveryEnabled = false
    recoveryStatus = 'off'
    pendingRecovery = null
    if (recoveryTimer) clearTimeout(recoveryTimer)
    recoveryTimer = null
    void clearReviewRecovery()
    error = null
    liveItems = []
    recentCompletions = []
    jobStartMs = null
    engineUsed = null
    floorUsed = false
    experimentalNmt = false
    jobPhase = null
    lastDownloadName = null
    thumbUrl = null
    parseProgress = null
    translated = new Map()
    paused = false
  }

  /** Human-readable explanation for why the Translate / Preview buttons are
   * disabled, or null when they're enabled. Used as the inline hint and as
   * the title= tooltip on the buttons themselves. */
  function disabledReason(): string | null {
    if (generating) return 'Skeleton generation is running — please wait.'
    if (blocks.length === 0) {
      if (fileName || currentFile) return 'This file has no translatable text.'
      return 'Drop a .docx, .hwpx, .pdf, .txt, .html, or .md first.'
    }
    return null
  }

  function download(blob: Blob, out: string) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = out
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  async function generateSkeleton() {
    if (!fileName || blocks.length === 0) return
    error = null
    generating = true
    try {
      const blob = await buildBilingualDocx(blocks, pair)
      download(blob, outputFileName(outputBase, pair, 'skeleton'))
    } catch (e) {
      error = `Failed to generate: ${errMessage(e)}`
    } finally {
      generating = false
    }
  }

  async function translateAndGenerate(isResume = false) {
    if (!fileName || blocks.length === 0) return
    error = null
    translating = true
    jobPhase = 'translating'
    lastDownloadName = null
    reviewBlocks = null
    originalReviewBlocks = null
    reviewedBlocks = new Set()
    engineUsed = null
    // On a fresh (non-resume) start, reset accumulated translations and paused state.
    if (!isResume) {
      translated = new Map()
      paused = false
      pauseReason = null
      floorUsed = false
      experimentalNmt = false
    } else {
      paused = false
      pauseReason = null
    }
    // Engine work only (empty cells / marker-only rows are free passthroughs
    // and must not open the ring at ~50%). Matches onProgress from the engine.
    const flatUnits = collectBlockTranslatables(blocks)
    const workTotal = countTranslationWork(flatUnits)
    const workSeed = isResume ? countCompletedTranslationWork(flatUnits, translated) : 0
    progress = { done: workSeed, total: workTotal }
    if (!isResume) {
      liveItems = []
      expandedItems = new Set()
    }
    jobStartMs = performance.now()
    elapsedMs = 0
    // Seed done-so-far so the first live completion forms a 2-point ETA window.
    recentCompletions = [{ t: jobStartMs, done: workSeed }]
    startTipRotation()
    startElapsedTicker()
    aborter = new AbortController()
    try {
      const translatedBlocks = await translateBlocks(blocks, {
        pair,
        keepNames,
        signal: aborter.signal,
        onEngine: noteEngine,
        onProgress: (done, total) => {
          progress = { done: Math.min(done, total), total }
          noteCompletionSample(done)
        },

        onItem: ({ index, source, translation }) => {
          // Accumulate into the resume map (uncapped, one entry per flat index).
          translated.set(index, translation)
          // Append in arrival order. Cap to 200 so a 10k-paragraph megadoc
          // doesn't fill the DOM with thousands of rows — the user only
          // needs to see the recent tail anyway.
          const next = [...liveItems, { index, source, translation }]
          liveItems = next.length > 200 ? next.slice(-200) : next
        },
      }, translated)
      // Hold the finished draft for the review step instead of building the
      // .docx immediately — the user edits the translation column in place,
      // then downloadReviewed() builds from the (possibly edited) blocks.
      progress = { done: progress.total, total: progress.total }
      originalReviewBlocks = cloneBlocks(translatedBlocks)
      reviewBlocks = cloneBlocks(translatedBlocks)
      reviewedBlocks = new Set()
      jobPhase = 'review'
    } catch (e) {
      const err = e as Error
      if (err instanceof PausedOfflineError) {
        // Network-class failure: pause, keep file + blocks + pair + translated.
        paused = true
        pauseReason = 'offline'
        // jobPhase stays null; translating cleared in finally.
      } else if (
        err instanceof TranslationServiceError &&
        (err.reason === 'engine_unavailable' ||
          err.reason === 'service_capacity' ||
          err.reason === 'rate_limited')
      ) {
        // Keep partial progress; Resume continues from the translated map.
        paused = true
        pauseReason = 'engine'
        error = err.message
      } else if (err.name === 'AbortError' && paused) {
        // Abort was triggered by the offline event handler — already set paused.
        // Nothing extra to do here.
      } else if (err.name === 'AbortError') {
        error = 'Translation cancelled.'
      } else {
        error = `Translation failed: ${errMessage(e)}`
      }
    } finally {
      translating = false
      justResumed = false
      progress = null
      aborter = null
      stopTipRotation()
      stopElapsedTicker()
      if (jobPhase === 'translating') jobPhase = null
    }
  }

  /** Build and download the .docx from the review-step blocks. */
  async function downloadReviewed() {
    if (!reviewBlocks || jobPhase === 'building') return
    error = null
    lastDownloadName = null
    jobPhase = 'building'
    try {
      const blob = await buildOutputBlob(blocks, pair, reviewBlocks)
      const outName = outputFileName(outputBase, pair, translationOutputKind(mtModeChoice), outputFormat)
      download(blob, outName)
      if (recoveryTimer) clearTimeout(recoveryTimer)
      recoveryTimer = null
      recoveryEnabled = false
      recoveryStatus = 'off'
      pendingRecovery = null
      void clearReviewRecovery()
      lastDownloadName = outName
      jobPhase = 'review'
    } catch (e) {
      error = `Failed to generate: ${errMessage(e)}`
      jobPhase = 'review'
    }
  }

  function resumeTranslation() {
    justResumed = true
    translateAndGenerate(true)
  }

  function cancelTranslation() {
    aborter?.abort()
  }

  /** Pick the first `PREVIEW_COUNT` substantive paragraphs (≥50 chars) to
   * sample. Paragraph-only: preview is a sanity check on tone & direction
   * before committing to a full-doc run, and short table cells wouldn't
   * tell the reviewer much on that front. */
  function pickPreviewSampleFromBlocks(bs: SourceBlock[]): string[] {
    const paragraphs = bs
      .filter((b): b is { kind: 'paragraph'; text: string } => b.kind === 'paragraph')
      .map((b) => b.text)
    const substantive = paragraphs.filter((p) => p.length >= PREVIEW_MIN_CHARS)
    const source = substantive.length >= PREVIEW_COUNT ? substantive : paragraphs
    return source.slice(0, PREVIEW_COUNT)
  }

  function pickPreviewSample(): string[] {
    return pickPreviewSampleFromBlocks(blocks)
  }

  /** Shared completion sampling for full translate and preview — same window
   * the loading-center ETA / throughput / pace sparkline read. */
  function noteCompletionSample(done: number) {
    // Blank and marker-only paragraphs settle synchronously, and a whole
    // batch's rows emit back-to-back, so many completions share one instant.
    // Coalesce a same-instant burst (<30ms, never a real round-trip) into one
    // sample whose `done` advances — ETA then divides real elapsed time by
    // real paragraphs, not by sample count. Cap the buffer: the ETA window
    // only reads the recent tail anyway.
    const now = performance.now()
    const last = recentCompletions[recentCompletions.length - 1]
    if (last && now - last.t < 30) {
      recentCompletions = [...recentCompletions.slice(0, -1), { t: last.t, done }]
    } else {
      const next = [...recentCompletions, { t: now, done }]
      recentCompletions = next.length > 100 ? next.slice(-100) : next
    }
  }

  async function runPreview() {
    if (blocks.length === 0) return
    error = null
    previewing = true
    preview = null
    const sample = pickPreviewSample()
    if (sample.length === 0) {
      previewing = false
      error = 'Nothing substantive to preview — this document is tables-only or very short.'
      return
    }
    // Same rich loading center as full translate: progress, ETA prior, elapsed,
    // live rows. Preview is often one slow batch — users need wait expectations.
    // Work-only total matches engine onProgress (usually equals sample.length).
    const workTotal = countTranslationWork(sample)
    progress = { done: 0, total: workTotal }
    liveItems = []
    expandedItems = new Set()
    jobStartMs = performance.now()
    elapsedMs = 0
    recentCompletions = [{ t: jobStartMs, done: 0 }]
    startTipRotation()
    startElapsedTicker()
    aborter = new AbortController()
    try {
      const translations = await translateParagraphs(sample, {
        pair,
        keepNames,
        signal: aborter.signal,
        onEngine: noteEngine,
        onProgress: (done, total) => {
          progress = { done: Math.min(done, total), total }
          noteCompletionSample(done)
        },
        onItem: ({ index, source, translation }) => {
          const next = [...liveItems, { index, source, translation }]
          liveItems = next.length > 200 ? next.slice(-200) : next
        },
      })
      preview = sample.map((source, i) => ({ source, translation: translations[i] ?? '' }))
    } catch (e) {
      const err = e as Error
      error = err.name === 'AbortError' ? 'Preview cancelled.' : `Preview failed: ${errMessage(e)}`
    } finally {
      previewing = false
      progress = null
      liveItems = []
      aborter = null
      stopTipRotation()
      stopElapsedTicker()
    }
  }

  function clearPreview() {
    preview = null
  }

  // ============================================================
  //  MULTI-FILE LANE SYSTEM (downloadable / offline build only)
  //
  //  Gated behind MULTI_FILE. vite.config builds the downloadable app with
  //  `--mode singlefile`; the hosted build and `npm run dev` leave MULTI_FILE
  //  FALSE, so EVERYTHING above (the single-document flow) renders and behaves
  //  exactly as before. All lane code lives below this line and in the
  //  {#if MULTI_FILE} template branch.
  //
  //  Each dropped file becomes a Job with its own JobController (per-job timing
  //  / live rows). A module-level queue runs at most MAX_CONCURRENT translates
  //  at once. A job failing or pausing only updates its own lane and frees its
  //  queue slot — siblings are unaffected.
  // ============================================================
  const MULTI_FILE = import.meta.env.MODE === 'singlefile'

  let jobs = $state<Job[]>([])
  let configurationLocked = $derived(
    parsing || translating || previewing || generating || paused || reviewBlocks !== null ||
    jobs.some((job) => job.translated.size > 0 || ['parsing', 'ready', 'translating', 'paused-offline', 'done'].includes(job.status)),
  )
  let uploadLimits = $derived.by(() => {
    const entitlement = sizeEntitlementFor({ local: mtEngineChoice === 'local', unlocked })
    return `${maxImportBytes(entitlement) / (1024 * 1024)} MB per file · PDFs up to ${maxPdfPages(entitlement)} pages`
  })
  /** id → controller. Held outside the Job so the Job stays a plain data record
   * (and JSON-safe), while the controller owns the reactive timers/getters. */
  let jobCtrls = new Map<string, JobController>()
  /** Which lane is expanded into the rich JobDetail, or null for the list. */
  let expandedId = $state<string | null>(null)

  function ctrlFor(id: string): JobController {
    let c = jobCtrls.get(id)
    if (!c) {
      c = new JobController()
      jobCtrls.set(id, c)
    }
    return c
  }

  let nextJobNum = 0
  function newJobId(): string {
    return `job-${Date.now()}-${nextJobNum++}`
  }

  /** Replace one job in the array by id (Svelte 5: reassign for reactivity). */
  function patchJob(id: string, patch: Partial<Job>) {
    jobs = jobs.map((j) => (j.id === id ? { ...j, ...patch } : j))
  }
  function getJob(id: string): Job | undefined {
    return jobs.find((j) => j.id === id)
  }

  /** Extract blocks for the multi-file path. Mirrors handleFile's per-format
   * extraction but returns the blocks (no shared component state) so each lane
   * parses independently. The single-document handleFile is left untouched. */
  async function extractBlocks(
    file: File,
    ext: Ext,
    onPage?: (done: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<SourceBlock[]> {
    const buf = await file.arrayBuffer()
    if (ext === 'docx') {
      const [{ default: JSZip }, { extractDocxBlocks }] = await Promise.all([
        import('jszip'),
        import('./document-extract'),
      ])
      const zip = await JSZip.loadAsync(buf)
      assertZipBudget(zip)
      const docXml = await zip.file('word/document.xml')?.async('string')
      if (!docXml) throw new Error('This file has no word/document.xml — is it a valid .docx?')
      const footnotesXml = await zip.file('word/footnotes.xml')?.async('string')
      const numberingXml = await zip.file('word/numbering.xml')?.async('string')
      const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string')
      return extractDocxBlocks(docXml, footnotesXml ?? undefined, numberingXml ?? undefined, relsXml ?? undefined)
    }
    if (ext === 'hwpx') {
      const [{ default: JSZip }, { extractHwpxBlocks }] = await Promise.all([
        import('jszip'),
        import('./document-extract'),
      ])
      const zip = await JSZip.loadAsync(buf)
      assertZipBudget(zip)
      const sections = zip
        .file(/^Contents\/section\d+\.xml$/i)
        .sort((a, b) => hwpxSectionIndex(a.name) - hwpxSectionIndex(b.name))
      if (sections.length === 0)
        throw new Error('This file has no Contents/section*.xml — is it a valid .hwpx?')
      assertHwpxSectionBudget(sections.length)
      const sectionXmls = await Promise.all(sections.map((s) => s.async('string')))
      return extractHwpxBlocks(sectionXmls)
    }
    if (ext === 'txt') {
      const { extractTxtBlocks } = await import('./document-extract')
      return extractTxtBlocks(buf)
    }
    if (ext === 'html') {
      const { extractHtmlBlocks, decodeTxt } = await import('./document-extract')
      return extractHtmlBlocks(decodeTxt(buf))
    }
    if (ext === 'md') {
      const { extractMdBlocks } = await import('./md-extract')
      return extractMdBlocks(buf)
    }
    const { extractParagraphsFromPdf } = await import('./pdf')
    return extractParagraphsFromPdf(buf, onPage, signal)
  }

  /** Engine-work total for multi-file progress (same basis as single-doc). */
  function countJobWork(bs: SourceBlock[]): number {
    return countTranslationWork(collectBlockTranslatables(bs))
  }

  /** Parse one file into its job: blocks + thumbnail + detected pair, status
   * parsing → ready (or error). Does not auto-start translation — the user
   * previews or translates from the expanded lane. */
  /** id → abort handle for a lane's in-flight parse, so removing a lane
   * actually stops its PDF extraction instead of letting it run to the end. */
  const parseAborters = new Map<string, AbortController>()
  /** id → abort handle for a lane's in-flight translation or preview. Cancel
   * and remove both abort this so the proxy stops receiving batches for a dead lane. */
  const translateAborters = new Map<string, AbortController>()
  /** Lanes currently running a Preview sample (status stays `ready`). */
  let previewingIds = $state(new Set<string>())
  /** Last successful Preview sample rows per lane (shown until dismissed or full translate). */
  let jobPreviews = $state(new Map<string, Array<{ source: string; translation: string }>>())

  async function parseAndQueue(id: string, file: File, ext: Ext) {
    const parseAb = new AbortController()
    parseAborters.set(id, parseAb)
    try {
      // PDF thumbnail in parallel — same approach as the single-doc path.
      if (ext === 'pdf') {
        const { renderPdfThumb } = await import('./pdf')
        renderPdfThumb(file).then((thumb) => {
          if (getJob(id)) patchJob(id, { thumb })
        })
      }
      const blocks = await extractBlocks(
        file,
        ext,
        (done, total) => {
          const c = jobCtrls.get(id)
          if (c) c.progress = { done, total }
        },
        parseAb.signal,
      )
      // Reset the parse-progress borrow so the bar starts clean for translation.
      const c = jobCtrls.get(id)
      if (c) c.progress = null
      const sample = flattenBlockText(blocks).join(' ')
      const src = detectLang(sample) ?? 'kr'
      const jobPair: LangPair = { source: src, target: src === 'en' ? 'kr' : 'en' }
      const total = countTranslatables(blocks)
      if (!getJob(id)) return // removed mid-parse
      patchJob(id, { blocks, pair: jobPair, status: 'ready', progress: { done: 0, total } })
    } catch (e) {
      // AbortError only fires when the lane was removed — getJob is falsy then.
      if (getJob(id)) patchJob(id, { status: 'error', error: `Failed to read file: ${errMessage(e)}` })
    } finally {
      parseAborters.delete(id)
    }
  }

  /** Worker the queue drives. CRITICAL: createQueue swallows thrown errors, so
   * this worker sets `job.status` for EVERY outcome itself. It only ever
   * mutates its own job + controller, so a failure/pause here can't affect a
   * sibling — and returning frees this job's queue slot for the next one. */
  async function translateJob(job: Job): Promise<void> {
    const id = job.id
    const live = getJob(id)
    if (!live || !live.blocks || !live.pair) {
      // Removed mid-queue (or never parseable) — free the slot guard.
      inFlight.delete(id)
      return
    }
    const blocks = live.blocks
    const pair = live.pair
    // The accumulator Map is shared by reference across patchJob's spreads, so
    // mutating it here also updates the Job in `jobs` (and survives a pause for
    // the resume path).
    const acc = live.translated
    const ctrl = ctrlFor(id)
    const isResume = live.status === 'paused-offline'

    patchJob(id, { status: 'translating', error: null })
    const flat = collectBlockTranslatables(blocks)
    const workTotal = countTranslationWork(flat)
    const workSeed = isResume ? countCompletedTranslationWork(flat, acc) : 0
    ctrl.startRun(workTotal, workSeed, isResume)

    const ab = new AbortController()
    translateAborters.set(id, ab)
    try {
      const translatedBlocks = await translateBlocks(
        blocks,
        {
          pair,
          keepNames,
          signal: ab.signal,
          onEngine: (engine, quality) => ctrl.noteEngine(engine, quality),
          onProgress: (done, t) => ctrl.noteProgress(done, t),
          onItem: (info) => {
            acc.set(info.index, info.translation)
            ctrl.noteItem(info)
          },
        },
        acc,
      )
      // onItem excludes passthroughs; keep the complete result for lossless re-downloads.
      collectBlockTranslatables(translatedBlocks).forEach((translation, index) => acc.set(index, translation))
      ctrl.progress = { done: workTotal, total: workTotal }
      const blob = await buildOutputBlob(blocks, pair, translatedBlocks)
      const outName = outputFileName(live.outputBase, pair, translationOutputKind(mtModeChoice), outputFormat)
      if (getJob(id)) {
        download(blob, outName)
        patchJob(id, { status: 'done', progress: { done: workTotal, total: workTotal } })
      }
    } catch (e) {
      const err = e as Error
      if (!getJob(id)) {
        // Lane removed mid-run — swallow; removeJob already cleaned up.
      } else if (err instanceof PausedOfflineError) {
        patchJob(id, { status: 'paused-offline' })
      } else if (
        err instanceof TranslationServiceError &&
        (err.reason === 'engine_unavailable' ||
          err.reason === 'service_capacity' ||
          err.reason === 'rate_limited')
      ) {
        patchJob(id, { status: 'paused-offline', error: err.message })
      } else if (err.name === 'AbortError') {
        patchJob(id, { status: 'error', error: 'Translation cancelled.' })
      } else {
        patchJob(id, { status: 'error', error: `Translation failed: ${errMessage(e)}` })
      }
    } finally {
      translateAborters.delete(id)
      ctrl.endRun()
      inFlight.delete(id)
    }
  }

  // The scheduler. At most MAX_CONCURRENT (2) jobs translate at once; the rest
  // queue — the proxy's KV rate limiter rejects a burst of all-at-once calls.
  const queue = createQueue(MAX_CONCURRENT, translateJob)

  /** Ids currently pending in the queue or actively translating. Guards against
   * double-enqueue (e.g. a Retry/Resume/Translate click on a job that is already
   * queued or running). The worker clears its id in its finally block. */
  const inFlight = new Set<string>()
  function enqueue(id: string) {
    const j = getJob(id)
    if (!j || inFlight.has(id)) return
    inFlight.add(id)
    queue.add(j)
  }

  /** Drop / browse handler for the multi-file path: append a job per file and
   * kick off its parse. Unsupported files become an immediate error lane so the
   * user sees which file was rejected (vs. a silent drop). */
  function addFiles(files: FileList | File[]) {
    const countCheck = validateImportFileCount(files.length)
    if (!countCheck.ok) {
      error = countCheck.message
      return
    }
    for (const file of Array.from(files)) {
      const fileCheck = validateImportFile(file)
      const id = newJobId()
      ctrlFor(id)
      if (!fileCheck.ok) {
        jobs = [
          ...jobs,
          {
            id,
            file,
            outputBase: initialOutputBase(file.name),
            ext: 'docx',
            sizeBytes: file.size,
            thumb: null,
            status: 'error',
            blocks: null,
            pair: null,
            progress: { done: 0, total: 0 },
            translated: new Map(),
            error: fileCheck.message,
          },
        ]
        continue
      }
      const ext = fileCheck.ext
      jobs = [
        ...jobs,
        {
          id,
          file,
          outputBase: initialOutputBase(file.name),
          ext,
          sizeBytes: file.size,
          thumb: null,
          status: 'parsing',
          blocks: null,
          pair: null,
          progress: { done: 0, total: 0 },
          translated: new Map(),
          error: null,
        },
      ]
      parseAndQueue(id, file, ext)
    }
  }

  function removeJob(id: string) {
    if (expandedId === id) expandedId = null
    parseAborters.get(id)?.abort()
    translateAborters.get(id)?.abort()
    const c = jobCtrls.get(id)
    if (c) c.dispose()
    jobCtrls.delete(id)
    inFlight.delete(id)
    if (previewingIds.has(id)) {
      const next = new Set(previewingIds)
      next.delete(id)
      previewingIds = next
    }
    if (jobPreviews.has(id)) {
      const next = new Map(jobPreviews)
      next.delete(id)
      jobPreviews = next
    }
    jobs = jobs.filter((j) => j.id !== id)
  }

  /** Cancel an in-flight lane translation or preview. Full translate leaves the
   * lane in place with "Translation cancelled." so Retry can re-enqueue; preview
   * stays `ready` and surfaces a soft message via job.error. */
  function cancelJob(id: string) {
    const j = getJob(id)
    if (!j) return
    if (j.status !== 'translating' && !previewingIds.has(id)) return
    translateAborters.get(id)?.abort()
  }

  /** Full-document translate for a ready (or failed) lane — used by Translate
   * document after optional Preview. */
  function startJob(id: string) {
    const j = getJob(id)
    if (!j || (j.status !== 'ready' && j.status !== 'error')) return
    if (previewingIds.has(id)) {
      translateAborters.get(id)?.abort()
    }
    if (j.status === 'error') patchJob(id, { status: 'ready', error: null })
    else if (j.error) patchJob(id, { error: null })
    const next = new Map(jobPreviews)
    next.delete(id)
    jobPreviews = next
    enqueue(id)
  }

  /** Sample the first preview paragraphs for one lane without committing the
   * full document. Status stays `ready` so the user can still Translate. */
  async function previewJob(id: string) {
    const j = getJob(id)
    if (!j?.blocks || !j.pair) return
    if (j.status === 'translating' || j.status === 'parsing' || previewingIds.has(id) || inFlight.has(id)) return
    expandedId = id
    const sample = pickPreviewSampleFromBlocks(j.blocks)
    if (sample.length === 0) {
      patchJob(id, { error: 'Nothing substantive to preview — this document is tables-only or very short.' })
      return
    }
    patchJob(id, { error: null })
    const cleared = new Map(jobPreviews)
    cleared.delete(id)
    jobPreviews = cleared
    const nextIds = new Set(previewingIds)
    nextIds.add(id)
    previewingIds = nextIds

    const ctrl = ctrlFor(id)
    const workTotal = countTranslationWork(sample)
    ctrl.startRun(workTotal, 0, false)
    const ab = new AbortController()
    translateAborters.set(id, ab)
    try {
      const translations = await translateParagraphs(sample, {
        pair: j.pair,
        keepNames,
        signal: ab.signal,
        onEngine: (engine, quality) => ctrl.noteEngine(engine, quality),
        onProgress: (done, total) => ctrl.noteProgress(Math.min(done, total), total),
        onItem: (info) => ctrl.noteItem(info),
      })
      if (!getJob(id)) return
      const rows = sample.map((source, i) => ({ source, translation: translations[i] ?? '' }))
      const next = new Map(jobPreviews)
      next.set(id, rows)
      jobPreviews = next
    } catch (e) {
      if (!getJob(id)) return
      const err = e as Error
      patchJob(id, {
        error: err.name === 'AbortError' ? 'Preview cancelled.' : `Preview failed: ${errMessage(e)}`,
      })
    } finally {
      ctrl.endRun()
      ctrl.progress = null
      translateAborters.delete(id)
      if (previewingIds.has(id)) {
        const next = new Set(previewingIds)
        next.delete(id)
        previewingIds = next
      }
    }
  }

  function clearJobPreview(id: string) {
    if (!jobPreviews.has(id)) return
    const next = new Map(jobPreviews)
    next.delete(id)
    jobPreviews = next
  }

  /** Skeleton-only for one lane: bilingual .docx with an empty translation
   * column. Offline-safe; no engine call. */
  async function skeletonJob(id: string) {
    const j = getJob(id)
    if (!j || !j.blocks || !j.pair || j.status === 'translating') return
    try {
      const blob = await buildBilingualDocx(j.blocks, j.pair)
      download(blob, outputFileName(j.outputBase, j.pair, 'skeleton'))
    } catch (e) {
      patchJob(id, { status: 'error', error: `Failed to generate: ${errMessage(e)}` })
    }
  }

  /** Re-enqueue a single failed job (per-lane Retry). Clears its error and
   * lets the queue pick it up again — only this job is touched. Guarded to the
   * error state so it can't double-enqueue a job that is queued or running. */
  function retryJob(id: string) {
    const j = getJob(id)
    if (!j || j.status !== 'error') return
    patchJob(id, { status: 'ready', error: null })
    enqueue(id)
  }

  /** Resume a paused-offline job (per-lane Resume). Re-enqueues it; translateJob
   * sees the paused-offline status and resumes from the job's `translated` map,
   * reusing the Task 7 resume path. */
  function resumeJob(id: string) {
    const j = getJob(id)
    if (!j || j.status !== 'paused-offline') return
    enqueue(id)
  }

  /** Re-trigger the download for an already-done job (per-lane Download). */
  async function downloadJob(id: string) {
    const j = getJob(id)
    if (!j || !j.blocks || !j.pair) return
    const translatedBlocks = applyBlockTranslations(j.blocks, replayTranslations(j))
    const blob = await buildOutputBlob(j.blocks, j.pair, translatedBlocks)
    download(blob, outputFileName(j.outputBase, j.pair, translationOutputKind(mtModeChoice), outputFormat))
  }

  /** Rebuild the flat translations array from a job's accumulated map so a
   * completed job can be re-downloaded without re-calling the engine. */
  function replayTranslations(j: Job): string[] {
    const total = countTranslatables(j.blocks ?? [])
    const out = new Array<string>(total).fill('')
    for (const [i, t] of j.translated) out[i] = t
    return out
  }

  function expandLane(id: string) {
    expandedId = id
  }
  function collapseLane() {
    expandedId = null
  }

  // Multi-file drop/browse handlers. Separate from the single-doc onDrop/onBrowse
  // so that path stays untouched; these append every dropped/selected file.
  function onDropZoneOver(e: DragEvent) {
    e.preventDefault()
    dragging = true
  }
  function onMultiDrop(e: DragEvent) {
    e.preventDefault()
    dragging = false
    const fs = e.dataTransfer?.files
    if (fs && fs.length) addFiles(fs)
  }
  function onMultiBrowse(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    if (input.files && input.files.length) addFiles(input.files)
    input.value = ''
  }
</script>

{#snippet translationSettings()}
  <details class="translation-settings">
    <summary>Translation settings <span>· {mtModeChoice === 'fast' ? 'Fast' : 'Quality'}</span></summary>
    <div class="settings-body">
      <div class="mode-options" role="group" aria-label="Translation mode">
        <button aria-pressed={mtModeChoice === 'quality'} disabled={configurationLocked} onclick={() => selectMtMode('quality')}>Quality</button>
        <button aria-pressed={mtModeChoice === 'fast'} disabled={configurationLocked} onclick={() => selectMtMode('fast')}>Fast</button>
      </div>
      <p>{mtModeChoice === 'quality' ? 'More thorough translation checks. Recommended for documents you plan to share.' : 'A quicker first draft with fewer checks. Some text may remain untranslated; review carefully.'}</p>
      <label class="indentation-setting"><span>Indentation</span>
        <select bind:value={indentation} disabled={translating || previewing || generating || jobPhase === 'building' || previewingIds.size > 0 || jobs.some((job) => job.status === 'translating')}>
          <option value="original">Compact (max one level)</option>
          <option value="none">No indentation</option>
        </select>
      </label>
      <label class="names-setting">
        <input type="checkbox" checked={keepNames} disabled={configurationLocked} onchange={(e) => { keepNames = e.currentTarget.checked; saveKeepNames(keepNames); clearPreview() }} />
        <span>Keep names as written</span>
      </label>
      <p>Personal and company names stay in their original script instead of being transliterated. They are not sent for translation.</p>
      <label class="indentation-setting"><span>Governing-language clause</span>
        <select bind:value={governing} disabled={jobPhase === 'building'}>
          <option value="off">None</option>
          <option value="source">{MULTI_FILE || !fileName ? 'Original-language' : LANGS[effectiveSource].label} version prevails</option>
          <option value="target">{MULTI_FILE || !fileName ? 'Translation-language' : LANGS[effectiveTarget].label} version prevails</option>
          <option value="equal">Both versions equal</option>
        </select>
      </label>
      {#if governing !== 'off'}<p>Adds a final row stating, in both languages, which version prevails if they differ.</p>{/if}
      {#if configurationLocked}<p>Translation settings are fixed for this document while work is in progress or a draft is ready for review. Change the file to start again.</p>{/if}
      {#if !MULTI_FILE && fileName && blocks.length > 0 && !reviewBlocks && !paused}
        <div class="template-option">
          <button class="quiet" onclick={generateSkeleton} disabled={configurationLocked}>{generating ? 'Building template…' : 'Download blank template'}</button>
          <p>A two-column Word document with an empty translation column. No translation request is sent.</p>
        </div>
      {/if}
    </div>
  </details>
{/snippet}

<main class:review-mode={!MULTI_FILE && reviewBlocks !== null}>
  <header class="app-header">
    <div class="brand">
      <!-- The two-column mark is the favicon motif: a left outlined column
           (source) and a right filled column (translation) — the product in
           one glyph. currentColor ties it to the ink wordmark. -->
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 100 100" width="30" height="30">
          <rect x="6" y="6" width="88" height="88" rx="22" fill="none" stroke="currentColor" stroke-width="6" />
          <rect x="30" y="30" width="15" height="40" rx="4" fill="none" stroke="currentColor" stroke-width="6" />
          <rect x="55" y="30" width="15" height="40" rx="4" fill="currentColor" />
        </svg>
      </span>
      <span class="brand-text">
        <h1 class="wordmark">Dual<span class="wordmark-alt">Draft</span></h1>
        <p class="tagline">Two columns — original and draft</p>
      </span>
    </div>
    <div class="auth-block">
      {#if localAvailable}
        <div class="engine-toggle" role="group" aria-label="Translation engine">
          <button class="engine-chip" aria-pressed={mtEngineChoice === 'hosted'} disabled={configurationLocked} onclick={() => selectMtEngine('hosted')}>Online</button>
          <button class="engine-chip" aria-pressed={mtEngineChoice === 'local'} disabled={configurationLocked} onclick={() => selectMtEngine('local')} title="Loopback Local engine on this machine. Experimental EN→KR uses the pinned NMT model when that launcher is running; other pairs need Ollama. Never falls back to the cloud.">Local</button>
        </div>
      {:else}
        <span class="online-status"><span class="status-dot" aria-hidden="true"></span>{unlocked ? 'Online · DeepL enabled' : 'Online'}</span>
      {/if}
    </div>
  </header>

  {#if MULTI_FILE}
    {@render translationSettings()}
    <!-- ============================================================
         MULTI-FILE LANE VIEW (downloadable / offline build only).
         The drop zone stays present so more files can be added at any time;
         each file is an independent lane. Clicking a lane expands it into the
         rich JobDetail; collapsing returns to the list.
         ============================================================ -->
    {#if expandedId && getJob(expandedId)}
      {@const ej = getJob(expandedId)!}
      {@const ec = ctrlFor(ej.id)}
      <section class="lane-expanded">
        <button class="link lane-collapse" onclick={collapseLane}>← all files</button>
        <div class="proof-card">
          {#if detectExt(ej.file.name) === 'pdf' && ej.thumb}
            <img class="proof-thumb proof-thumb--img" src={ej.thumb} alt="Page 1 preview" />
          {:else if detectExt(ej.file.name) === 'pdf'}
            <div class="proof-thumb proof-thumb--skeleton" aria-hidden="true"></div>
          {:else}
            <div class="proof-thumb proof-thumb--format">
              <span class="proof-ext">{(detectExt(ej.file.name) ?? 'file').toUpperCase()}</span>
            </div>
          {/if}
          <div class="proof-meta">
            <div class="proof-badges">
              <span class="proof-badge">{(detectExt(ej.file.name) ?? 'file').toUpperCase()}</span>
              <span class="proof-size">{formatBytes(ej.sizeBytes)}</span>
            </div>
            <strong class="file-name" title={ej.file.name}>{ej.file.name}</strong>
            <span class="proof-count">{countTranslatables(ej.blocks ?? [])} row{countTranslatables(ej.blocks ?? []) === 1 ? '' : 's'}</span>
          </div>
        </div>
        <JobDetail
          job={ej}
          translating={ej.status === 'translating'}
          previewing={previewingIds.has(ej.id)}
          generating={false}
          jobPhase={ej.status === 'translating'
            ? (ec.progress && ec.progress.done >= ec.progress.total ? 'building' : 'translating')
            : ej.status === 'done'
              ? 'complete'
              : null}
          lastDownloadName={ej.status === 'done' && ej.pair
            ? outputFileName(ej.outputBase, ej.pair, translationOutputKind(mtModeChoice), outputFormat)
            : null}
          progress={ec.progress}
          engineLabel={ec.engineLabel}
          throughputPpm={ec.throughputPpm}
          latencySeries={ec.latencySeries}
          etaLabel={ec.etaLabel}
          etaDisplay={ec.etaDisplay}
          displayPct={ec.pct}
          readyAt={ec.readyAt}
          elapsedMs={ec.elapsedMs}
          tipIndex={ec.tipIndex}
          tipMessages={TIP_MESSAGES}
          liveItems={ec.liveItems}
          expandedItems={ec.expandedItems}
          recentlyCopied={ec.recentlyCopied}
          translatableCount={ej.progress.total}
          previewCount={PREVIEW_COUNT}
          disabledReason={() => null}
          {formatHms}
          {sparkPath}
          paused={ej.status === 'paused-offline'}
          floorUsed={ec.floorUsed}
          onOutputBase={(value) => patchJob(ej.id, { outputBase: value })}
          onTranslate={() => startJob(ej.id)}
          onDownload={() => downloadJob(ej.id)}
          onPreview={() => previewJob(ej.id)}
          onSkeleton={() => skeletonJob(ej.id)}
          onCancel={() => cancelJob(ej.id)}
          onToggleExpand={(idx) => ec.toggleExpand(idx)}
          onCopy={(idx, text) => ec.copyTranslation(idx, text)}
          onResume={() => resumeJob(ej.id)}
          {outputFormat}
          outputKind={translationOutputKind(mtModeChoice)}
          showPreview={true}
          showSkeleton={true}
        />
        {#if jobPreviews.get(ej.id) && ej.status === 'ready' && !previewingIds.has(ej.id)}
          {@const lanePreview = jobPreviews.get(ej.id)!}
          <section class="preview">
            <div class="preview-head">
              <strong>Preview · {lanePreview.length} paragraph{lanePreview.length === 1 ? '' : 's'}</strong>
              <button class="link" onclick={() => clearJobPreview(ej.id)}>dismiss</button>
            </div>
            <div class="preview-table">
              {#each lanePreview as p, i (i)}
                <div class="preview-row">
                  <div class="preview-cell src lang-{ej.pair?.source}">{p.source}</div>
                  <div class="preview-cell tgt lang-{ej.pair?.target}">{p.translation}</div>
                </div>
              {/each}
            </div>
            <p class="preview-hint">
              If this reads right, choose <em>Translate document</em> to create the full draft.
            </p>
          </section>
        {/if}
        {#if ej.error && ej.status !== 'translating' && ej.status !== 'done'}
          <div class="error" role="alert">
            <span class="error-label">Error</span>
            <pre class="error-text">{ej.error}</pre>
          </div>
        {/if}
      </section>
    {:else}
      <section class="step" aria-label="Documents">
        <p class="eyebrow"><span class="eyebrow-num">01</span> documents</p>
        <div
          class="drop-zone drop-zone--compact"
          class:active={dragging}
          ondragenter={onDropZoneOver}
          ondragover={onDropZoneOver}
          ondragleave={onDragLeave}
          ondrop={onMultiDrop}
          onclick={() => fileInput?.click()}
          onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput?.click() } }}
          role="button"
          tabindex="0"
          aria-label="Drop .docx, .hwpx, .pdf, .txt, .html, or .md files here, or press Enter to browse"
        >
          <div class="drop-body">
            <p class="drop-main drop-main--compact">{dragging ? 'Drop to add' : 'Drop documents — each gets its own lane.'}</p>
            <p class="drop-formats">DOCX · HWPX · PDF · TXT · HTML · MD · multiple at once</p>
            <p class="drop-sub">
              <span class="drop-browse">Click to browse</span> or drag files here
            </p>
            <p class="drop-network">Nothing is sent until you preview or translate. <a href={NETWORK_PAGE} target="_blank" rel="noopener" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>What leaves your browser</a></p>
          </div>
          <input
            bind:this={fileInput}
            type="file"
            accept=".docx,.hwpx,.pdf,.txt,.html,.htm,.md,.markdown"
            multiple={MULTI_FILE}
            onchange={onMultiBrowse}
            class="visually-hidden"
            tabindex="-1"
            aria-hidden="true"
          />
        </div>
      </section>

      {#if jobs.length > 0}
        <section class="lane-list" aria-label="Files">
          {#each jobs as j (j.id)}
            <FileLane
              job={j}
              ctrl={ctrlFor(j.id)}
              onExpand={() => expandLane(j.id)}
              onRetry={() => retryJob(j.id)}
              onResume={() => resumeJob(j.id)}
              onDownload={() => downloadJob(j.id)}
              onRemove={() => removeJob(j.id)}
            />
          {/each}
        </section>
      {/if}
    {/if}
  {:else}
  {#if parsing}
    <!-- READING STATE: the drop-to-loaded gap. PDF parsing (worker + per-page
         extraction) can run 10–15s; show a proof-card skeleton so the upload
         reads as working, not frozen. Determinate page counter for PDFs. -->
    <section class="reading-center" aria-live="polite" aria-busy="true">
      <div class="proof-card proof-card--skeleton">
        <div class="proof-thumb proof-thumb--skeleton" aria-hidden="true"></div>
        <div class="proof-meta">
          <div class="proof-skeleton-line proof-skeleton-line--badge"></div>
          <div class="proof-skeleton-line proof-skeleton-line--name"></div>
          {#if parseProgress}
            <p class="proof-parse-progress">
              Reading page {parseProgress.done} of {parseProgress.total}
            </p>
          {:else}
            <div class="proof-skeleton-line proof-skeleton-line--count"></div>
          {/if}
          <button class="link danger" onclick={() => parseAborter?.abort()}>cancel</button>
        </div>
      </div>
    </section>
  {:else if !fileName}
    {#if pendingRecovery}
      <section class="recovery-banner" aria-label="Recovered review draft">
        <div>
          <strong>Continue your saved review?</strong>
          <p>{pendingRecovery.fileName} · saved temporarily on this device</p>
        </div>
        <div class="recovery-banner-actions">
          <button class="primary" onclick={resumeRecoveredReview}>Continue review</button>
          <button class="link" onclick={discardRecoveredReview}>discard</button>
        </div>
      </section>
    {/if}
    <!-- EMPTY STATE: numbered "step" sections from the ui_kits design.
         Step ① owns the drop zone; step ② owns the direction picker.
         Step labels make the flow obvious to first-time users without
         crowding the canvas. -->
    <section class="step" aria-label="Step 1: Document">
      <p class="eyebrow"><span class="eyebrow-num">01</span> document</p>
      <div
        class="drop-zone"
        class:active={dragging}
        ondragenter={onDragOver}
        ondragover={onDragOver}
        ondragleave={onDragLeave}
        ondrop={onDrop}
        onclick={() => fileInput?.click()}
        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput?.click() } }}
        role="button"
        tabindex="0"
        aria-label="Drop a .docx, .hwpx, .pdf, .txt, .html, or .md file here, or press Enter to browse"
      >
        <!-- Centered two-column illustration: outlined column (source) + filled
             column (translation) — the product in one glyph, center-stage. -->
        <div class="drop-illustration" aria-hidden="true">
          <svg class="drop-motif-center" viewBox="0 0 100 84">
            <rect x="22" y="10" width="22" height="64" rx="5" fill="none" stroke="currentColor" stroke-width="5" />
            <rect x="56" y="10" width="22" height="64" rx="5" fill="currentColor" />
          </svg>
        </div>
        <div class="drop-body">
          <p class="drop-main">{dragging ? 'Drop to add' : 'Drop a document'}</p>
          <p class="drop-formats">DOCX · HWPX · PDF · TXT · HTML · MD</p>
          <p class="drop-sub">
            <span class="drop-browse">Click to browse</span> or drag a file here
          </p>
          <p class="drop-limits">{uploadLimits}</p>
          <p class="drop-network">Nothing is sent until you preview or translate. <a href={NETWORK_PAGE} target="_blank" rel="noopener" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>What leaves your browser</a></p>
        </div>
        <input
          bind:this={fileInput}
          type="file"
          accept=".docx,.hwpx,.pdf,.txt,.html,.htm,.md,.markdown"
          onchange={onBrowse}
          class="visually-hidden"
          tabindex="-1"
          aria-hidden="true"
        />
      </div>
    </section>

    <!-- Step ②: Language pair. Source defaults to auto-detect (script
         frequency over the document's first paragraphs); both selects
         persist. Twelve possible directions across the four languages. -->
    <section class="step" aria-label="Step 2: Languages">
      <p class="eyebrow"><span class="eyebrow-num">02</span> languages</p>
      <div class="pair-picker">
        <div class="pair-selects">
          <label class="pair-select">
            <span class="pair-label">From</span>
            <select
              value={sourceChoice}
              onchange={(e) => setSourceChoice((e.currentTarget as HTMLSelectElement).value as SourceChoice)}
              disabled={configurationLocked}
            >
              <option value="auto">Auto-detect</option>
              {#each LANG_IDS as id (id)}
                <option value={id}>{LANGS[id].label === LANGS[id].nativeLabel ? LANGS[id].label : `${LANGS[id].label} · ${LANGS[id].nativeLabel}`}</option>
              {/each}
            </select>
          </label>
          <span class="pair-arrow" aria-hidden="true">→</span>
          <label class="pair-select">
            <span class="pair-label">To</span>
            <select
              value={targetChoice}
              onchange={(e) => setTargetChoice((e.currentTarget as HTMLSelectElement).value as Lang)}
              disabled={configurationLocked}
            >
              {#each LANG_IDS as id (id)}
                <option value={id}>{LANGS[id].label === LANGS[id].nativeLabel ? LANGS[id].label : `${LANGS[id].label} · ${LANGS[id].nativeLabel}`}</option>
              {/each}
            </select>
          </label>
        </div>
        <p class="pair-note">
          {#if sourceChoice === 'auto'}
            The source language is detected when you add a document.
          {:else if sourceChoice === targetChoice}
            Source and target match — the target falls back to {LANGS[effectiveTarget].label}.
          {:else}
            Translating {pairLabel(pair)}.
          {/if}
        </p>
      </div>
      {@render translationSettings()}
    </section>
  {:else}
    <!-- LOADED STATE: proof card + actions, preview as the main canvas. -->
    {#if !reviewBlocks}
    <section class="file-strip">
      <!-- Proof card: thumbnail (PDF) or format badge (docx/hwpx), type badge,
           size, and translatable row count once parsed. -->
      <div class="proof-card">
        {#if currentFile && detectExt(currentFile.name) === 'pdf'}
          {#if thumbUrl}
            <img class="proof-thumb proof-thumb--img" src={thumbUrl} alt="Page 1 preview" />
          {:else}
            <!-- Thumbnail still rendering -->
            <div class="proof-thumb proof-thumb--skeleton" aria-hidden="true"></div>
          {/if}
        {:else if currentFile}
          <!-- Format card for docx / hwpx -->
          <div class="proof-thumb proof-thumb--format">
            <span class="proof-ext">{(detectExt(currentFile.name) ?? 'file').toUpperCase()}</span>
          </div>
        {/if}
        <div class="proof-meta">
          <div class="proof-badges">
            {#if currentFile}
              <span class="proof-badge">{(detectExt(currentFile.name) ?? 'file').toUpperCase()}</span>
              <span class="proof-size">{formatBytes(currentFile.size)}</span>
            {/if}
          </div>
          <strong class="file-name" title={fileName ?? ''}>{fileName}</strong>
          {#if blocks.length > 0}
            <span class="proof-count">{translatableCount} row{translatableCount === 1 ? '' : 's'}</span>
          {:else}
            <div class="proof-skeleton-line proof-skeleton-line--count"></div>
          {/if}
          <button class="link danger proof-change" onclick={resetDoc} disabled={translating || previewing || generating || jobPhase === 'building'}>
            change file
          </button>
        </div>
      </div>
      {#if currentFile && detectExt(currentFile.name) === 'pdf' && !reviewBlocks}
        <p class="pdf-guidance">PDF text is reconstructed into paragraphs. Check the row count and try a sample preview before translating the full document.</p>
      {/if}
      <div class="file-route">
        <div class="route-controls">
          <label class="strip-select" title="Source language">
            <select
              value={sourceChoice}
              onchange={(e) => setSourceChoice((e.currentTarget as HTMLSelectElement).value as SourceChoice)}
              disabled={configurationLocked}
            >
              <option value="auto">Auto{detected ? ` (${LANGS[detected].label})` : ''}</option>
              {#each LANG_IDS as id (id)}
                <option value={id}>{LANGS[id].label}</option>
              {/each}
            </select>
          </label>
          <button
            class="swap-btn"
            onclick={swap}
            disabled={configurationLocked}
            title="Swap source and target"
            aria-label="Swap source and target language"
          >
            <span aria-hidden="true">⇄</span>
          </button>
          <label class="strip-select" title="Target language">
            <select
              value={effectiveTarget}
              onchange={(e) => {
                const el = e.currentTarget as HTMLSelectElement
                const next = el.value as Lang
                setTargetChoice(next)
                // Native <select> keeps the clicked option even when the
                // derived target is unchanged; snap the control to the pair.
                el.value = next !== effectiveSource ? next : pairFallbackTarget(effectiveSource)
              }}
              disabled={configurationLocked}
            >
              {#each LANG_IDS as id (id)}
                <option value={id} selected={id === effectiveTarget}>{LANGS[id].label}</option>
              {/each}
            </select>
          </label>
        </div>
        <span class="route-metrics" title="Each row becomes one aligned pair in the bilingual .docx.">
          <span class="metric"><span class="metric-num">{translatableCount}</span> row{translatableCount === 1 ? '' : 's'}</span>
          {#if tableCount > 0}
            <span class="metric metric-sub">{paragraphCount} para + {tableCount} table{tableCount === 1 ? '' : 's'}</span>
          {:else}
            <span class="metric metric-sub">{paragraphCount} para</span>
          {/if}
        </span>
      </div>
      {#if targetChoice === effectiveSource}
        <p class="action-hint">
          Source and target match — the target falls back to {LANGS[effectiveTarget].label}.
        </p>
      {:else if sourceChoice === 'auto' && !detected && blocks.length > 0}
        <p class="action-hint">
          The source language couldn't be detected from the text — defaulted to Korean. Check the pair above before translating.
        </p>
      {/if}
      {@render translationSettings()}
    </section>
    {/if}

    <!-- Single-document detail: the action row (translate / preview / skeleton
         / cancel) and the rich live loading center. Presentational — every
         value and callback below is owned by this component. -->
    <!-- Visually-hidden aria-live region announces pause/resume to screen readers. -->
    <div aria-live="polite" aria-atomic="true" class="visually-hidden">
      {#if paused}{pauseReason === 'engine' ? 'Translation engine paused' : 'Connection lost — paused'}{/if}
      {#if justResumed}Resuming{/if}
    </div>

    {#if job && !reviewBlocks}
      <JobDetail
        {job}
        {translating}
        {previewing}
        {generating}
        {jobPhase}
        {lastDownloadName}
        {progress}
        {engineLabel}
        {throughputPpm}
        {latencySeries}
        {etaLabel}
        {etaDisplay}
        {displayPct}
        {readyAt}
        {elapsedMs}
        {tipIndex}
        tipMessages={TIP_MESSAGES}
        {liveItems}
        {expandedItems}
        {recentlyCopied}
        {translatableCount}
        previewCount={PREVIEW_COUNT}
        {disabledReason}
        {formatHms}
        {sparkPath}
        {paused}
        {pauseReason}
        {floorUsed}
        onOutputBase={(value) => (outputBase = value)}
        onTranslate={translateAndGenerate}
        onPreview={runPreview}
        onSkeleton={generateSkeleton}
        onCancel={cancelTranslation}
        onToggleExpand={toggleExpand}
        onCopy={copyTranslation}
        onResume={resumeTranslation}
        {outputFormat}
        outputKind={translationOutputKind(mtModeChoice)}
        reviewBeforeDownload={true}
        showSkeleton={false}
      />
    {/if}

    <!-- Visible "why disabled" hint. The Translate / Preview buttons grey
         out silently (no document, busy generating) — surfacing the reason
         inline makes the next action obvious. -->
    {#if disabledReason() && !translating && !previewing}
      <p class="action-hint">{disabledReason()}</p>
    {/if}

    {#if (jobPhase === 'review' || jobPhase === 'building') && reviewBlocks && originalReviewBlocks && fileName}
      {#if experimentalNmt}
        <p class="fallback-note" role="status">Experimental local EN→KR NMT draft.</p>
      {/if}
      {#if floorUsed}
        <p class="fallback-note" role="status">Emergency translation model used for some rows.</p>
      {/if}
      <ReviewWorkspace
        sourceBlocks={blocks}
        draftBlocks={reviewBlocks}
        originalDraftBlocks={originalReviewBlocks}
        reviewed={reviewedBlocks}
        {pair}
        {fileName}
        {outputBase}
        {lastDownloadName}
        outputKind={translationOutputKind(mtModeChoice)}
        building={jobPhase === 'building'}
        {recoveryEnabled}
        {recoveryStatus}
        {outputFormat}
        onDraftChange={updateReviewBlocks}
        {indentation}
        onIndentationChange={(value) => { indentation = value; queueRecovery() }}
        onReviewedChange={updateReviewedBlocks}
        onRecoveryChange={setRecoveryEnabled}
        onFormatChange={(f) => (outputFormat = f)}
        onOutputBase={(value) => { outputBase = value; queueRecovery() }}
        onNewDocument={resetDoc}
        onDownload={downloadReviewed}
        onRetranslate={retranslateRow}
        {retranslatingRow}
        {retranslateFailure}
      />
    {/if}

    {#if preview && !reviewBlocks}
      <section class="preview">
        <div class="preview-head">
          <strong>Preview · {preview.length} paragraph{preview.length === 1 ? '' : 's'}</strong>
          <button class="link" onclick={clearPreview}>dismiss</button>
        </div>
        <div class="preview-table">
          {#each preview as p, i (i)}
            <div class="preview-row">
              <!-- Source always on the left, translation on the right —
                   mirrors the output .docx regardless of direction. -->
              <div class="preview-cell src lang-{pair.source}">{p.source}</div>
              <div class="preview-cell tgt lang-{pair.target}">{p.translation}</div>
            </div>
          {/each}
        </div>
        <p class="preview-hint">
          If this reads right, choose <em>Translate document</em> to create the full draft for review.
        </p>
      </section>
    {/if}
  {/if}

  {#if error && !paused}
    <div class="error" role="alert">
      <span class="error-label">Error</span>
      <pre class="error-text">{error}</pre>
    </div>
  {/if}
  {/if}

  {#if MULTI_FILE}
    <!-- Only the downloaded copy shows its age — the hosted site is always current. -->
    <p class="build-stamp">Downloaded copy · built {__BUILD_DATE__} · latest at dualdraft.pages.dev</p>
  {/if}
</main>

<style>
  main {
    max-width: var(--content-max);
    margin: 0 auto;
    /* Optically heavier bottom than top so the page sits rather than floats. */
    padding: var(--sp-7) var(--sp-4) var(--sp-9);
  }
  main.review-mode { max-width: 1200px; padding-top: var(--sp-5); }
  .review-mode .app-header { margin-bottom: var(--sp-5); }

  /* ---------- masthead ---------- */
  .app-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-5);
    margin-bottom: var(--sp-6);
    padding-bottom: var(--sp-4);
    /* Printed-masthead double rule: a solid ink line, then a hairline 4px
       below drawn via ::after. */
    border-bottom: 1px solid var(--text);
    position: relative;
  }
  .app-header::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -4px;
    height: 1px;
    background: var(--border-strong);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
  }
  .brand-mark {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--text);
  }
  .brand-mark svg {
    display: block;
  }
  .brand-text {
    min-width: 0;
  }
  .wordmark {
    margin: 0;
    font-family: var(--serif);
    font-size: var(--fs-h1);
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1;
  }
  .wordmark-alt {
    color: var(--text-muted);
  }
  .build-stamp {
    margin-top: 3rem;
    text-align: center;
    font-size: 0.75rem;
    color: var(--text-faint);
  }

  .tagline {
    margin: 0.4rem 0 0;
    font-family: var(--sans);
    font-size: var(--fs-sm);
    letter-spacing: 0.02em;
    color: var(--text-faint);
  }
  .auth-block {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--sp-2);
  }
  .online-status {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    color: var(--text-muted);
    font-size: var(--fs-sm);
    padding-block: var(--sp-2);
    white-space: nowrap;
  }
  .status-dot { width: 6px; height: 6px; background: var(--ink-accent); border-radius: 50%; }
  .engine-toggle, .mode-options { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
  button[aria-pressed='true'] { border-color: var(--ink-accent); color: var(--ink-accent); background: var(--ink-accent-wash); }
  .translation-settings { margin-top: var(--sp-4); border-top: 1px solid var(--border); }
  .translation-settings summary { padding: var(--sp-3) 0; cursor: pointer; font-size: var(--fs-sm); font-weight: 500; }
  .translation-settings summary span { color: var(--text-muted); font-weight: 400; }
  .settings-body { padding: var(--sp-2) 0 var(--sp-4); }
  .indentation-setting { display: flex; flex-direction: column; align-items: flex-start; gap: 0.3rem; margin-top: var(--sp-3); font-size: var(--fs-sm); color: var(--text-muted); }
  .names-setting { display: flex; align-items: center; gap: 0.5rem; margin-top: var(--sp-3); font-size: var(--fs-sm); }
  .drop-network { margin: 0.4rem 0 0; font-size: var(--fs-sm); color: var(--text-muted); }
  .drop-network a { color: inherit; text-underline-offset: 3px; }
  .indentation-setting select { min-height: var(--control-height); padding: 0.45rem 0.5rem; }
  .settings-body p, .pdf-guidance { margin: var(--sp-2) 0 0; max-width: 70ch; color: var(--text-muted); font-size: var(--fs-sm); }
  .template-option { margin-top: var(--sp-4); }
  .drop-limits { margin: var(--sp-4) 0 0; color: var(--text-muted); font-size: var(--fs-sm); }

  /* ---------- section eyebrow (replaces the numbered step labels) ---------- */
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
  .eyebrow-num {
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  .eyebrow-num::after {
    content: '';
    display: inline-block;
    width: 1.4rem;
    height: 1px;
    background: var(--border-strong);
    vertical-align: middle;
    margin-left: 0.55rem;
  }
  /* ---------- custom select (native <select>, restyled) ----------
     appearance:none + an inline chevron data-URI styles the closed control
     fully while keeping native keyboard / screen-reader behaviour and the
     OS-rendered option list. */
  select {
    appearance: none;
    -webkit-appearance: none;
    font-family: inherit;
    color: var(--text);
    background-color: var(--bg-alt);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%236f6c62' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 0.65rem center;
    border: 1px solid var(--border);
    cursor: pointer;
    transition: border-color var(--dur-fast);
  }
  select:hover:not(:disabled) {
    border-color: var(--border-strong);
  }
  select:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  /* ---------- language pair picker (empty state) ---------- */
  .pair-picker {
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-alt);
    padding: var(--sp-4) var(--sp-5);
    box-shadow: var(--shadow-1);
  }
  .pair-selects {
    display: flex;
    align-items: flex-end;
    gap: var(--sp-4);
    flex-wrap: wrap;
  }
  .pair-select {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.45rem;
    flex: 1 1 160px;
    min-width: 0;
  }
  .pair-label {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    text-transform: uppercase;
    letter-spacing: 0.16em;
    color: var(--text-faint);
    font-weight: 500;
  }
  .pair-select select {
    min-height: var(--control-height);
    padding: 0.55rem 2rem 0.55rem 0.75rem;
    font-size: var(--fs-body);
    border-radius: var(--r-sm);
  }
  /* Direction chip — the from→to relationship as a deliberate token. */
  .pair-arrow {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    margin-bottom: 1px;
    border-radius: 50%;
    background: var(--ink-accent);
    color: var(--bg-alt);
    font-size: 0.95rem;
    line-height: 1;
  }
  .pair-note {
    margin: 0.85rem 0 0;
    font-size: var(--fs-sm);
    line-height: 1.5;
    color: var(--text-muted);
  }

  /* Compact pair selects inside the loaded-state file strip. */
  .strip-select {
    min-width: 0;
  }
  .strip-select select {
    min-height: var(--control-height);
    padding: 0.32rem 1.65rem 0.32rem 0.55rem;
    font-size: var(--fs-sm);
    border-radius: var(--r-sm);
    background-position: right 0.45rem center;
  }
  /* ---------- drop zone (empty state) — a ruled sheet of paper ---------- */
  .drop-zone {
    position: relative;
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    padding: 2.4rem 2rem 2.2rem;
    background: var(--bg-alt);
    box-shadow: var(--shadow-2);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    transition:
      border-color var(--dur-mid),
      box-shadow var(--dur-mid),
      transform var(--dur-mid) var(--ease-spring);
  }
  .drop-zone:hover {
    border-color: var(--border-strong);
    box-shadow: var(--shadow-3);
  }
  .drop-zone.active {
    border-color: var(--ink-accent);                                          /* signal 1: border */
    box-shadow:
      0 0 0 4px color-mix(in srgb, var(--ink-accent) 18%, transparent),
      var(--shadow-3);                                                          /* signal 2: glow */
    transform: translateY(-2px);
  }
  @media (prefers-reduced-motion: reduce) {
    .drop-zone.active {
      box-shadow: none;
      transform: none;
    }
  }
  /* Centered illustration: the bilingual-columns motif, now center-stage
     rather than tucked in a corner. Transitions color on drag active. */
  .drop-illustration {
    display: flex;
    justify-content: center;
    margin-bottom: 1.2rem;
    pointer-events: none;
  }
  .drop-motif-center {
    width: 56px;
    height: auto;
    color: var(--border-strong);
    transition: color var(--dur-mid);
  }
  .drop-zone.active .drop-motif-center {
    color: var(--ink-accent);
  }
  .drop-body {
    position: relative;
    text-align: center;
  }
  .drop-main {
    margin: 0 0 0.5rem;
    font-family: var(--serif);
    font-size: var(--fs-hero);
    font-weight: 600;
    line-height: 1.15;
    letter-spacing: -0.02em;
    color: var(--text);
    text-wrap: balance;
  }
  /* Supported-formats line */
  .drop-formats {
    margin: 0 0 0.75rem;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    text-transform: uppercase;
    letter-spacing: 0.2em;
    color: var(--text-faint);
  }
  .drop-sub {
    margin: 0;
    font-size: var(--fs-sm);
    line-height: 1.6;
    color: var(--text-muted);
    max-width: 52ch;
    overflow-wrap: anywhere;
  }
  .drop-browse {
    color: var(--text);
    display: inline-block;
    padding: 0.55rem 0.9rem;
    margin-right: var(--sp-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-sm);
    font-weight: 500;
    background: var(--bg);
  }


  /* ---------- multi-file lane view (offline build only) ---------- */
  /* Compact drop zone: stays present above the lane list so more files can be
     added at any time, so it takes less vertical room than the empty-state one. */
  .drop-zone--compact {
    padding: 1.4rem 1.5rem;
    margin-bottom: var(--sp-5);
  }
  .drop-main--compact {
    font-size: var(--fs-h2);
    margin-bottom: 0.4rem;
  }
  /* Lanes stack vertically and scroll; designed to stay readable at ~10. */
  .lane-list {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  /* Expanded single-lane view wrapper — a back link, the proof card, then the
     reused JobDetail. */
  .lane-expanded {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
  .lane-collapse {
    align-self: flex-start;
    font-size: var(--fs-sm);
  }

  /* ---------- proof card (loaded state) ---------- */
  .proof-card {
    display: flex;
    align-items: flex-start;
    gap: 0.85rem;
    padding-bottom: 0.75rem;
    border-bottom: 1px solid var(--border);
    margin-bottom: 0.2rem;
  }
  .proof-card--skeleton {
    /* Shown in reading-center; override padding */
    padding-bottom: 0;
    border-bottom: none;
    margin-bottom: 0;
    justify-content: center;
    padding: 2rem 1.25rem;
  }
  /* Thumbnail: PDF first page render */
  .proof-thumb--img {
    flex: 0 0 auto;
    width: 48px;
    height: auto;
    border: 1px solid var(--border);
    border-radius: var(--r-sm);
    display: block;
    object-fit: cover;
  }
  /* Format card: shown for docx / hwpx, or while PDF thumb loads */
  .proof-thumb--format {
    flex: 0 0 auto;
    width: 48px;
    height: 58px;
    border: 1px solid var(--border);
    border-radius: var(--r-sm);
    background: var(--bg);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .proof-ext {
    font-family: var(--mono);
    font-size: 0.62rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    color: var(--ink-accent);
  }
  /* Skeleton placeholder while thumbnail or parse is in progress */
  .proof-thumb--skeleton {
    flex: 0 0 auto;
    width: 48px;
    height: 58px;
    border-radius: var(--r-sm);
    background: var(--bg-elevated);
    animation: proof-shimmer 1.4s ease-in-out infinite alternate;
  }
  @keyframes proof-shimmer {
    from { opacity: 0.6; }
    to   { opacity: 1;   }
  }
  @media (prefers-reduced-motion: reduce) {
    .proof-thumb--skeleton { animation: none; }
  }
  .proof-meta {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    min-width: 0;
    flex: 1 1 auto;
  }
  .proof-badges {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .proof-badge {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    font-weight: 600;
    letter-spacing: 0.1em;
    color: var(--ink-accent);
    padding: 1px 5px;
    background: var(--ink-accent-wash);
    border-radius: var(--r-sm);
  }
  .proof-size {
    font-family: var(--mono);
    font-size: var(--fs-micro);
    color: var(--text-faint);
  }
  .proof-count {
    font-family: var(--mono);
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }
  .proof-change {
    margin-top: 0.2rem;
    font-size: var(--fs-sm);
    /* flex-column parent stretches buttons full-width, which floats the
       centered label into the middle of the card — pin it left instead */
    align-self: flex-start;
  }
  /* Skeleton lines for badges / count while parsing */
  .proof-skeleton-line {
    border-radius: var(--r-sm);
    background: var(--bg-elevated);
    animation: proof-shimmer 1.4s ease-in-out infinite alternate;
  }
  @media (prefers-reduced-motion: reduce) {
    .proof-skeleton-line { animation: none; }
  }
  .proof-skeleton-line--badge {
    width: 3.5rem;
    height: 1rem;
  }
  .proof-skeleton-line--name {
    width: 12rem;
    height: 0.85rem;
  }
  .proof-skeleton-line--count {
    width: 5rem;
    height: 0.75rem;
  }
  /* Determinate page counter during PDF parse */
  .proof-parse-progress {
    margin: 0;
    font-family: var(--mono);
    font-size: var(--fs-sm);
    color: var(--ink-accent);
  }

  /* ---------- file strip (loaded state) — calm two-tier card ---------- */
  .file-strip {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding: 0.85rem 1rem;
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-alt);
    margin-bottom: var(--sp-5);
    box-shadow: var(--shadow-1);
  }
  .file-id {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
  }
  .file-icon {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--text-muted);
  }
  .file-name {
    flex: 1 1 auto;
    min-width: 0;
    font-weight: 600;
    letter-spacing: -0.005em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .file-route {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.85rem;
    flex-wrap: wrap;
    padding-top: 0.7rem;
    border-top: 1px solid var(--border);
  }
  .route-controls {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    flex-wrap: wrap;
  }
  /* Circular direction toggle between the two language selects. */
  .swap-btn {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-muted);
    font-size: 0.85rem;
    transition:
      color var(--dur-fast),
      border-color var(--dur-fast),
      transform var(--dur-mid) var(--ease-spring);
  }
  .swap-btn:hover:not(:disabled) {
    color: var(--ink-accent);
    border-color: var(--ink-accent);
    background: var(--bg);
    transform: rotate(180deg);
  }
  .route-metrics {
    display: inline-flex;
    align-items: baseline;
    gap: 0.6rem;
    font-family: var(--mono);
    font-size: var(--fs-sm);
    color: var(--text-muted);
    cursor: help;
  }
  .metric-num {
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .metric-sub {
    color: var(--text-faint);
    font-size: var(--fs-micro);
  }

  /* ---------- buttons ---------- */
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
  /* Minimal inline text-action (change file, dismiss). No border, no bg. */
  button.link {
    padding: 0;
    background: none;
    border: none;
    color: var(--ink-accent);
    font-size: inherit;
    text-decoration: none;
    border-radius: 0;
  }
  button.link:hover:not(:disabled) {
    color: var(--ink-accent-hover);
    background: none;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  button.link:active:not(:disabled) {
    transform: none;
  }
  button.link.danger {
    color: var(--text-muted);
  }
  button.link.danger:hover:not(:disabled) {
    color: var(--error);
  }

  /* ---------- error — editorial margin note ---------- */
  .error {
    margin-top: var(--sp-5);
    padding: 0.7rem 0.95rem;
    background: var(--bg-alt);
    border: 1px solid var(--border);
    border-radius: 0 var(--r-md) var(--r-md) 0;
  }
  .error-label {
    display: block;
    margin-bottom: 0.3rem;
    font-family: var(--mono);
    font-size: var(--fs-micro);
    text-transform: uppercase;
    letter-spacing: 0.14em;
    color: var(--error);
  }
  .error-text {
    margin: 0;
    color: var(--text);
    font-size: var(--fs-sm);
    line-height: 1.55;
    /* pre element: keep newlines but wrap long lines, use body font */
    white-space: pre-wrap;
    word-break: break-word;
    font-family: inherit;
  }
  /* ---------- preview canvas (main content in loaded state) ---------- */
  .preview {
    margin-top: var(--sp-2);
    padding: 1.1rem 1.25rem 1.25rem;
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-alt);
    box-shadow: var(--shadow-1);
  }
  .preview-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    padding-bottom: 0.75rem;
    margin-bottom: 0.25rem;
    border-bottom: 1px solid var(--border);
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }
  .preview-head strong {
    color: var(--text);
    font-family: var(--serif);
    font-size: var(--fs-h2);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .preview-table {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }
  .preview-row {
    display: grid;
    /* Two-column preview — minmax(0,…) so long source/translation
       text can shrink instead of blowing past the canvas (same pattern as
       ReviewWorkspace). */
    grid-template-columns: minmax(0, 1fr) 12px minmax(0, 1fr);
    padding: 0.9rem 0;
    border-top: 1px solid var(--border);
    min-width: 0;
  }
  .preview-row:first-child {
    border-top: none;
  }
  .preview-cell {
    min-width: 0;
    padding: 0 0.7rem;
    font-size: 0.9rem;
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
    color: var(--text);
  }
  /* Middle spacer column stays empty; grid-template-columns gives it width. */
  .preview-row > .preview-cell:nth-child(1) {
    grid-column: 1;
  }
  .preview-row > .preview-cell:nth-child(2) {
    grid-column: 3;
  }
  .preview-cell.tgt {
    /* Bound-book gutter rule + a faint ink wash mark the translation column. */
    border-left: 1px solid var(--border);
    background: var(--accent-soft);
    border-radius: 0 var(--r-sm) var(--r-sm) 0;
  }
  .preview-hint {
    margin: 1rem 0 0;
    padding-top: 0.85rem;
    border-top: 1px solid var(--border);
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }

  .recovery-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-4);
    margin-bottom: var(--sp-5);
    padding: var(--sp-4) var(--sp-5);
    border: 1px solid var(--border);
    border-radius: var(--r-lg);
    background: var(--bg-alt);
    box-shadow: var(--shadow-1);
  }
  .recovery-banner strong {
    font-family: var(--serif);
    font-size: var(--fs-h2);
  }
  .recovery-banner p {
    margin: 0.25rem 0 0;
    font-size: var(--fs-sm);
    color: var(--text-muted);
  }
  .recovery-banner-actions {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    flex: 0 0 auto;
  }

  /* ---------- mobile / narrow ---------- */
  @media (max-width: 640px) {
    main { padding-top: var(--sp-5); }
    .drop-browse { margin: 0 0 var(--sp-2); }
    .drop-sub { display: flex; flex-direction: column; align-items: center; }
    .app-header {
      gap: var(--sp-2);
      flex-direction: column;
      align-items: stretch;
    }
    .recovery-banner {
      align-items: stretch;
      flex-direction: column;
    }
    .auth-block {
      align-items: flex-start;
    }
    .drop-zone {
      padding: 2rem 1.25rem;
    }
    /* Language picker becomes a vertical spread, arrow pointing down. */
    .pair-selects {
      flex-direction: column;
      align-items: stretch;
    }
    .pair-select {
      flex: 0 1 auto;
      width: 100%;
    }
    .pair-select select {
      width: 100%;
      max-width: 100%;
    }
    .pair-arrow {
      margin: 0 auto;
      transform: rotate(90deg);
    }
    /* Preview + live rows collapse to a single column so Korean and English
     * don't get squished; the translation cell trades its side gutter for a
     * top divider. */
    .preview-row {
      grid-template-columns: 1fr;
    }
    .preview-row > .preview-cell:nth-child(1),
    .preview-row > .preview-cell:nth-child(2) {
      grid-column: 1;
    }
    .preview-cell.tgt {
      border-left: none;
      border-radius: 0;
      border-top: 1px dashed var(--border);
      margin-top: 0.5rem;
      padding-top: 0.6rem;
    }
  }

  /* ---------- step sections (empty state) ----------
   * Each step is an eyebrow label (see .eyebrow above) followed by its
   * control. The numbered-circle labels were replaced by mono eyebrows to
   * match the landing page's typographic system. */
  .step { margin-bottom: var(--sp-6); }
  .step:last-child { margin-bottom: 0; }

  /* Inline "why is this disabled?" hint. Sits directly under the actions
   * row when the Translate button is greyed out, so the missing piece is
   * never a mystery. The action verb is a link-style button so the user
   * can jump straight to fixing it. */
  .action-hint {
    margin: 0.4rem 0 0.25rem;
    font-size: var(--fs-sm);
    color: var(--text-muted);
    line-height: 1.5;
  }

  /* Non-blocking engine notice (experimental route, emergency-model rows).
     An editorial margin note, not an alarm box — the document is complete. */
  .fallback-note {
    margin: 0.7rem 0 0.25rem;
    padding: 0.7rem 0.95rem;
    font-size: var(--fs-sm);
    line-height: 1.55;
    color: var(--text-muted);
    background: var(--bg-alt);
    border: 1px solid var(--border);
    border-radius: 0 var(--r-md) var(--r-md) 0;
  }

  /* ============================================================
   *  INTERACTIVE LOADING CENTER
   *  A focused, multi-layered progress UI for runs that may take
   *  minutes or seconds depending on document size and provider. Designed so a user
   *  can step away for any duration and come back to a clear
   *  picture of what's happening.
   * ============================================================ */
  /* Reading panel: shown while a dropped file is parsed, before the loaded
   * state. Hosts the proof-card skeleton + determinate page counter. */
  .reading-center {
    margin-top: var(--sp-5);
    background: var(--bg-alt);
    border: 1px solid var(--border);
    border-top: 2px solid var(--ink-accent);
    border-radius: var(--r-lg);
    box-shadow: var(--shadow-3);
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
</style>
