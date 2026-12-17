import { marked } from 'marked';
import DOMPurify from 'dompurify';

// Agent output is untrusted: always sanitize, and open links in a new tab.
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); }
});
// breaks: keep single newlines, for text people typed by hand
// Rendered replies are remembered: a chat re-renders on every streamed event and the text of older messages does not change.
const seen = new Map<string, string>();
export const md = (s: string, breaks = false) => {
  const k = (breaks ? '1' : '0') + s, hit = seen.get(k);
  if (hit !== undefined) return hit;
  const html = DOMPurify.sanitize(marked.parse(s, { async: false, breaks }) as string);
  if (seen.size > 300) seen.delete(seen.keys().next().value!);
  seen.set(k, html);
  return html;
};
