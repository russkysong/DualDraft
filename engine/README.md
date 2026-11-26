# DualDraft Local MT engine

Local (Ollama) translation for developing DualDraft rules offline — same
pattern as Legaldoomscrolling Local Write. **Never silent cloud fallback.**

Named model: **`dualdraft-mt`** (like LDS `irac-coach`).

## Prerequisites

1. [Ollama](https://ollama.com) installed and running
2. Base model pulled: `ollama pull qwen3.5:9b`
3. Named model created: `npm run engine:setup` (Node; works in cmd, PowerShell, and bash). `bash engine/setup.sh` still runs that same script.
4. Repo deps: `npm install` (uses `tsx`)

## Start

```bash
npm run engine:setup   # once: builds dualdraft-mt from engine/Modelfile
npm run engine:local   # → http://127.0.0.1:23173/api/translate
```

Optional env:

| Variable | Default | Meaning |
|----------|---------|---------|
| `DUALDRAFT_ENGINE_PORT` | `23173` | Listen port |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama API |
| `DUALDRAFT_OLLAMA_MODEL` | `dualdraft-mt` | Named model |
| `DUALDRAFT_BASE_MODEL` | `qwen3.5:9b` | Base for `engine:setup` only |

## App usage

In DualDraft UI, choose **Local (Ollama)**. The client posts to
`http://127.0.0.1:23173` only — not `dualdraft.pages.dev`. If that port is
taken, the process prints the port it bound; open the app with `#engine=`
set to that port.

## Rule pack

Prompts and fidelity repairs live in `functions/lib/mt-rules.ts` (shared with
the hosted Workers AI proxy). Develop exceptions against Local, then the same
module applies online. The Modelfile SYSTEM line is a short bias; the live
system prompt still comes from `buildSystemPrompt` per request.

## Health

```bash
curl -s http://127.0.0.1:23173/health
```

## Experimental private EN→KR (opt-in)

**Not a release.** Opt-in private preview of the pinned `data-v3-clean-plain@800`
CTranslate2 model for Local `en`→`kr` only.
Agenda A quality gates remain FAIL / UNMEASURED. Public deployment stays blocked.
Marketing try-online uses Workers AI on Pages; this NMT path stays Mac-local
until quality gates pass and an explicit hosting override is recorded.

Prerequisites:

1. Pinned weights at  
   `~/.cache/dualdraft/nmt/opus-mt-tc-big-en-ko-ft-tokv3-data-v3-clean-plain-int8`  
   (`model.bin` sha256 must be `ac0e825f…7956a8b`) with separate  
   `config.json` / `source.spm` / `target.spm` / `source_vocabulary.json` / `target_vocabulary.json`
2. Python 3 with `ctranslate2` and `sentencepiece`  
   (`python3 -m pip install -r engine/nmt/requirements.txt` into an isolated env  
   if needed; set `DUALDRAFT_NMT_PYTHON` to that interpreter)
3. Repo deps: `npm install`

Launch (loopback only):

`npm run engine:local:experimental` sets the variable with Unix shell syntax, so that script is bash-only (Git Bash or WSL on Windows). The release path is `npm run engine:local`.

```bash
export DUALDRAFT_EXPERIMENTAL_EN_KO_NMT=1
npm run engine:local:experimental
# → http://127.0.0.1:23173  (en→kr uses NMT; other pairs still need Ollama)
```

Or:

```bash
DUALDRAFT_EXPERIMENTAL_EN_KO_NMT=1 npm run engine:local
```

Open the private build HTML (see delivery report), choose **Local**, pair
**English → Korean**. The UI shows an experimental-draft notice when this route
serves. Hosted / Online behavior is unchanged. EN→KR on this route does not call
Ollama or cloud services.

The repaired runtime rejects detected repetition, missing numeric literals,
changed ellipses and damaged placeholders. It translates placeholder clauses
intact; if the model cannot represent a protected token, it stops rather than
splicing separately translated fragments. Unsplittable clauses above the configured
token budget and incomplete decoder output also stop explicitly.

Fidelity failures return `422 local_fidelity_failed`. Use a current app build so
the job pauses and retains completed progress rather than copying source text
into the translation. Earlier private ZIPs/HTML are not automatically updated.
These checks cannot prove preserved meaning; the pinned model still has known
omissions and polarity errors, and requires bilingual review.

Attribution: Helsinki-NLP `opus-mt-tc-big-en-ko` (CC-BY-4.0) fine-tuned offline;
teacher labels Apache-2.0. Never commit cached weights or document bodies.

## Note on Qwen3.5

The server sends `think: false` on every `/api/chat` call. Without it, Qwen3.5
spends the request budget on hidden chain-of-thought and appears hung.
