import { Fragment } from 'react';

// http(s)://…, www.…, or a bare domain with a path-ish TLD (example.com/x). Trailing punctuation stays text.
const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|ae|me|app|dev|ai|eg|sa|info|biz|store|shop|online|site|link|ly|gl|tv)(?:\/[^\s<>"']*)?)/gi;
const TRAIL_RE = /[.,;:!?)\]}'"،؛]+$/;

export const hrefFor = (raw: string) => (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);

/** Splits text into plain strings and links; links keep the exact characters the user typed. */
export function splitLinks(text: string): Array<{ text: string; href?: string }> {
  const out: Array<{ text: string; href?: string }> = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    // an email address is not a link
    if (start > 0 && text[start - 1] === '@') continue;
    let raw = m[0];
    const trail = TRAIL_RE.exec(raw)?.[0] ?? '';
    raw = raw.slice(0, raw.length - trail.length);
    if (!raw) continue;
    if (start > last) out.push({ text: text.slice(last, start) });
    out.push({ text: raw, href: hrefFor(raw) });
    last = start + raw.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export function extractLinks(text: string | null | undefined): string[] {
  if (!text) return [];
  return [...new Set(splitLinks(text).filter((p) => p.href).map((p) => p.href!))];
}

export const linkClass = 'break-all font-medium text-brand-700 underline decoration-brand-300 underline-offset-2 hover:decoration-brand-700';

/** Renders free text with every typed link clickable (opens in a new tab). */
export function Linkify({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <>
      {splitLinks(text).map((p, i) =>
        p.href ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className={linkClass} onClick={(e) => e.stopPropagation()}>{p.text}</a>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  );
}

/** Clickable chips for the links inside an editable text (e.g. under a textarea). */
export function LinkChips({ text }: { text: string | null | undefined }) {
  const links = extractLinks(text);
  if (!links.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {links.map((href) => (
        <a key={href} href={href} target="_blank" rel="noopener noreferrer" className="max-w-full truncate rounded-lg bg-brand-50 px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100">{href.replace(/^https?:\/\//, '')}</a>
      ))}
    </div>
  );
}
