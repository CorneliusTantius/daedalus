import { marked } from 'marked';
import DOMPurify from 'dompurify';

// Agent output is untrusted: always sanitize, and open links in a new tab.
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); }
});
// breaks: keep single newlines, for text people typed by hand
export const md = (s: string, breaks = false) => DOMPurify.sanitize(marked.parse(s, { async: false, breaks }) as string);
