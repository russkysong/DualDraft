# DualDraft — search & AI discovery

Live at https://dualdraft.pages.dev/

## Files (built into `dist/` via `npm run build:site`)

| File | Role |
|------|------|
| `landing/robots.txt` | Allow GPT/Perplexity crawlers; block training bots |
| `landing/sitemap.xml` | `/` and `/app/` |
| `landing/index.html` | Title, meta, canonical, OG, JSON-LD |

## Search Console (manual, one-time)

### A — Verify ownership (HTML file — recommended)

1. In Search Console, choose **HTML file** verification.
2. Download the HTML file Search Console gives you (e.g. **`google8e4f04f3acdf7382.html`** — filename is unique per property).
3. Save it in this repo as **`landing/<same-filename>.html`**.
4. Deploy: `npm run build:site && npm run deploy`
   (`build:site` copies `landing/google*.html` to the site root.)
5. Confirm in a browser: `https://dualdraft.pages.dev/<same-filename>.html` opens (not 404).
6. In Search Console, click **VERIFY**. Leave the file on the server permanently.

Alternative: **HTML tag** — add Google’s `<meta name="google-site-verification" …>` to `landing/index.html` `<head>`, deploy, verify (no extra file).

### B — After verified

1. **Sitemaps** → submit `https://dualdraft.pages.dev/sitemap.xml`
2. **URL inspection** → request indexing for `https://dualdraft.pages.dev/` and `https://dualdraft.pages.dev/app/`

## Keyword targets

See portfolio repo: `shared/seo/product-keyword-targets.md` (DualDraft section).

## Black-Bar

Not configured yet — use the same pattern when ready (`robots-product-ai-discovery.txt` in portfolio `shared/seo/`).
