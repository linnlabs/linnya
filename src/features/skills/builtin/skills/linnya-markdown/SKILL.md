---
name: linnya-markdown
description: Preserve and create Linnya-compatible Markdown syntax. Use when Workspace Markdown contains or needs comments, or when preserving or adding document images, or when a document needs a chart (bar, line, area, pie, doughnut, scatter, radar, combo).
---

# Linnya Markdown

- `<!-- linnya-annotation:v1 ... -->` is the marker that stores one document comment. Preserve the entire marker and keep it immediately after its target block unless the task explicitly changes or deletes that comment.
- To add a comment or reply, use `linnya comments add <workspace:/path> --at <block ref> [--quote "text"] --text "..."` or `linnya comments reply <workspace:/path> <id> --text "..."`; this records the author, quote and notification correctly. Use `linnya comments list` to read them, and `linnya comments delete` to delete one you wrote; only the user resolves, reopens or undoes comments, in the app.
- File writes follow the same rules. You can edit or delete only comments written through file writes (`"author":"AI"` with source `agent`), and not delete one that carries someone else's reply. Omitting or rewording any other comment, or changing any comment's `state`, leaves it as it was and the receipt says so. If the user asks you to delete, reword or resolve one you cannot change, say that only the user can do so in the editor; never report it as done.
- When editing Markdown directly (for example offline or in an imported file), a plain `<!-- comment text -->` immediately after the target block still becomes a document comment. Do not handcraft the canonical JSON; Linnya will canonicalize it on save.
- A fenced block whose language is exactly `linnya-chart` is a chart: its body is one strict JSON object that Linnya renders and keeps editable. Preserve existing chart fences when you edit around them. Before writing or changing one, read [chart syntax, chart forms, palette selection and ordered colors](references/chart.md) with `skill(action="read_resource", skill_name="linnya-markdown", resource_path="references/chart.md")`. Only `linnya-chart` is a chart; `chart`, `echarts` and `json` fences stay ordinary code.

- Images are standalone Markdown blocks. Preserve existing `linnya-image://` references from the current document; their labels are optional captions, not filenames. For image captions, copies, or new conversation images, first read [image syntax and source boundaries](references/image.md) with `skill(action="read_resource", skill_name="linnya-markdown", resource_path="references/image.md")`.
- Preserve block formulas using `$$` delimiters, not a `latex` code fence. A literal paragraph starting with `[` may be returned as `&#91;`; keep that encoding so it cannot be mistaken for a formula.
