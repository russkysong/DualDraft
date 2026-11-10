# Engine Stability and Output Naming Design

## Goal

Keep DualDraft free, web-based, and fast while preventing catastrophic draft
corruption, making fallback use visible, and producing editable, language-aware
output filenames.

DualDraft remains a review tool. The engine does not need publication-grade
semantic accuracy, but it must not silently ship repetition loops, empty text,
wrong-script output, severe truncation, or document-wide use of the emergency
floor model.

## Model policy

The public Cloudflare Workers AI ladder is:

1. `@cf/meta/llama-3.1-8b-instruct-fp8-fast` — primary. It is online,
   non-reasoning, inexpensive, and optimized for latency.
2. `@cf/google/gemma-4-26b-a4b-it` — independent secondary. It provides a
   different model family and stronger multilingual recovery when the primary
   fails or produces critically invalid output.
3. `@cf/meta/m2m100-1.2b` — emergency floor only.

Every route uses the existing critical-quality guards. A batch may contain a
small number of guarded floor translations, but if more than 25% of non-empty
paragraphs use the floor (with one floor paragraph always tolerated), the API
fails with `engine_degraded` instead of silently producing a whole low-quality
document.

The owner-unlocked DeepL route remains unchanged in priority. Its results gain
basic non-empty and critical-quality validation before acceptance; invalid
DeepL output falls through to Workers AI.

## Response visibility

Successful responses retain the current `translations`, `engine`, and optional
DeepL `fallback` fields. Workers AI responses add:

```ts
quality: {
  primaryModel: string
  secondaryModel: string
  routes: { primary: number; secondary: number; floor: number }
  degraded: boolean
}
```

The response contains no document text beyond the existing translations and no
new persistent telemetry. The client records whether any batch used the floor
and shows a visible review warning. Secondary-model use alone does not block the
document, but live canaries require primary-model use so a deprecation cannot
remain hidden.

## Capacity and request limits

Client and server both accept at most 8 texts per request. This leaves headroom
under the Workers Free 50-subrequest ceiling for KV operations, an optional
DeepL attempt, and three AI attempts per text.

The KV limiter remains because it is the only repository-owned cross-request
abuse guard on `pages.dev`. KV failures return a distinct `service_capacity`
response rather than pretending the caller exceeded their personal rate limit.
The documented daily Workers AI and KV free limits are presented honestly; the
app never enables paid overage itself.

## Client error handling

Retry exhaustion preserves a typed reason:

- `offline` — pause and allow resume with completed rows retained.
- `rate_limited` — report service-busy/capacity status; do not claim the
  connection was lost.
- `engine_unavailable` — report engine outage and allow a normal retry.
- `service_capacity` — report that free daily capacity is unavailable.

Only a confirmed browser offline state or network failure becomes
`PausedOfflineError`.

## Output naming

After parsing a file, the UI exposes an editable **Output name** initialized to
the input filename without `.docx`, `.hwpx`, `.pdf`, or `.txt`.

Generated filenames are:

- Translation: `<name>.<source>-<target>.docx`
- Skeleton: `<name>.<source>-<target>.skeleton.docx`

Examples: `contract.en-kr.docx`, `briefing.kr-ru.docx`.

The UI displays language pairs as `EN → KO`, but filenames use lowercase ISO
639-1 language codes. Korean is `ko`; `kr` is not used because it is a country
code. Changing the selected pair changes the automatic suffix, not the editable
base name.

Filename sanitization removes path separators, filesystem-reserved characters,
control characters, trailing dots/spaces, duplicate known extensions, and an
existing language-pair suffix. An empty sanitized name falls back to
`translated-document`.

Hosted single-file flow and downloadable multi-file lanes use the same helper.
Each multi-file job owns its output base name and exposes it in the expanded
file detail.

## Ollama removal status

There is no Ollama runtime, request path, dependency, port, or model in the
current app. The sole `koreng.ollama.config` string is intentionally retained in
the legacy-key deletion list so opening the rebuilt app removes obsolete Ollama
configuration from old browsers. It is cleanup code, not an integration.

## Verification

Automated regression coverage must prove:

- the primary, secondary, and floor routes are counted correctly;
- a dead primary cannot be hidden by a successful secondary or floor route;
- widespread floor use returns `engine_degraded`;
- DeepL empty/critical output is rejected;
- client error categories are not collapsed into offline pause;
- filename generation and sanitization work for all supported formats/pairs;
- client and server request caps are both 8;
- documentation validation detects future cap drift.

The live smoke suite covers all 12 language directions with fixed, non-sensitive
canaries, checks critical guards, prints route counts and latency, and fails when
the primary model is unused. Deployment must run the full local suite and the
live production smoke after release.
