# Review workflow (post-DualDraft)

Use after the user has a `.source-target.docx` from DualDraft or pasted row pairs.

## 1. Orientation

Confirm:

- Language pair and direction (e.g. KO → EN)
- Domain (legal, technical, general)
- Goal: light polish vs full post-edit vs QA sign-off

## 2. Row-by-row pass

For each paired row (or batch of 10–20 rows if the user prefers):

| Check | Question |
|-------|----------|
| Alignment | Does this row still pair 1:1 with the source row? |
| Meaning | Any omission, addition, or wrong sense? |
| Terminology | Key terms consistent with earlier rows? |
| Register | Tone matches source (formal/informal)? |
| Markers | Outline labels unchanged and matching across columns? |
| Numbers / names | Dates, amounts, proper nouns correct? |

Report issues as:

- **Blocking** — wrong meaning, legal risk, broken pairing
- **Major** — terminology inconsistency, rude register shift
- **Minor** — style, optional fluency

## 3. Table pass

If the document has tables:

- Same number of rows and columns on both sides
- Each cell pair reviewed; merged cells noted if Word shows asymmetry

## 4. QA checklist (client-ready)

Before sign-off, confirm:

- [ ] Every visible source block has a translation row (or deliberate empty per user)
- [ ] No marker translated as a word (e.g. `가.` → `go.`)
- [ ] No column width or grid changes unless intentional
- [ ] Terminology sheet followed (if user provided one)
- [ ] Front matter / titles consistent

## 5. Prep workflow (before DualDraft)

When the user has **not** run DualDraft yet:

- One paragraph ≈ one translatable unit
- Headings on their own lines where possible
- Stable list markers (see markers-glossary)
- Flag OCR-heavy PDF paste or broken numbering
- Suggest running https://dualdraft.pages.dev/app/ when structure is ready

## Output format for your AI agent

Prefer a compact table:

| Row # | Issue | Severity | Suggested fix |
|-------|-------|----------|---------------|

Or quoted snippets: source → current translation → proposed translation.
