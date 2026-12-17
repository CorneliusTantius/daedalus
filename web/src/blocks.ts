// Visual blocks an agent can put in a reply, as fenced code: ```stat, ```steps, ```alert [warn|err|ok]. No DOM, so the smoke test can import it.
export type Part = { kind: 'md'; text: string } | { kind: 'stat' | 'steps' | 'alert'; lines: string[]; tone: string };
const BLOCK = /^```(stat|steps|alert)[ \t]*(\w*)[^\n]*\n([\s\S]*?)^```[ \t]*$/gm;

export function splitBlocks(text: string): Part[] {
  const out: Part[] = [];
  let at = 0;
  for (const m of text.matchAll(BLOCK)) {
    if (m.index! > at) out.push({ kind: 'md', text: text.slice(at, m.index) });
    out.push({ kind: m[1] as 'stat', tone: m[2], lines: m[3].split('\n').map((l) => l.trim()).filter(Boolean) });
    at = m.index! + m[0].length;
  }
  if (at < text.length) out.push({ kind: 'md', text: text.slice(at) });
  return out.filter((p) => p.kind !== 'md' || p.text.trim());
}
