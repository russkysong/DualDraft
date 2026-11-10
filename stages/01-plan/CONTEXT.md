# 01-plan — Scope and plan

Define what to change before editing code. Output is a short plan another agent
(or you, later) can execute in `02-implement`.

## Inputs

| Source | File/Location | Section/Scope | Why |
|--------|--------------|---------------|-----|
| Task routing | `../../CONTEXT.md` | Task routing table | Pick relevant references |
| Architecture | `../../shared/architecture.md` | Full file | System context |
| File map | `../../shared/file-map.md` | Full file | Locate edit targets |
| Format (if layout) | `../../shared/format-spec.md` | Full file | Format law |
| UI (if visual) | `../../shared/ui-kits/` | README + relevant JSX | Design reference |
| Conventions | `../../shared/build-conventions.md` | Full file | Coding rules |
| Skills | `../../skills/` | Per `CONTEXT.md` Skill column | Domain procedures |
| User task | (conversation) | Full description | What to achieve |

## Process

1. Collect task slug (kebab-case, e.g. `pdf-table-fix`) and goal from the user.
2. Load only the references the task type needs (see CONTEXT.md routing).
3. List files to touch and risks (format drift, proxy, marker edge cases).
4. Write acceptance criteria (how verify stage will know it passed).
5. Save plan to `output/[slug]-plan.md`.

## Checkpoints

| After Step | Agent Presents | Human Decides |
|------------|---------------|---------------|
| 3 | File list + risks | Proceed or narrow scope |
| 4 | Acceptance criteria | Approve or adjust |

## Outputs

| Artifact | Location | Format |
|----------|----------|--------|
| Plan | `output/[slug]-plan.md` | Markdown: goal, files, steps, acceptance criteria |
