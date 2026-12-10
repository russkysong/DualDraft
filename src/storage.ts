/**
 * localStorage persistence under the `dualdraft.*` namespace, plus a one-shot
 * migration from the legacy `koreng.*` keys (the Korean↔English-only era
 * with BYOK providers). All helpers are crash-tolerant for private-mode /
 * quota failures — reads fall back to defaults, writes no-op.
 */
import { normalizeLang, type Lang } from './langs'
import { availableEngine } from './app-environment'

export type SourceChoice = 'auto' | Lang

const SOURCE_KEY = 'dualdraft.sourceLang'
const TARGET_KEY = 'dualdraft.targetLang'
const UNLOCK_KEY = 'dualdraft.unlock'
/** Hosted Cloudflare proxy vs Local Ollama engine (never silent cloud fallback). */
const MT_ENGINE_KEY = 'dualdraft.mtEngine'
/** Fast (raw MT) vs Quality (full fidelity rule pack). Default Quality. */
const MT_MODE_KEY = 'dualdraft.mtMode'
/** Keep personal and company names in their original script. Default on. */
const KEEP_NAMES_KEY = 'dualdraft.keepNames'

export function loadKeepNames(): boolean {
  try {
    return localStorage.getItem(KEEP_NAMES_KEY) !== 'off'
  } catch {
    return true
  }
}

export function saveKeepNames(v: boolean): void {
  try {
    localStorage.setItem(KEEP_NAMES_KEY, v ? 'on' : 'off')
  } catch {
    /* ignore */
  }
}

export type MtEngineChoice = 'hosted' | 'local'
export type MtModeChoice = 'fast' | 'quality'

export function loadMtEngineChoice(): MtEngineChoice {
  try {
    const v = localStorage.getItem(MT_ENGINE_KEY)
    return availableEngine(v === 'local' ? 'local' : 'hosted')
  } catch {
    return 'hosted'
  }
}

export function saveMtEngineChoice(v: MtEngineChoice): void {
  try {
    localStorage.setItem(MT_ENGINE_KEY, v)
  } catch {
    /* ignore */
  }
}

export function loadMtModeChoice(): MtModeChoice {
  try {
    const v = localStorage.getItem(MT_MODE_KEY)
    return v === 'fast' ? 'fast' : 'quality'
  } catch {
    return 'quality'
  }
}

export function saveMtModeChoice(v: MtModeChoice): void {
  try {
    localStorage.setItem(MT_MODE_KEY, v)
  } catch {
    /* ignore */
  }
}

export function loadSourceChoice(): SourceChoice {
  try {
    const v = localStorage.getItem(SOURCE_KEY)
    if (v === 'auto') return 'auto'
    return normalizeLang(v) ?? 'auto'
  } catch {
    return 'auto'
  }
}

export function saveSourceChoice(v: SourceChoice): void {
  try {
    localStorage.setItem(SOURCE_KEY, v)
  } catch {
    /* ignore */
  }
}

export function loadTargetChoice(): Lang {
  try {
    const v = localStorage.getItem(TARGET_KEY)
    return normalizeLang(v) ?? 'en'
  } catch {
    return 'en'
  }
}

export function saveTargetChoice(v: Lang): void {
  try {
    localStorage.setItem(TARGET_KEY, v)
  } catch {
    /* ignore */
  }
}

/** The owner's DeepL unlock token (gates the DeepL path server-side). Stored
 * per-device; the public never has it, so they translate via free Cloudflare AI. */
export function loadUnlock(): string {
  try {
    return localStorage.getItem(UNLOCK_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Capture `#unlock=…` into storage, then strip it from the address bar.
 * Fragments are not sent in HTTP requests; query-string unlocks are ignored. */
export function captureUnlockFromUrl(): void {
  try {
    const url = new URL(window.location.href)
    const token = new URLSearchParams(url.hash.replace(/^#/, '')).get('unlock')
    if (!token) return
    localStorage.setItem(UNLOCK_KEY, token)
    url.hash = ''
    window.history.replaceState(null, '', url.toString())
  } catch {
    /* ignore */
  }
}

const LEGACY_KEYS = [
  'koreng.anthropic.apiKey',
  'koreng.google.apiKey',
  'koreng.google.model',
  'koreng.ollama.config',
  'koreng.provider',
  'koreng.dirChoice',
  // Short-lived DeepL-era key slot (the engine is keyless now).
  'dualdraft.deeplKey',
]

/** Carry the old direction preference into the new pair settings, then
 * remove every legacy key (including stored BYOK API keys — the rebuilt app
 * never uses them, so they shouldn't linger in localStorage). Idempotent:
 * after the first run there's nothing left to migrate. */
export function migrateLegacyStorage(): void {
  try {
    const dir = localStorage.getItem('koreng.dirChoice')
    if (dir === 'kor-to-eng' && !localStorage.getItem(SOURCE_KEY)) {
      saveSourceChoice('kr')
      saveTargetChoice('en')
    } else if (dir === 'eng-to-kor' && !localStorage.getItem(SOURCE_KEY)) {
      saveSourceChoice('en')
      saveTargetChoice('kr')
    }
    for (const k of LEGACY_KEYS) localStorage.removeItem(k)
  } catch {
    /* ignore */
  }
}
