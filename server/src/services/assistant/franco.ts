/**
 * Franco (Arabic typed in Latin letters and digits: "3ayz a3raf el mabe3at kam"). Turned into Arabic words before anything
 * else reads the question. Common words come from COMMON; every other word is matched by its consonants with the Arabic words
 * the assistant already knows, so each new Arabic word it is taught works in Franco too. No outside service.
 */
import { EXAMPLES } from './examples';
import { STAFF_EXAMPLES } from './staffExamples';
import { normalize, WORDS_KNOWN } from './understand';

const COMMON: Record<string, string> = {};
for (const [ar, list] of Object.entries({
  'ايه': 'eh eih eeh eyh ih', 'كام': 'kam kaam cam', 'بكام': 'bkam bekam bikam', 'كم': 'kem', 'قد ايه': 'adeh 2adeh addeh 2deh', 'فين': 'fen feen fein fyn', 'وين': 'wen ween wein', 'مين': 'meen mein myn', 'امتي': 'emta amta imta emtaa emte 2emta', 'متي': 'mata',
  'ليه': 'leh leeh lih lyh', 'ليش': 'lesh leesh laish', 'ازاي': 'ezay ezzay izay ezai ezzai ezaay 2ezay azay', 'كيف': 'keef kef kif kayf', 'شو': 'shu shou', 'وش': 'wsh wesh', 'ايش': 'esh eish aish eysh', 'هل': 'hal',
  'انا': 'ana 2ana', 'انت': 'enta inta ent int', 'انتي': 'enty enti inti', 'احنا': 'e7na 2e7na ehna a7na i7na', 'هو': 'howa huwa hwa howwa', 'هي': 'heya hiya hya heyya', 'هم': 'homa humma homma',
  'اللي': 'elly elli eli ely illi ili illy ally yalli yelli', 'ال': 'el il al l', 'في': 'fe fi fih feh fel', 'من': 'men mn min', 'علي': '3ala 3la 3al ala 3alla', 'عن': '3an 3n', 'مع': 'ma3 m3a ma3a', 'و': 'w we wa', 'ولا': 'wala walla wla', 'او': 'aw',
  'ده': 'da dah daa', 'دي': 'di dy dee deh', 'دول': 'dol dool', 'كده': 'keda kda kida kdh kedah', 'يعني': 'ya3ni ya3ny yaani y3ni yani', 'بس': 'bas bs bass', 'لسه': 'lesa lessa lsa lsaa lissa lesah', 'خلاص': 'khalas 5alas khlas 5las', 'مش': 'mesh msh mish mosh', 'مفيش': 'mafish mafeesh mfesh mafesh',
  'عايز': '3ayz 3ayez 3ayiz ayz ayez 3awz 3awez 3ayza 3ayzah', 'محتاج': 'me7tag m7tag mehtag', 'ابي': 'abi aby', 'ابغي': 'abgha abghi ab8a', 'بدي': 'bedi beddi biddi', 'قولي': '2oly 2oli olly oly 2olly 2olili', 'وريني': 'wareny wareeni warini wrini warreeni', 'هات': 'hat haat', 'اعرف': 'a3raf 2a3raf aaraf a3rf', 'ممكن': 'momken mumkin momkn',
  'عندي': '3andy 3andi 3ndi 3ndy andy andi', 'عندنا': '3andena 3andna 3ndna 3andina andena', 'عنده': '3ando 3andoh 3ndo 3andu ando', 'عندها': '3andaha 3andha 3ndha', 'عندهم': '3andohom 3andhom 3ndhom', 'عليا': '3alaya 3laya 3alya', 'عليه': '3aleh 3alih 3leh 3aleeh', 'علينا': '3alena 3alina 3lena', 'عليهم': '3alehom 3lehom 3alihom', 'ورايا': 'waraya wraya', 'وراه': 'warah wrah',
  'بتاع': 'bta3 beta3 bita3', 'بتاعتي': 'bta3ty beta3ty bta3ti beta3ti', 'بتاعي': 'beta3y bta3y bta3i', 'بتاعنا': 'beta3na bta3na',
  'كان': 'kan kaan', 'كانت': 'kanet kant', 'كل': 'kol kul koll', 'لكل': 'lkol lekol likol lkoll', 'واحد': 'wa7ed wa7d wahed', 'حاجه': '7aga haga 7agah', 'فيه': 'feeh', 'اكتر': 'aktar akter 2aktar aktr', 'اكثر': 'akthar aksar', 'احسن': 'a7san ahsan 2a7san', 'افضل': 'afdal af9al 2afdal', 'اعلي': 'a3la 2a3la', 'اقل': 'a2al aqal 2a2al', 'اسوا': 'aswa2 aswa 2aswa2', 'اوحش': 'aw7ash awhash', 'انهي': 'anhy anhi enhy', 'اي': 'ay ayy',
  'النهارده': 'elnaharda enaharda ennaharda naharda elnharda nharda ennharda innaharda enharda ilnaharda elnaharda', 'امبارح': 'embare7 mbare7 imbare7 embareh ambare7 emberh embar7 2embare7', 'امس': 'ams ems', 'اليوم': 'elyom elyoum alyoum alyom', 'بكره': 'bokra bokrah bukra bkra', 'بعد': 'ba3d b3d baad', 'قبل': 'abl 2abl qabl', 'دلوقتي': 'delwa2ty dlw2ty delwa2ti delwaty delw2ty dlwa2ty dilwa2ti delwa2te', 'الحين': 'al7een al7in el7een',
  'الشهر': 'elshahr elshahar eshahr eshshahr elshhr alshahr ashahr', 'شهر': 'shahr shahar shhr', 'الاسبوع': 'elosbo3 elesbo3 el2osbo3 elasboo3 alosbo3', 'اسبوع': 'osbo3 esbo3 2osbo3 osboo3 asboo3 usbu3 isboo3', 'السنه': 'elsana essana elsanah', 'سنه': 'sana sanah', 'يوم': 'yom youm yoom', 'ايام': 'ayam ayaam', 'اخر': 'a5er akher 2a5er akhr a5r a5eer', 'اول': 'awel awl awwel 2awel', 'فات': 'fat faat', 'فاتت': 'fatet', 'الماضي': 'elmady elmadi almadi', 'الجاي': 'elgay elgai elgaay eggay elgy', 'جاي': 'gay gai',
  'صرفنا': 'sarafna srfna 9arafna', 'صرفت': 'saraft sraft srft', 'صرف': 'sarf srf', 'المبيعات': 'elmabe3at', 'مبيعات': 'mabe3at mabee3at mabi3at mabeat mabi3aat', 'بعنا': 'be3na bi3na', 'بعت': 'be3t ba3t', 'اعلانات': 'e3lanat i3lanat a3lanat elanat 2e3lanat', 'اعلان': 'e3lan i3lan', 'حمله': '7amla hamla', 'حملات': '7amalat hamalat 7mlat', 'عميل': '3ameel 3amel 3amil 3meel', 'عملاء': '3omala 3omla2 3omala2 3omlaa 3umala', 'فواتير': 'fawateer fawatir', 'فاتوره': 'fatora fatoora fatura fatorah', 'متاخر': 'met2a5ar mt2a5r mota2akher met2akhar mt25r met25ar mota5er metakhar mt2akhar', 'متاخره': 'met2a5ara met25ara mota2akhera mt25ra met2akhara', 'ماخر': 'm2a5ar m2akhar me2a5ar', 'تاخير': 'ta25eer ta2kheer', 'اتاخر': 'et2a5ar it2akhar et25ar etakhar', 'موافقه': 'mowaf2a mowaf2et mwaf2a mowafka', 'شغل': 'sho8l shoghl she8l shoghol sho3l sho8ol', 'فلوس': 'flos floos foloos fulus', 'اجازه': 'agaza 2agaza agazah', 'مرتبات': 'moratabat', 'شكرا': 'shokran shukran shokrn', 'ازيك': 'ezayak ezayek ezayk izayak ezzayak', 'السلام عليكم': 'salam salamo3alikom', 'صباح الخير': 'sabahelkheir', 'صباح': 'saba7 sabah', 'الخير': 'el5er elkheir el5eer elkher', 'تاسكات': 'taskat tasskat', 'ليدز': 'leedz', 'عامل': '3amel', 'عمل': '3amal 3ml', 'مسوول': 'mas2ool mas2ol', 'ماسك': 'masek masik', 'اهلا': 'ahlan', 'الاداء': 'eladaa eladaaa', 'هننشر': 'hanenshor hanonshor', 'هتنشروا': 'hatenshero hatonshoro', 'هتنزلوا': 'hatnazelo', 'هينزل': 'haynzel hayenzel', 'خلصتوا': '5alasto khalasto', 'اشتغلتوا': 'eshtaghalto shaghalto eshta8alto shta8alto', 'اقوي': 'a2wa aqwa', 'عملتوا': '3amalto', 'سلمتوا': 'sallemto salemto', 'سلمنا': 'salemna sallemna', 'المهم': 'elmohem', 'طلب': 'talab', 'جاتي': 'gaty gatly', 'اعملي': 'e3mely e3mly e3melly', 'تم': 'tam tamm', 'اتعمل': 'et3amal it3amal', 'ريبورت': 'riport reeport', 'ازيكم': 'ezayko ezayoko', 'تسلم': 'teslam', 'جت': 'gat', 'المحاسب': 'accountant', 'الموظفين': 'mowazafeen elmowazafeen', 'الجديد': 'gdeed elgdeed', 'مستاذن': 'mesta2zen mesta2zena', 'حد': '7ad had', 'محتاجه': 'me7taga m7taga', 'متابعه': 'motab3a mtab3a', 'مفتوحه': 'maftoo7a maftou7a', 'مواعيد': 'mawa3eed', 'اسماء': 'asamy asame', 'اسبوع الجاي': 'nextweek', 'النتايج': 'elnatayeg', 'اداء': 'ada2 2ada2', 'مقارنه': 'moqarna mokarna', 'قارن': 'qaren karen 2aren',
})) for (const w of list.split(' ')) COMMON[w] ??= ar;
/** everyday Arabic words: never somebody's name by their sound alone ("احنا" is not Hana) */
let everyday: Set<string> | null = null; // on first use: this file and understand.ts import each other
export const isEveryday = (w: string) => (everyday ??= new Set(Object.values(COMMON).flatMap((x) => normalize(x).split(' ')))).has(w);

// Latin words that are also English: they never prove by themselves that a sentence is Franco
const NOT_PROOF = new Set('el il al l in we wa w me men min fat hat cam eli da di de dee do dol fe fi hal an ala andy andi ay kef gay ams a5r bas bass sana yani karen ahsan salam ma sabah carry olly oly eh ih kit'.split(' '));
export const ENGLISH = new Set('the is are was were what whats how my much many did do does we i of for this last which who whose show me when where why and to on with not has have our any all today yesterday tomorrow month week year it be can should tell give list there their they your you from by at or than'.split(' '));
const DIGIT_WORD = /^(?!\d+(?:st|nd|rd|th|k|m|d|x|h|am|pm)$)(?!b2[bc]$)(?=.*[a-z])(?=.*[2-9])[a-z2-9']+$/;

// ───────────────────────── by consonants ─────────────────────────

const AR: Record<string, string> = { ب: 'b', ت: 't', ط: 't', ث: 's', ج: 'J', ح: 'H', ه: 'H', خ: 'x', د: 'd', ض: 'd', ذ: 'z', ز: 'z', ظ: 'z', ر: 'r', س: 's', ص: 's', ش: 'S', ع: 'E', غ: 'G', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', و: 'w', ي: 'y', ا: 'a' };
const LAT: Record<string, string[]> = { b: ['b'], p: ['b'], t: ['t'], g: ['J', 'q', 'G'], j: ['J'], d: ['d', 'z'], r: ['r'], z: ['z'], s: ['s'], f: ['f'], v: ['f'], q: ['q'], k: ['k', 'q'], c: ['k', 's'], l: ['l'], m: ['m'], n: ['n'], h: ['H'], x: ['ks'], 2: ['', 'q'], 3: ['E'], 4: ['S'], 5: ['x'], 6: ['t'], 7: ['H'], 8: ['G', 'q'], 9: ['s', 'q'] };
const VOWEL: Record<string, string> = { a: 'a', e: 'y', i: 'y', y: 'y', o: 'w', u: 'w', w: 'w' };
const isVowel = (c: string) => c === 'a' || c === 'w' || c === 'y';
const squeeze = (s: string) => s.replace(/(.)\1+/g, '$1');

const arabicSound = (w: string) => squeeze([...w.replace(/ه$/, 'ا')].map((c) => AR[c] ?? '').join(''));
/** the ways a Latin word may sound (a letter can stand for more than one Arabic letter) */
function latinSounds(word: string): string[] {
  let out = [''];
  const w = word.replace(/3'/g, '8').replace(/7'/g, '5').replace(/'/g, '').replace(/kh/g, '5').replace(/gh/g, '8').replace(/sh|ch/g, '4').replace(/th/g, 's').replace(/dh/g, 'z').replace(/([aeiou])h$/, '$1');
  for (const [i, c] of [...w].entries()) {
    const v = VOWEL[c];
    const next = v ? (i === 0 ? [v, `E${v}`] : [v]) : LAT[c] ?? [''];
    out = out.flatMap((s) => next.map((n) => s + n)).slice(0, 24);
  }
  return [...new Set(out.map(squeeze))];
}
const bones = (s: string) => squeeze([...s].filter((c) => !isVowel(c)).join(''));

/** how far two sounds are: short vowels are rarely written in Arabic, so they cost little */
function distance(latin: string, arabic: string): number {
  const cost = (c: string) => (isVowel(c) ? 0.25 : 1.2);
  let row = [0];
  for (const c of arabic) row.push(row[row.length - 1] + (isVowel(c) ? 0.55 : 1.2));
  for (const a of latin) {
    const next = [row[0] + cost(a)];
    for (let j = 1; j <= arabic.length; j++) {
      const b = arabic[j - 1];
      next.push(Math.min(row[j] + cost(a), next[j - 1] + (isVowel(b) ? 0.55 : 1.2), row[j - 1] + (a === b ? 0 : isVowel(a) && isVowel(b) ? 0.3 : 1.4)));
    }
    row = next;
  }
  return row[row.length - 1];
}

/** Same name in two scripts: "Yara" and «يارا», "Mohamed" and «محمد». */
export function soundsLike(a: string, b: string): boolean {
  const arabic = /[\u0600-\u06FF]/;
  const [ar, la] = arabic.test(a) ? [a, b] : [b, a];
  if (!arabic.test(ar) || arabic.test(la) || ar.length < 3 || la.length < 3) return false;
  // "Omar" starts with a vowel, «مور» does not
  if (/^[aeiou]/i.test(la) && !/^[اأإآعويهةح]/.test(ar)) return false;
  const sound = arabicSound(normalize(ar));
  // the ع before a long vowel is often not written: «سعيد» and "Saeed" (but «سعر» is not "Sara")
  return [sound, sound[0] + squeeze(sound.slice(1).replace(/E(?=[yw])/g, ''))].some((want) => {
    const full = bones(want);
    return latinSounds(la.toLowerCase()).some((s) => bones(s) === full && distance(s, want) <= (full.length <= 2 ? 0.8 : 1.25));
  });
}

interface Entry { word: string; sound: string; n: number }
let index: Map<string, Entry[]> | null = null;
function dictionary() {
  if (index) return index;
  const count = new Map<string, number>();
  const learn = (text: string, n: number) => { for (const w of normalize(text).split(' ')) if (/^[\u0600-\u06FF]{3,}$/.test(w)) { const x = w.startsWith('ال') && w.length > 4 ? w.slice(2) : w; count.set(x, (count.get(x) ?? 0) + n); } };
  for (const w of WORDS_KNOWN()) learn(w, 4);
  for (const l of [...Object.values(EXAMPLES), ...Object.values(STAFF_EXAMPLES)]) learn(l!.replace(/\|/g, ' '), 1);
  index = new Map();
  for (const [word, n] of count) { const sound = arabicSound(word), k = bones(sound); const l = index.get(k); if (l) l.push({ word, sound, n }); else index.set(k, [{ word, sound, n }]); }
  return index;
}

const PREFIX: Array<[RegExp, string]> = [[/^(?:wel|wil|wal)(?=...)/, 'وال'], [/^(?:bel|bil)(?=...)/, 'بال'], [/^(?:lel|lil)(?=...)/, 'لل'], [/^(?:fel|fil)(?=...)/, 'فال'], [/^(?:el|il|al)-?(?=...)/, 'ال'], [/^(?:hal)(?=....)/, 'هال'], [/^w(?=[^aeiou]..)/, 'و']];

function byBones(w: string, sure = false): string | null {
  let best: { word: string; d: number } | null = null;
  for (const s of latinSounds(w)) {
    const k = bones(s);
    if (k.length < 2) continue;
    for (const e of dictionary().get(k) ?? []) {
      const d = distance(s, e.sound) - Math.min(0.3, Math.log2(1 + e.n) * 0.06);
      if (!best || d < best.d) best = { word: e.word, d };
    }
  }
  return best && best.d <= (sure ? 0.35 : Math.min(1.3, 0.35 + w.length * 0.12)) ? best.word : null;
}

function word(w: string, known: Set<string>): string {
  if (/^\d+$/.test(w)) return w;
  const s = w.replace(/([a-z])\1{2,}/g, '$1$1');
  if (COMMON[s]) return COMMON[s];
  if (known.has(s)) return s; // campaign, budget, roas ... already understood as they are
  for (const [re, ar] of PREFIX) {
    if (!re.test(s)) continue;
    const rest = s.replace(re, '');
    const core = COMMON[rest] ?? (known.has(rest) ? rest : byBones(rest));
    if (core) return /^[\u0600-\u06FF]/.test(core) ? ar + core.replace(/^ال/, '') : core;
  }
  return byBones(s) ?? s; // a name we do not know stays as typed
}

const latinKnown = () => { const s = new Set<string>(); for (const w of WORDS_KNOWN()) if (/^[a-z]/.test(w)) s.add(w); return s; };
let known: Set<string> | null = null;

/** The question in Arabic letters when it was typed in Franco, else the question as it is. */
export function fromFranco(question: string): string {
  const words = question.toLowerCase().replace(/[’`]/g, "'").replace(/[^\p{L}\p{N}'/\-]+/gu, ' ').trim().split(' ').filter(Boolean);
  const latin = words.filter((w) => /[a-z]/.test(w));
  if (!latin.length) return question;
  known ??= latinKnown();
  const arabic = words.some((w) => /[\u0600-\u06FF]/.test(w));
  if (arabic) return latin.some((w) => DIGIT_WORD.test(w)) ? words.map((w) => (DIGIT_WORD.test(w) ? word(w, known!) : w)).join(' ') : question;
  const and = latin.length > 1 && /^(w|wel|wl|wil)$/.test(words[0]) ? 1 : 0; // "w sara?"
  const proof = and + latin.filter((w) => DIGIT_WORD.test(w) || (COMMON[w] && !NOT_PROOF.has(w))).length;
  const english = latin.filter((w) => ENGLISH.has(w)).length;
  // no telling word, but every word reads as a common Arabic one ("fe rasayel gdeda")
  const reads = () => !english && latin.some((w) => COMMON[w]) && latin.some((w) => !known!.has(w) && !COMMON[w]) && latin.every((w) => COMMON[w] || known!.has(w) || (w.length >= 5 && byBones(w, true)));
  if (proof ? proof <= english : !reads()) return question;
  // "el mabe3at" is one word in Arabic
  return words.map((w) => word(w, known!)).join(' ').replace(/(^| )ال (?=\S)/g, (_, a) => `${a}ال`).replace(/(^| )الال/g, '$1ال').replace(/(^| )ال(?=[a-z])/g, '$1');
}
