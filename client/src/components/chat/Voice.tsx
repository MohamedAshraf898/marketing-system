// Voice messages for the client chat and the team chat: recording (MediaRecorder) and a compact player.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Mic, Pause, Play, SendHorizontal, Trash2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useToast } from '@/components/ui/Toast';
import { Spinner } from '@/components/ui/Feedback';
import { cx } from '@/components/ui/cx';

export const VOICE_MAX_MS = 5 * 60 * 1000;
const MIN_MS = 600;

// Chrome / Firefox / Edge: webm+opus; Safari: mp4 (AAC); older Firefox: ogg
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
const EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'video/webm': 'webm', 'video/mp4': 'm4a' };

const baseMime = (m: string) => m.split(';')[0].trim().toLowerCase();

function pickMime(): string | null {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') return null;
  for (const c of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported?.(c)) return c;
    } catch { /* keep looking */ }
  }
  return ''; // the browser's default
}

export const voiceSupported = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && pickMime() !== null;

/** m:ss */
export function clock(ms: number) {
  const s = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface VoiceRecording { file: File; durationMs: number }

/**
 * Tap to start, tap Send to stop + send (or Cancel). Auto-stops and sends at VOICE_MAX_MS.
 * The microphone is released as soon as recording ends (or the component unmounts).
 */
export function useVoiceRecorder(onRecorded: (r: VoiceRecording) => Promise<unknown> | void) {
  const { t } = useI18n();
  const toast = useToast();
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'sending'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const duration = useRef(0);
  const mode = useRef<'send' | 'cancel'>('cancel');
  const timer = useRef<number | null>(null);
  const cb = useRef(onRecorded);
  cb.current = onRecorded;

  const release = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((tr) => tr.stop());
    stream.current = null;
  }, []);

  const finish = useCallback((send: boolean) => {
    const r = rec.current;
    if (!r) return;
    mode.current = send ? 'send' : 'cancel';
    duration.current = Math.min(performance.now() - startedAt.current, VOICE_MAX_MS);
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    if (r.state !== 'inactive') r.stop();
    else release();
  }, [release]);

  const start = useCallback(async () => {
    if (state !== 'idle') return;
    const mime = pickMime();
    if (!navigator.mediaDevices?.getUserMedia || mime === null) {
      toast.error(t('chat.voice.unsupported'));
      return;
    }
    setState('starting');
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      const name = (err as { name?: string }).name;
      toast.error(t(name === 'NotAllowedError' || name === 'SecurityError' ? 'chat.voice.denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'chat.voice.noMic' : 'chat.voice.failed'));
      setState('idle');
      return;
    }
    let r: MediaRecorder;
    try {
      r = new MediaRecorder(s, mime ? { mimeType: mime } : undefined);
    } catch {
      s.getTracks().forEach((tr) => tr.stop());
      toast.error(t('chat.voice.unsupported'));
      setState('idle');
      return;
    }
    stream.current = s;
    rec.current = r;
    chunks.current = [];
    r.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.current.push(e.data); };
    r.onstop = async () => {
      release();
      rec.current = null;
      const type = baseMime(r.mimeType || mime || chunks.current[0]?.type || 'audio/webm').replace(/^video\//, 'audio/');
      const blob = new Blob(chunks.current, { type });
      chunks.current = [];
      if (mode.current !== 'send') { setState('idle'); setElapsed(0); return; }
      if (duration.current < MIN_MS || blob.size === 0) {
        toast.error(t('chat.voice.tooShort'));
        setState('idle');
        setElapsed(0);
        return;
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const file = new File([blob], `voice-${stamp}.${EXT[type] ?? 'webm'}`, { type });
      setState('sending');
      try {
        await cb.current({ file, durationMs: Math.round(duration.current) });
      } finally {
        setState('idle');
        setElapsed(0);
      }
    };
    r.onerror = () => { mode.current = 'cancel'; toast.error(t('chat.voice.failed')); finish(false); };
    r.start(1000);
    startedAt.current = performance.now();
    setElapsed(0);
    setState('recording');
    timer.current = window.setInterval(() => {
      const ms = performance.now() - startedAt.current;
      setElapsed(ms);
      if (ms >= VOICE_MAX_MS) finish(true); // the limit: stop and send
    }, 250);
  }, [state, t, toast, release, finish]);

  // leaving the chat while recording: discard and free the microphone
  useEffect(() => () => {
    mode.current = 'cancel';
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop();
    release();
  }, [release]);

  return { state, elapsed, start, cancel: () => finish(false), send: () => finish(true) };
}

export type VoiceRecorder = ReturnType<typeof useVoiceRecorder>;

/** The mic button that starts recording. */
export function MicButton({ recorder, disabled, className }: { recorder: VoiceRecorder; disabled?: boolean; className?: string }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={() => void recorder.start()}
      disabled={disabled || recorder.state !== 'idle'}
      aria-label={t('chat.voice.record')}
      title={t('chat.voice.record')}
      className={cx('inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm transition hover:bg-brand-700 active:scale-95 disabled:opacity-40', className)}
    >
      {recorder.state === 'starting' ? <Spinner className="size-4 text-white" /> : <Mic className="size-[18px]" />}
    </button>
  );
}

/** Shown instead of the composer while recording / sending: red dot, timer, Cancel, Send. */
export function VoiceRecorderBar({ recorder }: { recorder: VoiceRecorder }) {
  const { t } = useI18n();
  const sending = recorder.state === 'sending';
  return (
    <div className="flex items-center gap-2" role="group" aria-label={t('chat.voice.recording')}>
      <button
        type="button"
        onClick={recorder.cancel}
        disabled={sending}
        aria-label={t('chat.voice.cancel')}
        title={t('chat.voice.cancel')}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-zinc-500 transition hover:bg-rose-50 hover:text-rose-600 active:scale-95 disabled:opacity-40"
      >
        <Trash2 className="size-[18px]" />
      </button>
      <div className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3" aria-live="polite">
        {sending ? (
          <>
            <Spinner className="size-3.5" />
            <span className="truncate text-[13px] text-zinc-600">{t('chat.voice.sending')}</span>
          </>
        ) : (
          <>
            <span className="relative flex size-2.5 shrink-0">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-rose-400 opacity-75" />
              <span className="relative inline-flex size-2.5 rounded-full bg-rose-500" />
            </span>
            <span dir="ltr" className="shrink-0 text-[14px] font-semibold text-rose-700 tabular">{clock(recorder.elapsed)}</span>
            <span className="min-w-0 truncate text-[12.5px] text-zinc-500">{t('chat.voice.recording')} · {t('chat.voice.max', { n: VOICE_MAX_MS / 60000 })}</span>
          </>
        )}
      </div>
      <button
        type="button"
        onClick={recorder.send}
        disabled={sending}
        aria-label={t('chat.voice.send')}
        title={t('chat.voice.send')}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm transition hover:bg-brand-700 active:scale-95 disabled:opacity-40"
      >
        {sending ? <Spinner className="size-4 text-white" /> : <SendHorizontal className="size-[18px] rtl:-scale-x-100" />}
      </button>
    </div>
  );
}

// ───────────────────────── player ─────────────────────────

let playing: HTMLAudioElement | null = null; // only one voice message plays at a time
const SPEEDS = [1, 1.5, 2];
const BARS = 32;

/** Stable pseudo-waveform from a seed (no audio decoding needed). */
function bars(seed: string): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return Array.from({ length: BARS }, (_, i) => {
    h = Math.imul(h ^ (h >>> 13), 1274126177) + i;
    const r = ((h >>> 0) % 1000) / 1000;
    const envelope = 0.55 + 0.45 * Math.sin((i / (BARS - 1)) * Math.PI);
    return Math.max(0.18, Math.min(1, (0.25 + r * 0.75) * envelope));
  });
}

/**
 * Chrome's MediaRecorder webm files have no duration in their header (audio.duration === Infinity), which also breaks
 * seeking. Jumping far ahead makes the browser scan the file and report the real duration.
 */
function fixDuration(el: HTMLAudioElement): Promise<void> {
  if (Number.isFinite(el.duration) && el.duration > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      el.removeEventListener('durationchange', onChange);
      window.clearTimeout(to);
      resolve();
    };
    const onChange = () => {
      if (Number.isFinite(el.duration)) {
        el.currentTime = 0;
        done();
      }
    };
    const to = window.setTimeout(done, 4000);
    const go = () => {
      el.addEventListener('durationchange', onChange);
      el.currentTime = 1e101;
    };
    if (el.readyState >= 1) go();
    else el.addEventListener('loadedmetadata', go, { once: true });
  });
}

/** Compact voice bubble: play/pause, seekable waveform, elapsed/total, 1x/1.5x/2x. */
export function VoicePlayer({ src, durationMs, mine, seed }: { src: string; durationMs: number | null | undefined; mine?: boolean; seed: string }) {
  const { t } = useI18n();
  const audio = useRef<HTMLAudioElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [isPlaying, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0); // seconds
  const [mediaDuration, setMediaDuration] = useState<number | null>(null); // seconds, when the browser knows it
  const [speed, setSpeed] = useState(1);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const fixed = useRef(false);
  const shape = useMemo(() => bars(seed), [seed]);

  const total = mediaDuration ?? (durationMs ? durationMs / 1000 : 0);
  const progress = total > 0 ? Math.min(1, current / total) : 0;

  // smooth progress while playing
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const tick = () => {
      const el = audio.current;
      if (el) setCurrent(el.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying]);

  useEffect(() => () => {
    const el = audio.current;
    if (el && playing === el) playing = null;
  }, []);

  const prepare = async (el: HTMLAudioElement) => {
    if (fixed.current) return;
    fixed.current = true;
    setLoading(true);
    await fixDuration(el);
    setLoading(false);
    if (Number.isFinite(el.duration) && el.duration > 0) setMediaDuration(el.duration);
  };

  const toggle = async () => {
    const el = audio.current;
    if (!el || failed) return;
    if (!el.paused) { el.pause(); return; }
    await prepare(el);
    el.playbackRate = speed;
    try {
      await el.play();
    } catch (err) {
      if ((err as { name?: string }).name !== 'AbortError') setFailed(true);
    }
  };

  const seekTo = async (ratio: number) => {
    const el = audio.current;
    if (!el || failed) return;
    await prepare(el);
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : total;
    if (!dur) return;
    const at = Math.max(0, Math.min(dur, ratio * dur));
    el.currentTime = at;
    setCurrent(at);
  };

  const onPointer = (e: PointerEvent<HTMLDivElement>) => {
    const el = track.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const rtl = getComputedStyle(el).direction === 'rtl';
    const x = rtl ? rect.right - e.clientX : e.clientX - rect.left;
    void seekTo(rect.width ? x / rect.width : 0);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = track.current ? getComputedStyle(track.current).direction === 'rtl' : false;
    const step = total > 0 ? 5 / total : 0;
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = progress + (rtl ? -step : step);
    else if (e.key === 'ArrowLeft') next = progress + (rtl ? step : -step);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 1;
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); void toggle(); return; }
    if (next !== null) { e.preventDefault(); void seekTo(Math.max(0, Math.min(1, next))); }
  };

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    if (audio.current) audio.current.playbackRate = next;
  };

  const shown = isPlaying || current > 0 ? current * 1000 : total * 1000;

  return (
    <div className="flex w-[15.5rem] max-w-full items-center gap-2.5 py-0.5 sm:w-72">
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d) && d > 0) setMediaDuration(d); }}
        onDurationChange={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d) && d > 0) setMediaDuration(d); }}
        onPlay={(e) => {
          if (playing && playing !== e.currentTarget) playing.pause();
          playing = e.currentTarget;
          setPlaying(true);
        }}
        onPause={(e) => { setPlaying(false); setCurrent(e.currentTarget.currentTime); }}
        onEnded={(e) => { setPlaying(false); e.currentTarget.currentTime = 0; setCurrent(0); if (playing === e.currentTarget) playing = null; }}
        onError={() => { setFailed(true); setPlaying(false); }}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={failed}
        aria-label={isPlaying ? t('chat.voice.pause') : t('chat.voice.play')}
        title={failed ? t('chat.voice.loadFailed') : isPlaying ? t('chat.voice.pause') : t('chat.voice.play')}
        className={cx(
          'inline-flex size-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-50',
          mine ? 'bg-white text-brand-700 hover:bg-white/90' : 'bg-brand-600 text-white hover:bg-brand-700',
        )}
      >
        {loading ? <Spinner className={cx('size-4', !mine && 'text-white')} /> : isPlaying ? <Pause className="size-4" fill="currentColor" /> : <Play className="size-4 translate-x-px" fill="currentColor" />}
      </button>
      <div className="min-w-0 flex-1">
        <div
          ref={track}
          role="slider"
          tabIndex={0}
          aria-label={t('chat.voice.progress')}
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(current)}
          aria-valuetext={`${clock(current * 1000)} / ${clock(total * 1000)}`}
          onPointerDown={onPointer}
          onKeyDown={onKey}
          className="flex h-7 cursor-pointer touch-none items-center gap-[2px] rounded outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
        >
          {shape.map((h, i) => {
            const on = (i + 0.5) / BARS <= progress;
            return (
              <span
                key={i}
                style={{ height: `${Math.round(h * 100)}%` }}
                className={cx('w-[3px] min-w-[2px] flex-1 rounded-full transition-colors', mine ? (on ? 'bg-white' : 'bg-white/40') : on ? 'bg-brand-600' : 'bg-zinc-300')}
              />
            );
          })}
        </div>
        <div className={cx('mt-0.5 flex items-center justify-between text-[11px] tabular', mine ? 'text-white/80' : 'text-zinc-500')}>
          <span dir="ltr">{failed ? t('chat.voice.loadFailed') : clock(shown)}</span>
          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={t('chat.voice.speed')}
            title={t('chat.voice.speed')}
            className={cx('rounded-full px-1.5 py-px text-[10.5px] font-semibold leading-4', mine ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200')}
          >
            <span dir="ltr">{speed}x</span>
          </button>
        </div>
      </div>
    </div>
  );
}
