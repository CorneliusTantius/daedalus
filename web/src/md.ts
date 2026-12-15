import { marked } from 'marked';
import DOMPurify from 'dompurify';

// Agent output is untrusted: always sanitize, and open links in a new tab.
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); }
});
export const md = (s: string) => DOMPurify.sanitize(marked.parse(s, { async: false }) as string);
