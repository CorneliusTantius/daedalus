// Turns ```mermaid blocks into pictures. The library is large, so it loads only when a diagram shows up.
let lib: Promise<(typeof import('mermaid'))['default']> | undefined;
let n = 0;

const load = () => (lib ??= import('mermaid').then(({ default: m }) => {
  // strict: agent output is untrusted, so no scripts, links or click handlers inside a diagram
  m.initialize({ startOnLoad: false, theme: 'base', themeVariables: { darkMode: true, background: '#0a0c0f', primaryColor: '#0f1215', primaryTextColor: '#eef2f6', primaryBorderColor: '#d4ff3f', lineColor: '#6f7a89', secondaryColor: '#161a1f', tertiaryColor: '#0a0c0f', fontFamily: 'system-ui, sans-serif' }, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false, flowchart: { htmlLabels: false } });
  return m;
}).catch((e) => { lib = undefined; throw e; }));

// Start downloading the library as soon as a diagram is announced, while the reply is still streaming.
export const warmDiagrams = () => load().catch(() => {});

// mermaid renders one diagram at a time; a failed download is tried once more.
let queue: Promise<unknown> = Promise.resolve();
const library = () => load().catch(() => new Promise((r) => setTimeout(r, 1500)).then(load));

export function drawDiagrams(el: HTMLElement) {
  const blocks = [...el.querySelectorAll('pre > code.language-mermaid')];
  if (!blocks.length) return Promise.resolve();
  return (queue = queue.then(async () => {
    const mermaid = await library();
    for (const code of blocks) {
      if (!code.isConnected) continue; // the text was replaced while this waited
      try {
        const { svg } = await mermaid.render(`mmd${++n}`, code.textContent ?? '');
        const box = Object.assign(document.createElement('div'), { className: 'diagram', innerHTML: svg });
        // on a narrow screen a wide diagram scrolls rather than shrinking until it cannot be read
        const pic = box.querySelector('svg');
        if (pic) pic.style.minWidth = `${0.75 * parseFloat(pic.style.maxWidth || '0')}px`;
        code.parentElement!.replaceWith(box);
      } catch { /* what does not parse stays readable as code */ }
    }
  }).catch(() => {}));
}
