/** In-memory KV stand-in for unit tests of RATE_LIMIT-backed paths. */
export function memoryKv(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial))
  return {
    store,
    async get(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    async put(key: string, value: string, _opts?: { expirationTtl?: number }) {
      store.set(key, value)
    },
  }
}
