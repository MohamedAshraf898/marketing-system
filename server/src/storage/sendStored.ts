import type { Request, Response } from 'express';
import { INLINE_SAFE_MIME } from '../../../shared/src/uploads';
import { storage } from './index';
import type { ByteRange } from './StorageProvider';

/** Parses a single "bytes=a-b" / "bytes=a-" / "bytes=-n" range. null = serve the whole file; 'invalid' = 416. */
function parseRange(header: string | undefined, total: number): ByteRange | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null; // multiple / malformed ranges: ignore, send everything
  let start: number;
  let end: number;
  if (!m[1]) {
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(0, total - n);
    end = total - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
  }
  if (start >= total || start > end) return 'invalid';
  return { start, end };
}

/**
 * Streams a stored object with download headers. Supports single byte ranges (Safari only plays audio/video
 * that answers Range requests with 206 + Content-Range).
 */
export async function sendStored(req: Request, res: Response, f: { key: string; mime: string; fileName: string; inline: boolean }) {
  const inline = f.inline && INLINE_SAFE_MIME.includes(f.mime);
  const asciiName = f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Accept-Ranges', 'bytes');
  if (inline && f.mime.startsWith('image/')) res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");

  let range: ByteRange | null = null;
  if (req.headers.range) {
    const total = await storage.size(f.key);
    const r = parseRange(req.headers.range, total);
    if (r === 'invalid') {
      res.status(416).setHeader('Content-Range', `bytes */${total}`);
      return res.end();
    }
    if (r) {
      range = r;
      res.status(206).setHeader('Content-Range', `bytes ${r.start}-${r.end}/${total}`);
    }
  }
  const { stream, size } = await storage.get(f.key, range ?? undefined);
  res.setHeader('Content-Length', String(size));
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}
