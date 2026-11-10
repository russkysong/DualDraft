/// <reference types="svelte" />
/// <reference types="vite/client" />

/** Build date (YYYY-MM-DD) injected by vite.config.ts `define`. */
declare const __BUILD_DATE__: string

/**
 * Vite's `?worker&inline` virtual-module import resolves at build time to a
 * constructor that produces a Worker backed by an inlined base64 blob URL.
 * Declare it here so `new PdfWorker()` typechecks without an @ts-expect-error.
 */
declare module '*?worker&inline' {
  const WorkerCtor: new () => Worker
  export default WorkerCtor
}
