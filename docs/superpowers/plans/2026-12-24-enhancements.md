# Enhancement Roadmap

**Date:** 2026-12-24
**Status:** Phases 1–3 shipped (980deeb, 4030190, 4f8d906). Phase 4 implemented and verified in Chromium (incl. axe-core audit). Phase 5 not started.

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

Phase 3 notes:
- Live reload reads the file through the background service worker:
  verified in Chromium that content-script `fetch`/XHR of `file://` fail,
  while the service worker succeeds when file access is enabled. The worker
  only reads the requesting tab's own Markdown file. Polls every 1.5 s while
  the tab is visible; unsaved edits are never overwritten. Off switch:
  `chrome.storage.local.liveReload = false` (popup toggle comes in Phase 4).
- Unsaved-changes dot on the filename; drafts auto-saved per file path
  (max 20) and offered back on reopen; Ctrl+S works in every mode.
- Find & replace (Ctrl+F / Ctrl+H while editing): match case, whole word,
  regex with `$1`/`$<name>` replacements; edits go through the native undo
  stack. Known gap: the current match isn't highlighted while focus is in
  the find box (Chrome doesn't paint an unfocused textarea's selection) —
  would need a highlight overlay behind the textarea.
- Print: light-theme print stylesheet; Ctrl+P re-renders diagrams in light
  and loads lazy images first. Printing from the browser menu can't wait
  for that, so dark-theme diagrams print dark in that path.
- Fixed while here: Mermaid never loaded on plain-ASCII files — the injected
  `<script>` inherited the text page's windows-1252 encoding and
  `mermaid.min.js` failed to parse. Injected scripts now declare UTF-8.
  The first disk read also re-renders from the real UTF-8 bytes, fixing
  mis-decoded non-ASCII text.
- E2E harness (Playwright + bundled Chromium + the unpacked extension) is
  not committed; it lives outside the repo.

## Phase 4 — Polish & settings (~1–2 days)

15. Restore popup settings: theme, font size, content width, feature
    toggles (Mermaid, math, live reload).
16. Accessibility: focus trapping in lightboxes, `aria-live` toast, full
    keyboard reachability of toolbar.
17. Reading-time estimate beside the word count.

Phase 4 notes:
- `settings.js` is shared by the popup and the page: theme, text size
  (13–22 px), page width (narrow/normal/wide/full), Mermaid / math / live
  reload switches. Loaded before first render (no theme flash); changes
  apply live to open tabs. Mermaid off shows diagram source as a code
  block; math off shows the raw `$…$`. The popup follows the theme setting
  and only shows the file-access hint when access is actually off.
- Accessibility (axe-core: 0 violations on viewer light/dark and popup
  light/dark): document `lang` (front matter `lang:` or browser language),
  `role="search"` landmark, live-region toast, `aria-pressed` mode buttons,
  lightboxes are modal dialogs with focus trap + focus restore, diagrams
  and images open from the keyboard (Enter/Space), `+`/`-`/`0` zoom keys,
  visible focus rings, reduced-motion support. Contrast fixes: dark muted
  text (#8b949e), dark active mode button (#1f6feb), toolbar badges.
- Reading time next to the filename and in the editor word count.
- Fixed while here: split-mode and narrow-window padding rules never
  applied (`#md-content .md-body` selector, but `#md-content` *is*
  `.md-body`).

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
