# Enhancement Roadmap

**Date:** 2026-12-24
**Status:** Phase 1 shipped (980deeb). Phase 2 implemented, pending in-browser check. Phases 3–5 not started.

Findings from a review of the codebase after the DOCX-export merge, verified
by running the parser against probe inputs.

## Findings

- **Script execution from Markdown (high).** Raw HTML passes through the
  parser unsanitized (`<img src=x onerror=alert(1)>` survives verbatim), link
  targets are not scheme-checked (`[x](javascript:alert(1))` becomes a live
  `javascript:` link), and the image download button falls back to
  `window.open(src)` with the unchecked image `src`. Mermaid runs with
  `securityLevel: 'loose'` and KaTeX with `trust: true`.
- **Link regex breaks on parentheses.** `[x](https://en.wikipedia.org/wiki/Foo_(bar))`
  is cut at the first `)`.
- **Missing common syntax.** Footnotes (`[^1]`), GitHub alerts (`> [!NOTE]`),
  and YAML front matter (currently renders as `<hr>` + an `<h2>`).
- **Workflow gaps.** No live reload on file change, no print stylesheet, no
  find & replace in the editor.
- **Popup is thin.** Theme and font-size controls were removed in the
  refactor; it only shows a status dot.

## Phase 1 — Security hardening (~1 day) — do before store submission

1. Allowlist HTML sanitizer applied to `parseMarkdown()` output. Keeps safe
   tags (`details`, `summary`, `kbd`, `sub`, `sup`, `br`, `img`, …) and the
   parser's own markup; drops `on*` attributes, `<script>`, `<style>`,
   `<iframe>`, `<object>`, comments, etc.
2. URL scheme allowlist for `href` / `src` / `data-src`: `http(s)`, `mailto`,
   `file`, relative, `#`, and `data:image/*` for images only. Escape all
   URLs placed into attributes.
3. Mermaid `securityLevel: 'strict'`, KaTeX `trust: false`.
4. Image download button: never `window.open` a non-http(s)/file URL.
5. Link/image regex accepts one level of balanced parentheses in URLs.
6. Regression tests for every attack vector (`test/sanitize.test.js`).
7. Found during the work: the syntax highlighter matched keywords inside
   its own generated `<span class=…>` markup, so string literals in JS/TS
   code blocks rendered as `class="sh-str">"…"`. Fixed by tokenizing spans.
   Also added CommonMark `<https://…>` autolinks.

## Phase 2 — Markdown coverage (~2–3 days)

7. Footnotes with back-references.
8. GitHub alerts (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`,
   `[!CAUTION]`), styled and supported in DOCX export.
9. YAML front matter rendered as a collapsible metadata table.
10. Definition lists; heading anchor "copy link" on hover.

Phase 2 notes:
- DOCX export: alerts (colored title + left border), footnotes (superscript
  refs + numbered list), definition lists; front matter is not exported.
- Fixed while here: DOCX exported every table as one paragraph of text
  (tables are wrapped in `div.tbl-wrap`); `<sup>`/`<sub>` lost formatting in
  DOCX; headings containing inline code got ids like `use-ic0` instead of
  `use-npm-test`, breaking GitHub-style anchor links and split-view sync.

## Phase 3 — Daily-use workflow (~2–3 days)

11. Live reload: poll the file every 1–2 s in view mode, re-render keeping
    scroll position; pause while editing.
12. Print / PDF stylesheet: hide chrome and TOC, avoid breaking code blocks
    and diagrams across pages.
13. Editor find & replace; draft auto-save to `chrome.storage` with a
    restore prompt.
14. Interactive task checkboxes that update the source.

## Phase 4 — Polish & settings (~1–2 days)

15. Restore popup settings: theme, font size, content width, feature
    toggles (Mermaid, math, live reload).
16. Accessibility: focus trapping in lightboxes, `aria-live` toast, full
    keyboard reachability of toolbar.
17. Reading-time estimate beside the word count.

## Phase 5 — Bigger bets (optional)

18. Presentation mode (`---`-separated slides).
19. Code block line numbers; collapsible sections.
20. Incremental rendering for very large files.

## Housekeeping

- Update `FEATURES.md` (DOCX export, drag-to-pan, scroll sync are done).
- Trailing whitespace in `store-assets/_build/shot-*.html`; consider moving
  `_build/` tooling out of the packaged extension directory.
- Known follow-up: user HTML `id` attributes (and heading slugs) can collide
  with UI element ids such as `md-editor`; consider prefixing user ids.
