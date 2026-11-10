/**
 * Glossary and pattern text for the review workspace's QA checks. Module-level
 * state so the entries survive moving between documents in the same tab; it
 * is never written to storage or sent anywhere.
 */
export const qaSettings = $state({ glossary: '', patterns: '' })
