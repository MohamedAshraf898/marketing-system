/**
 * Saves an answer of OG Agent as an A4 PDF, made in the browser: nothing is sent anywhere. The page is drawn on a canvas,
 * because the browser joins and orders Arabic letters itself, and each page goes into the file as a picture.
 */
export interface PdfAnswer { language: 'ar' | 'en'; title: string; text: string[]; table?: { head: string[]; rows: string[][] }; note: string; date: string }

const W = 1240, H = 1754, SCALE = 1.6, EDGE = 84, BOTTOM = H - 110;

export async function answerPdf(a: PdfAnswer): Promise<Blob> {
  const css = getComputedStyle(document.documentElement);
  const brand = css.getPropertyValue('--color-brand-600').trim() || '#d71920';
  const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const font = (size: number, weight = 400) => `${weight} ${size}px ${family}`;
  const sample = `${a.title} ${a.text.join(' ')}`.slice(0, 200) || 'a';
  await Promise.all([400, 500, 700].map((w) => document.fonts.load(font(24, w), sample).catch(() => [])));
  const logo = await picture('/og-mark.png');

  const rtl = a.language === 'ar';
  const pages: HTMLCanvasElement[] = [];
  let g!: CanvasRenderingContext2D;
  let y = 0;
  /** From the reading edge: right in Arabic, left in English. */
  const at = (x: number) => (rtl ? W - x : x);
  const put = (s: string, x: number, top: number, f: string, color: string, end = false) => {
    g.font = f; g.fillStyle = color; g.textBaseline = 'middle';
    g.direction = ownDirection(s) ?? (rtl ? 'rtl' : 'ltr');
    g.textAlign = rtl !== end ? 'right' : 'left';
    g.fillText(s, at(x), top);
  };
  const page = () => {
    const canvas = document.createElement('canvas');
    canvas.width = W * SCALE; canvas.height = H * SCALE;
    g = canvas.getContext('2d')!;
    g.scale(SCALE, SCALE);
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    pages.push(canvas);
    y = EDGE;
  };
  const wrap = (s: string, width: number, f: string): string[] => {
    g.font = f;
    const lines: string[] = [];
    let line = '';
    for (let word of s.split(/\s+/).filter(Boolean)) {
      if (line && g.measureText(`${line} ${word}`).width > width) { lines.push(line); line = ''; }
      // a word longer than the line (a link, a file name) is cut
      while (!line && g.measureText(word).width > width && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && g.measureText(word.slice(0, n)).width > width) n--;
        lines.push(word.slice(0, n)); word = word.slice(n);
      }
      line = line ? `${line} ${word}` : word;
    }
    return line ? [...lines, line] : lines.length ? lines : [''];
  };
  const paragraph = (s: string, f: string, size: number, color: string) => {
    for (const line of wrap(s, W - EDGE * 2, f)) {
      if (y + size * 1.7 > BOTTOM) page();
      put(line, EDGE, y + size * 0.85, f, color); y += size * 1.7;
    }
  };

  page();
  const box = 68;
  g.fillStyle = '#000'; g.beginPath(); g.roundRect(rtl ? W - EDGE - box : EDGE, y, box, box, 16); g.fill();
  if (logo) g.drawImage(logo, (rtl ? W - EDGE - box : EDGE) + 6, y + 6, box - 12, box - 12);
  put('OG Agent', EDGE + box + 20, y + box / 2, font(30, 700), '#18181b');
  put(a.date, W - EDGE, y + box / 2, font(22), '#71717a', true);
  y += box + 28;
  g.fillStyle = brand; g.fillRect(EDGE, y, W - EDGE * 2, 4);
  y += 44;
  paragraph(a.title, font(36, 700), 36, '#18181b');
  y += 14;
  a.text.forEach((s, i) => { paragraph(s, font(25, i ? 400 : 500), 25, i ? '#3f3f46' : '#18181b'); y += 6; });

  if (a.table?.rows.length) {
    y += 22;
    const { head, rows } = a.table;
    const pad = 16, size = 21, lineH = 33, full = W - EDGE * 2;
    const f = font(size), fb = font(size, 500), fh = font(19, 500);
    // each column as wide as it needs, no narrower than its longest word, and the long ones share what is left
    const need = head.map((h, j) => { g.font = fb; return Math.max(g.measureText(h).width, ...rows.map((r) => g.measureText(r[j] ?? '').width)) + pad * 2 + 4; });
    const least = need.map((n) => Math.min(n, Math.max(120, full / head.length)));
    const spare = Math.max(0, full - least.reduce((s, n) => s + n, 0));
    const wish = need.map((n, j) => n - least[j]);
    const wished = wish.reduce((s, n) => s + n, 0);
    let widths = least.map((n, j) => n + (wished > spare ? (wish[j] / wished) * spare : wish[j] + (spare - wished) / head.length));
    const total = widths.reduce((s, n) => s + n, 0);
    widths = widths.map((n) => (n * full) / total);
    const starts = widths.map((_, j) => EDGE + widths.slice(0, j).reduce((s, n) => s + n, 0));
    const row = (cells: string[], header: boolean, shade: boolean) => {
      const lines = cells.map((c, j) => wrap(c ?? '', widths[j] - pad * 2, header ? fh : j ? f : fb));
      const h = Math.max(...lines.map((l) => l.length)) * lineH + 20;
      if (!header && y + h > BOTTOM) { page(); row(head, true, false); }
      if (header || shade) { g.fillStyle = header ? '#f4f4f5' : '#fafafa'; g.fillRect(EDGE, y, full, h); }
      lines.forEach((l, j) => l.forEach((s, k) => put(s, starts[j] + pad, y + 10 + lineH * (k + 0.5), header ? fh : j ? f : fb, header ? '#71717a' : j ? '#3f3f46' : '#18181b')));
      y += h;
      g.fillStyle = '#e4e4e7'; g.fillRect(EDGE, y - 1, full, 1);
    };
    if (y + 140 > BOTTOM) page();
    row(head, true, false);
    rows.forEach((r, i) => row(r, false, i % 2 === 1));
  }

  pages.forEach((canvas, i) => {
    g = canvas.getContext('2d')!;
    put(a.note, EDGE, H - 60, font(18), '#a1a1aa');
    put(`${i + 1} / ${pages.length}`, W - EDGE, H - 60, font(18), '#a1a1aa', true);
  });
  return new Blob([file(pages.map((c) => ({ width: c.width, height: c.height, jpeg: bytes(c.toDataURL('image/jpeg', 0.9)) }))) as BlobPart], { type: 'application/pdf' });
}

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const pdfName = (title: string, day: string) => `OG Agent - ${title.replace(/[\\/:*?"<>|؟\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50).trim()} - ${day}.pdf`;

/** The direction of a text by its first letter, as the browser does for <bdi>. */
const ownDirection = (s: string): 'rtl' | 'ltr' | null => { const m = /[\u0600-\u06FF]|[a-z]/i.exec(s); return m ? (/[a-z]/i.test(m[0]) ? 'ltr' : 'rtl') : /\d/.test(s) ? 'ltr' : null; };

const picture = (src: string) => new Promise<HTMLImageElement | null>((done) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => done(null); i.src = src; });
const bytes = (dataUrl: string) => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));

/** A PDF of one full-page picture per page. */
export function file(pages: Array<{ width: number; height: number; jpeg: Uint8Array }>): Uint8Array {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const add = (p: string | Uint8Array) => { const b = typeof p === 'string' ? new TextEncoder().encode(p) : p; parts.push(b); size += b.length; };
  const object = (n: number, body: () => void) => { offsets[n] = size; add(`${n} 0 obj\n`); body(); add('\nendobj\n'); };
  add('%PDF-1.4\n');
  object(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2, () => add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`));
  pages.forEach((p, i) => {
    const n = 3 + i * 3;
    const draw = 'q 595.28 0 0 841.89 0 0 cm /P Do Q';
    object(n, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`));
    object(n + 1, () => add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    object(n + 2, () => { add(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`); add(p.jpeg); add('\nendstream'); });
  });
  const start = size;
  add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
