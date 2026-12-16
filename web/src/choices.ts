// An agent offers tappable answers with a ```choices block, one per line. No DOM here, so the smoke test can import it.
const BLOCK = /^```choices[^\n]*\n([\s\S]*?)^```[ \t]*$/gm;

export function splitChoices(text: string) {
  const choices: string[] = [];
  const body = text.replace(BLOCK, (_, lines: string) => {
    choices.push(...lines.split('\n').map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim()).filter(Boolean));
    return '';
  });
  // a button must show all of what it will send, so very long lines are not buttons: the block stays as text
  return choices.some((c) => c.length > 200) || choices.length > 6 ? { body: text, choices: [] } : { body, choices };
}
