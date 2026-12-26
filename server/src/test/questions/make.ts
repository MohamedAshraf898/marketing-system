import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Asked { side: 'client' | 'staff'; meaning: string; text: string; pattern: number }

/**
 * Writes questions out of patterns*.txt: {a|b} is a choice, $Name a list of the top of the file, "# meaning" what the lines
 * under it ask for. Always the same questions, spread evenly over the patterns, `each` side as many as asked for.
 */
export function makeQuestions(each: number, name = 'patterns.txt'): Asked[] {
  const lists: Record<string, string[]> = {};
  const patterns: Array<{ side: Asked['side']; meaning: string; line: string }> = [];
  let side: Asked['side'] = 'client', meaning = '';
  for (const l of readFileSync(join(__dirname, name), 'utf8').split('\n')) {
    if (!l.trim()) continue;
    const list = /^= (\S+) (.*)$/.exec(l);
    if (list) lists[list[1]] = list[2].split('|');
    else if (l.startsWith('@ ')) side = l.slice(2).trim() as Asked['side'];
    else if (l.startsWith('# ')) meaning = l.slice(2).trim();
    else patterns.push({ side, meaning, line: l });
  }
  const names = new RegExp(`\\$(${Object.keys(lists).sort((a, b) => b.length - a.length).join('|')})`);
  // a fixed sequence of numbers, so every run asks the same
  let seed = 7;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const write = (line: string) => {
    let s = line;
    for (let i = 0; i < 40; i++) {
      const choice = /\{([^{}]*)\}/.exec(s) ?? (names.source.length > 4 ? names.exec(s) : null);
      if (!choice) break;
      const options = choice[0][0] === '{' ? choice[1].split('|') : lists[choice[1]];
      s = s.slice(0, choice.index) + options[random(options.length)] + s.slice(choice.index + choice[0].length);
    }
    return s.replace(/\s+/g, ' ').trim();
  };
  const out: Asked[] = [];
  for (const w of ['client', 'staff'] as const) {
    const mine = patterns.map((p, i) => ({ ...p, i })).filter((p) => p.side === w);
    const seen = new Set<string>();
    const dry = new Map<number, number>();
    for (let n = 0, turn = 0; n < each && dry.size && turn < 4000 || turn === 0; turn++) for (const p of mine) {
      if (n >= each) break;
      if ((dry.get(p.i) ?? 0) > 60) continue;
      const text = write(p.line);
      if (seen.has(text)) { dry.set(p.i, (dry.get(p.i) ?? 0) + 1); continue; }
      if (!dry.has(p.i)) dry.set(p.i, 0);
      seen.add(text); out.push({ side: w, meaning: p.meaning, text, pattern: p.i }); n++;
    }
  }
  return out;
}
