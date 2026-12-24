// Runs in the page's main world. Receives render requests from the isolated-world
// content script via CustomEvents on the shared document, calls mermaid.render(),
// and dispatches the resulting SVG back.
document.addEventListener('_mv_reset_theme', function () {
  window._mvTheme = null;
});

document.addEventListener('_mv_req', async function (e) {
  const { id, code, theme } = e.detail;
  try {
    if (window._mvTheme !== theme) {
      window.mermaid.initialize({
        startOnLoad: false,
        theme: theme,
        securityLevel: 'strict',
        fontFamily: 'inherit',
        suppressErrorRendering: false,
      });
      window._mvTheme = theme;
    }
    const { svg } = await window.mermaid.render(id, code);
    document.dispatchEvent(new CustomEvent('_mv_res', { detail: { id, svg } }));
  } catch (err) {
    document.dispatchEvent(new CustomEvent('_mv_res', { detail: { id, error: err.message } }));
  }
});

document.addEventListener('_mv_math_req', function (e) {
  const { id, tex, displayMode } = e.detail;
  try {
    const html = window.katex.renderToString(tex, {
      displayMode: displayMode,
      throwOnError: false,
      trust: false,
      strict: false,
    });
    document.dispatchEvent(new CustomEvent('_mv_math_res', { detail: { id, html } }));
  } catch (err) {
    document.dispatchEvent(new CustomEvent('_mv_math_res', { detail: { id, error: err.message } }));
  }
});
