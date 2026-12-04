// Stand-in for the extension host: answer `ready` with an `open` message.
// Kept out of the HTML so the page also runs under a strict script-src.
const params = new URLSearchParams(location.search);
const fire = m => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: m })), 0);
window.__msgs = [];
window.acquireVsCodeApi = () => ({
  postMessage(m) {
    window.__msgs.push(m);
    if (m.type === 'ready') {
      fire({
        type: 'open',
        url: params.get('file') || 'assets/paper-sample.pdf',
        name: 'paper-sample.pdf',
        page: Number(params.get('page') || 1),
        search: params.get('search') || undefined,
        pos: params.get('pos') ? Number(params.get('pos')) : undefined,
        lang: params.get('lang') || 'en',
        assets: { worker: '../dist/pdf/pdf.worker.min.mjs', cmaps: '../dist/pdf/cmaps/', fonts: '../dist/pdf/standard_fonts/' },
      });
    }
  },
  getState() {
    return undefined;
  },
  setState() {},
});
