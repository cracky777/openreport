import { describe, it, expect } from 'vitest';
import { buildSrcDoc, NO_NETWORK_CSP } from './customVisualSandbox';

const BUNDLE = 'OpenReportRegisterVisual({ render() {} });';

describe('buildSrcDoc', () => {
  it('an uploaded visual gets no CSP: it may load a library from a CDN', () => {
    const doc = buildSrcDoc(BUNDLE);
    expect(doc).not.toContain('Content-Security-Policy');
    expect(doc).toContain(BUNDLE);
  });

  it('an AI-written visual gets the no-network policy before any script', () => {
    const doc = buildSrcDoc(BUNDLE, { restrictNetwork: true });
    const csp = doc.indexOf('Content-Security-Policy');
    expect(csp).toBeGreaterThan(-1);
    // A policy only binds what is parsed after it.
    expect(csp).toBeLessThan(doc.indexOf('<script'));
    expect(csp).toBeLessThan(doc.indexOf('<style'));
    expect(doc).toContain(NO_NETWORK_CSP);
  });

  it('the policy closes every outbound channel a CSP can, and allows no eval', () => {
    expect(NO_NETWORK_CSP).toContain("default-src 'none'");
    expect(NO_NETWORK_CSP).toContain("form-action 'none'");
    expect(NO_NETWORK_CSP).toContain("base-uri 'none'");
    expect(NO_NETWORK_CSP).not.toContain('unsafe-eval');
    expect(NO_NETWORK_CSP).not.toMatch(/https?:|\*/);
    // connect-src, frame-src, font-src, media-src… all fall back to default-src.
    expect(NO_NETWORK_CSP).not.toContain('connect-src');
  });

  it('a </script> inside the bundle cannot close the tag it sits in', () => {
    const doc = buildSrcDoc('var s = "</script><script>alert(1)</script>";', { restrictNetwork: true });
    expect(doc).not.toContain('</script><script>alert(1)');
    expect(doc).toContain('<\\/script><script>alert(1)<\\/script>');
  });
});

// The sandbox's own scripts, run in order in a stand-in window: what the host
// receives, and when. Both custom visuals of a report once showed "Visual did
// not call OpenReportRegisterVisual()" although both did: the sandbox said
// `loaded` before the parser reached the visual's code, and the host's init
// could be handled in between.
import vm from 'node:vm';

function runSandbox(bundle, root = {}) {
  const sent = [];
  const handlers = { message: [], error: [] };
  const win = {
    addEventListener: (type, fn) => (handlers[type] || (handlers[type] = [])).push(fn),
    parent: { postMessage: (msg) => sent.push({ ...msg }) },
    // Timers fire at once: what the sandbox says after a pause, said now.
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {},
  };
  win.window = win;
  win.document = { getElementById: () => root, elementFromPoint: () => null };
  const ctx = vm.createContext(win);
  const scripts = [...buildSrcDoc(bundle).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const run = (code) => {
    try { vm.runInContext(code, ctx); } catch (err) {
      // A browser reports an uncaught error to the window's error listeners.
      handlers.error.forEach((fn) => fn({ message: String(err.message || err) }));
    }
  };
  return {
    sent, ctx,
    load: () => scripts.forEach(run),
    host: (msg) => handlers.message.forEach((fn) => fn({ data: { source: 'or-cv-host', ...msg } })),
  };
}

describe('the sandbox and its host', () => {
  it('says loaded only once the visual has registered', () => {
    const sb = runSandbox('OpenReportRegisterVisual({ render() {} });');
    sb.load();
    expect(sb.sent.map((m) => m.type)).toEqual(['registered', 'loaded']);
    sb.host({ type: 'init', data: {} });
    expect(sb.sent.map((m) => m.type)).toContain('ready');
  });

  it('a render that drew nothing says so, and says it again once something shows', () => {
    const root = { childElementCount: 0, textContent: '' };
    const sb = runSandbox('OpenReportRegisterVisual({ render() {}, update(ctx) { root.textContent = String(ctx.data.n); } }); var root = document.getElementById("root");', root);
    sb.load();
    sb.host({ type: 'init', data: {} });
    expect(sb.sent.filter((m) => m.type === 'drawn')).toEqual([{ source: 'or-cv', type: 'drawn', empty: true }]);
    sb.host({ type: 'update', data: { n: 3 } });
    expect(sb.sent.at(-1)).toEqual({ source: 'or-cv', type: 'drawn', empty: false });
  });

  it('an init before the visual registers renders once it does', () => {
    const sb = runSandbox('globalThis.later = () => OpenReportRegisterVisual({ render(root, ctx) { globalThis.drew = ctx.data.n; } });');
    sb.load();
    sb.host({ type: 'init', data: { n: 1 } });
    expect(sb.sent.map((m) => m.type)).not.toContain('error');
    sb.host({ type: 'update', data: { n: 2 } });
    vm.runInContext('later()', sb.ctx);
    expect(sb.ctx.drew).toBe(2);
    expect(sb.sent.map((m) => m.type)).toContain('ready');
  });

  it('a visual whose code fails reports that failure, not a missing registration', () => {
    const sb = runSandbox('d3.select("#root"); OpenReportRegisterVisual({ render() {} });');
    sb.load();
    sb.host({ type: 'init', data: {} });
    const errors = sb.sent.filter((m) => m.type === 'error').map((m) => m.message);
    expect(errors.length).toBeGreaterThan(0);
    errors.forEach((e) => expect(e).toMatch(/d3/));
  });
});
