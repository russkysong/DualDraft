# Format verify checklist

Use in `03-verify` when the task touched layout or typography.

| Check | Pass condition |
|-------|----------------|
| Spec first | `shared/format-spec.md` updated before code (or N/A) |
| Grid | Column widths match spec (`source | spacer | translation` unless spec changed) |
| Fonts | Each language uses spec font + size in `langs.ts` |
| Rows | One `SourceBlock` → one outer table row in `bilingual.ts` |
| Markers | Strip/reattach unchanged unless task explicitly changed markers |
| Typecheck | `npm run check` exits 0 |

If spec and code disagree, **spec wins** — fix code or reconcile spec with note.
