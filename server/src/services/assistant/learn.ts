/**
 * Our own small text classifier: compares a question with the example sentences (examples.ts) by the words, word pairs and
 * letter groups they share, rare ones counting more. Built once in a few milliseconds, then each question takes well under one.
 */
import { EXAMPLES } from './examples';
import { normalize, stem, type Kind } from './understand';

export interface Guess<K> { kind: K; score: number; runnerUp: number }
export interface Reading<K> { best: Guess<K>; scoreOf: (k: K) => number }

const FAMILIES: Array<[RegExp, string]> = [
  // different words for the same thing, so one example covers every dialect
  [/^(متي|امتي|امتا|ايمتي|ايمتا|وقتيش|وقتاش|when)$/, '#when'], [/^(وين|فين|where|وينه|فينه|وينها|فينها)$/, '#where'], [/^(ليش|ليه|لماذا|علاش|why|لشو)$/, '#why'],
  [/^(كم|كام|قديش|شكد|اديش|بكام|بكم|many|much)$/, '#many'], [/^(ايه|ايش|وش|شو|شنو|ايش|اش|ماذا|ما|what|whats)$/, '#what'], [/^(كيف|ازاي|شلون|كيفية|how)$/, '#how'],
  [/^(عايز|عاوز|ابي|ابغي|ابغا|بدي|اريد|نفسي|want|need|حابب|ودي)$/, '#want'], [/^(مين|من هو|منو|who)$/, '#who'], [/^(دلوقتي|الحين|هلا|هلق|الان|now|حاليا|currently)$/, '#now'],
  [/^(احسن|افضل|اقوي|اكثر|اكتر|اعلي|best|top|most|انجح)$/, '#best'], [/^(اسوا|اضعف|اقل|worst|least|اسوء)$/, '#worst'], [/^(في|فيه|هل|هو|هي|the|a|an|is|are|do|does|did|i|my|me|we|our|to|of|for|ان|انا|يعني|طب|طيب|بس|كده|كدا|يا|ده|دي|دا|هذا|هذي|هاد|on|it)$/, ''],
];
const word = (w: string) => { for (const [re, to] of FAMILIES) if (re.test(w)) return to; return stem(w); };

function features(text: string): Map<string, number> {
  const words = normalize(text).split(' ').map(word).filter(Boolean);
  const f = new Map<string, number>();
  const add = (k: string, n: number) => f.set(k, (f.get(k) ?? 0) + n);
  words.forEach((w, i) => {
    add(`w${w}`, 1.6);
    if (i) add(`b${words[i - 1]} ${w}`, 0.9);
    if (!w.startsWith('#')) { const p = `_${w}_`; for (let j = 0; j + 3 <= p.length; j++) add(`c${p.slice(j, j + 3)}`, 0.45); }
  });
  return f;
}

interface Model<K> { idf: Map<string, number>; index: Map<string, Array<[number, number]>>; kinds: K[]; none: number }

const weigh = (f: Map<string, number>, idf: Map<string, number>, none: number) => {
  let sum = 0;
  const v: Array<[string, number]> = [];
  for (const [k, n] of f) { const x = n * (idf.get(k) ?? none); v.push([k, x]); sum += x * x; }
  const len = Math.sqrt(sum) || 1;
  return v.map(([k, x]) => [k, x / len] as [string, number]);
};

function build<K extends string>(examples: Partial<Record<K, string>>): Model<K> {
  const docs: Array<{ kind: K; f: Map<string, number> }> = [];
  for (const [kind, lines] of Object.entries(examples) as Array<[K, string]>) for (const line of lines.split('|')) docs.push({ kind, f: features(line) });
  const df = new Map<string, number>();
  for (const d of docs) for (const k of d.f.keys()) df.set(k, (df.get(k) ?? 0) + 1);
  const idf = new Map([...df].map(([k, n]) => [k, Math.log(1 + docs.length / n)]));
  const none = Math.log(1 + docs.length) * 0.6; // a word never seen: it lowers the match, a little less than a rare known one
  const index: Model<K>['index'] = new Map();
  docs.forEach((d, i) => { for (const [k, x] of weigh(d.f, idf, none)) { const l = index.get(k); if (l) l.push([i, x]); else index.set(k, [[i, x]]); } });
  return { idf, index, kinds: docs.map((d) => d.kind), none };
}

/** Reads a text by a set of examples: the meaning whose examples look most like it; score 0 to 1. Trained on first use. */
export function trained<K extends string>(examples: Partial<Record<K, string>>): (text: string) => Reading<K> {
  let model: Model<K> | null = null;
  return (text) => {
    const m = (model ??= build(examples));
    const sims = new Float64Array(m.kinds.length);
    for (const [k, x] of weigh(features(text), m.idf, m.none)) for (const [i, y] of m.index.get(k) ?? []) sims[i] += x * y;
    const top = new Map<K, number[]>();
    sims.forEach((s, i) => { const l = top.get(m.kinds[i]) ?? []; l.push(s); top.set(m.kinds[i], l); });
    const scores = [...top].map(([kind, l]) => { l.sort((a, b) => b - a); return { kind, score: l[0] * 0.75 + (l[1] ?? 0) * 0.25 + (l[2] ?? 0) * 0.15 }; }).sort((a, b) => b.score - a.score);
    return { best: { ...scores[0], runnerUp: scores[1].score }, scoreOf: (k) => scores.find((s) => s.kind === k)?.score ?? 0 };
  };
}

let client: ((text: string) => Reading<Kind>) | null = null;
/** What a client's question looks like. */
export const guess = (text: string): Reading<Kind> => (client ??= trained(EXAMPLES))(text);
