/** Local translation is available only in a downloaded copy or on loopback. */
export function allowsLocalEngine(
  location = typeof window === 'undefined' ? undefined : window.location,
): boolean {
  return !!location && (location.protocol === 'file:' ||
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))
}

export function availableEngine(choice: 'hosted' | 'local'): 'hosted' | 'local' {
  return choice === 'local' && allowsLocalEngine() ? 'local' : 'hosted'
}
