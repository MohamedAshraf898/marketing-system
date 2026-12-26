/**
 * The portal assistant's own language understanding: turns a freely typed question (Arabic in any dialect, English, or a
 * mix, with typing mistakes) into a small structured query. No outside AI service: words -> concepts -> query.
 * To teach it a new way of saying something, add the word to WORDS / PHRASES below and a line to assistant.test.ts.
 */
import { dayKey, isDateOnly } from '../../lib/dates';
import { fromFranco } from './franco';
import { guess } from './learn';

export const METRICS = ['spend', 'sales', 'roas', 'orders', 'aov', 'refunds', 'results', 'cpa', 'clicks', 'ctr', 'cpc', 'reach', 'impressions', 'followers', 'engagement'] as const;
export type Metric = (typeof METRICS)[number];
export const DIMENSIONS = ['platform', 'campaign', 'creative', 'product', 'day'] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export const PLATFORMS = ['META', 'GOOGLE', 'TIKTOK', 'SNAPCHAT'] as const;
export type PlatformName = (typeof PLATFORMS)[number];
export const KINDS = ['metric', 'rank', 'overview', 'why', 'advice', 'target', 'work', 'approvals', 'upcoming', 'requests', 'tasks', 'projects', 'campaigns', 'messages', 'comments', 'files', 'posts', 'profit', 'news', 'invoices', 'contract', 'manager', 'services', 'greeting', 'thanks', 'help', 'unknown'] as const;
export type Kind = (typeof KINDS)[number];
export const STATES = ['open', 'done', 'late', 'last'] as const;
export type State = (typeof STATES)[number];
export interface Period { from: string; to: string }
export interface Query {
  kind: Kind;
  metrics: Metric[];
  dimension: Dimension | null;
  worst: boolean;
  platform: PlatformName | null;
  period: Period;
  /** set when the question compares two periods */
  compare: Period | null;
  /** a period was named in the question (or carried over from the one before) */
  periodGiven: boolean;
  language: 'ar' | 'en';
  /** asks for a date ("when ...") */
  when: boolean;
  state: State | null;
  /** the words that may name something of the client's: a design, a campaign, a product ... */
  about: string[];
}

// ───────────────────────── text ─────────────────────────

/** One spelling for every way of writing a word: no diacritics, one alef / ya / ha, Latin digits, no stretched letters. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\u2066-\u2069]/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[إأآٱ]/g, 'ا').replace(/[ىی]/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '').replace(/[گڨ]/g, 'ق').replace(/ک/g, 'ك').replace(/چ/g, 'ج')
    .replace(/([^\d])\1{2,}/g, '$1')
    .replace(/[^\p{L}\p{N}/\-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A word and the word without its attached particles (و ف ب ل ك هـ + ال). */
function variants(w: string): string[] {
  const out = new Set([w]);
  if (/^[\u0600-\u06FF]/.test(w)) {
    for (const p of ['وال', 'فال', 'بال', 'كال', 'لل', 'هال', 'عال', 'ال', 'و', 'ف', 'ب', 'ل', 'ه'])
      if (w.startsWith(p) && w.length - p.length >= 3) out.add(w.slice(p.length));
  } else if (w.length > 3 && w.endsWith('s')) out.add(w.slice(0, -1));
  return [...out];
}

/** The core of a word: no attached particles, plural or possessive endings (تصاميمكم, التصميم, تصميمي). */
export function stem(w: string): string {
  if (!/^[\u0600-\u06FF]/.test(w)) return w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w;
  let x = w;
  for (const p of ['وال', 'فال', 'بال', 'كال', 'هال', 'عال', 'لل', 'ال']) if (x.startsWith(p) && x.length - p.length >= 3) { x = x.slice(p.length); break; }
  for (const e of ['اتي', 'اتك', 'اتكم', 'اتنا', 'كم', 'نا', 'ها', 'ات', 'ين', 'ون', 'ي', 'ك', 'ه', 'و', 'ا']) if (x.endsWith(e) && x.length - e.length >= 3) { x = x.slice(0, -e.length); break; }
  return x;
}

/** Same word with one typing mistake (a missing, extra, wrong or swapped letter). */
export function nearlySame(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

// ───────────────────────── words ─────────────────────────

type Concept =
  | `m:${Metric}` | `d:${Dimension}` | `p:${PlatformName}`
  | 'best' | 'worst' | 'compare' | 'why' | 'advice' | 'overview' | 'target' | 'work' | 'approvals' | 'upcoming' | 'requests' | 'invoices' | 'contract'
  | 'tasks' | 'projects' | 'messages' | 'comments' | 'files' | 'posts' | 'profit' | 'campaigns' | 'news' | 'manager' | 'services' | 'greeting' | 'thanks' | 'help' | 'ads' | 'store' | 'paid' | 'each' | 'and';

// written the normalised way (ه for ة, ا for أ, ي for ى). Words of 5+ letters also match with one typing mistake.
const WORDS: Partial<Record<Concept, string>> = {
  'm:spend': 'صرف صرفت صرفنا صرفتوا صرفتو نصرف بصرف مصروف مصاريف انفاق انفقت انفقنا ميزانيه ميزانيات بدجت تكلفه تكاليف كلفتني كلفني spend spent spending budget cost costs',
  'm:sales': 'مبيعات مبيعاتي مبيعاتنا بعت بعنا بايع ابيع بيع مبيوع ايراد ايرادات دخل دخلي دخلنا ارباح ربح ربحت كسبت كسبنا مكسب فلوس جابت جابلي جابتلي sales sell sold revenue income earned made',
  'm:roas': 'roas روس رواس عايد العايد عوايد عائد مردود روي roi return',
  'm:orders': 'اوردر اوردرات اوردراتي طلبيه طلبيات اوردارات order orders',
  'm:aov': 'aov',
  'm:refunds': 'مرتجع مرتجعات مسترجع مسترجعات استرجاع استرداد رجعت ارجاع refund refunds returned',
  'm:results': 'تحويلات تحويل نتيجه ليد ليدز عملاء زباين زبون مشتريات مشترين conversion conversions lead leads customers purchases',
  'm:cpa': 'cpa cpl',
  'm:clicks': 'كليك كليكات نقره نقرات ضغطات نقر زيارات زوار ترافيك click clicks traffic visits',
  'm:ctr': 'ctr', 'm:cpc': 'cpc',
  'm:reach': 'وصول ريتش وصلنا وصلت reach reached',
  'm:impressions': 'ظهور مشاهدات مشاهده انطباعات impression impressions views',
  'm:followers': 'متابع متابعين متابعيني فولورز فولوورز متابعون follower followers',
  'm:engagement': 'تفاعل تفاعلات لايكات انجيجمنت engagement likes interactions',
  'd:platform': 'منصه منصات قناه قنوات بلاتفورم platform platforms channel channels',
  'd:campaign': 'حمله حملات حملاتي حملتي حملاتنا كامبين كامبينات كمبين campaign campaigns',
  'd:creative': 'كرييتف كرياتيف creative creatives',
  'd:product': 'منتج منتجات منتجاتي سلعه سلع بضاعه product products item items',
  'p:META': 'ميتا فيس فيسبوك فيسبوكي انستا انستقرام انستجرام انستغرام meta facebook instagram insta fb ig',
  'p:GOOGLE': 'جوجل قوقل غوغل يوتيوب google youtube',
  'p:TIKTOK': 'تيكتوك تيك tiktok',
  'p:SNAPCHAT': 'سناب سنابشات سنابجات snap snapchat',
  best: 'افضل احسن اقوي اعلي اكثر اكتر انجح ازين احلي اول best top highest strongest most better winning',
  worst: 'اسوا اسوء اضعف اقل اوحش اخس worst lowest weakest least worse bad',
  compare: 'قارن قارنلي مقارنه مقابل بالمقارنه زادت زاد ارتفع ارتفعت تحسن تحسنت اتحسنت اتغير تغير فرق الفرق compare compared comparison versus vs change changed than growth improved',
  why: 'ليش ليه لماذا لشو علاش علاه سبب why reason',
  advice: 'تنصحوني تنصحون تنصحونا نصايح اقتراحات اقتراحاتكم suggestions tips recommendations تنصحني تنصح نصيحه انصحني اقترح اقتراح ازود ازيد اوقف اعمل اسوي recommend advice advise suggest should improve',
  overview: 'ملخص اداء ادايي نتايج نتايجي ارقام ارقامي وضع وضعي وضعنا اخبار تقرير الاداء احصاييات ماشيه ماشي summary overview performance results report numbers stats doing',
  target: 'هدف الهدف تارجت تارقت target goal',
  work: 'تصميم تصاميم تصميمات فيديو فيديوهات ريلز اعمال شغل شغلكم اشتغلتوا اشتغلتو عملتوا عملتو سويتوا سويتو سلمتوا سلمتو انجزتوا انجزتم مخرجات design designs video videos deliverable deliverables delivered work',
  approvals: 'موافقه موافقتي موافقات اعتماد اعتمادي اوافق اعتمد approve approval approvals',
  upcoming: 'قادم قادمه جاي جايه هينزل هتنزل بينزل مجدول مجدوله جدول upcoming scheduled schedule calendar',
  requests: 'طلباتي طلبي طلبتها طلبته طلبتهم طلبناه طلبناها طلبت طلبنا request requests requested ordered asked',
  tasks: 'تاسك تاسكات تاسكاتي مهمه مهام مهمات مهامي task tasks',
  projects: 'مشروع مشاريع مشروعي مشاريعي مرحله مراحل project projects milestone milestones',
  messages: 'رساله رسايل رسايلي رسالتي محادثه المحادثه شات دردشه message messages chat inbox reply replied',
  comments: 'كومنت كومنتات كومنتاتي ملاحظه ملاحظات ملاحظاتي تعليق تعليقات تعليقاتي تعديل تعديلات تعديلاتي عدلتوا عدلتو feedback comment comments edits revision revisions notes',
  files: 'ملف ملفات ملفاتي فايل فايلات مرفقات مستند مستندات file files document documents attachment attachments download',
  posts: 'بوست بوستات بوستاتي منشور منشورات post posts reel',
  profit: 'صافي ربحان كسبان خسران بخسر هامش net profit profits profitable margin',
  news: 'جديد الجديد مستجدات تحديثات updates news',
  invoices: 'فاتوره فواتير فواتيري فاتورتي مستحقات مستحق مديونيه اقساط قسط invoice invoices bill bills owe due unpaid',
  contract: 'كونتراكت تعاقد عقد عقدي عقود اتفاقيه contract contracts agreement',
  manager: 'زعلان متضايق مشكله مشكلتي شكوي اشتكي complaint problem angry مديري مدير مسوول المسوول مسؤول اكاونت تواصل اتواصل اكلم اتكلم اكلمه manager contact talk human',
  services: 'خدمات خدماتكم باقات باقه اسعاركم service services packages',
  greeting: 'هلا مرحبا اهلا هاي السلام سلام هلو صباح مساء hi hello hey salam morning',
  thanks: 'شكرا مشكور تسلم تسلمي يسلمو يسلموا متشكر thanks thank thx teslam',
  help: 'تساعدني تقدر تعرف ساعدني help',
  ads: 'اعلان اعلانات اعلاناتي اعلاني اعلاناتنا دعايه ادز ممول ممولات ads ad advertising marketing',
  store: 'متجر متجري المتجر موقع الموقع موقعي ستور محل شوبيفاي store shop shopify website',
  paid: 'دفعت دفعنا دافع ادفع مدفوع مدفوعات دفع pay paid payment payments',
  each: 'كل لكل حسب each per every by breakdown',
};

const PHRASES: Array<[Concept, RegExp]> = [
  ['m:aov', /متوسط (قيمه )?(ال)?(طلب|اوردر|سله|فاتوره)|average order|order value|basket/],
  ['m:cpa', /(each|one|every|a) (lead|order|sale|customer) costs?|costs? (me|us) (per|a) |(تكلفه|سعر|كلفه|بكام|بكم) (ال)?(نتيجه|تحويل|ليد|عميل|طلب|اوردر|شرا)|(يكلفني|بيكلفني|كلفني) (كل )?(ال)?(عميل|زبون|طلب|اوردر|ليد)|cost (per|for each|of a) |per (result|lead|purchase)/],
  ['m:clicks', /(كم|كام) زياره|زياره جتنا/],
  ['m:cpc', /(تكلفه|سعر) (ال)?(نقره|كليك|ضغطه)|cost per click/],
  ['m:reach', /(كام|كم) (واحد|شخص|حد) (شاف|وصل)|how many people (saw|seen)|people saw/],
  ['m:ctr', /(نسبه|معدل) (ال)?(نقر|نقرات|كليك|ضغط)|click ?through|click rate/],
  ['m:followers', /(متابع|متابعين) (جديد|جداد|زاد)/],
  ['m:results', /(كام|كم) (واحد|شخص|حد) (اشتري|طلب)|(كم|كام|قديش) (عميل|زبون|زباين|عملا)|(عميل|زبون) جديد|عملا (جدد|جداد)|new customer/],
  ['m:roas', /كل (درهم|ريال|جنيه|دينار)|العايد|per dirham|every dirham|العوايد/],
  ['m:orders', /(طلبات|طلب) (ال)?(متجر|موقع|ستور|زباين|عملاء)|(كم|كام|قد ايش|عدد|شكد|اديش|قديش) (ال)?(طلب|طلبات)( |$)/],
  ['m:spend', /(اتصرف|انصرف|صرفنا|صرفتوا) (كام|كم|قد|علي)|(كام|كم|قد ايه|قد ايش) (اتصرف|انصرف)|كم (كلف|دفع)[^ ]* .*اعلان|دفع[^ ]* .*(اعلان|ميتا|سناب|جوجل|تيك)|(اعلان)[^ ]* .*(كلف|دفع)/],
  ['m:sales', /(متجر|موقع|ستور) (باع|جاب)|مبيعات[^ ]* في (شهر )?رمضان|دخل[^ ]* (كم|كام|قد)|(كم|كام) (دخل|جاب|كسب)|how much (did )?(i|we) (make|made|earn|sell)/],
  ['d:day', /(top|best|highest) (sales |orders? )?day|(افضل|احسن|اعلي|اكثر|اكتر|اسوا|اقل|اضعف|انهي|اي) يوم|(best|worst|top|which) day|يوميا|day by day/],
  ['d:creative', /(what|which) ads? |(افضل|احسن|اقوي|اضعف|اسوا) (ال)?اعلان |(افضل|احسن|اقوي|اعلي|اكثر|اكتر|اسوا|اضعف|انجح|انهي|اي|وش|ايش|كل) (ال)?اعلان( |$)|(best|worst|top|which|weakest) ads?( |$)/],
  ['p:TIKTOK', /تيك ?توك|tik ?tok/],
  ['p:SNAPCHAT', /سناب ?شات/],
  ['compare', /(احسن|افضل|اقل|اكثر|اكتر|اعلي) من( |$)|(go|went|gone|going) (up|down)|(better|worse|more|less|higher|lower) than/],
  ['compare', /ولا (الشهر|الاسبوع|شهر|اللي|امس|السنه)|(^| )(زدنا|زدت|تحسنا|نزلنا|نزلت|نزل|قلت|تراجع[^ ]*)( |$)/],
  ['why', /(ايش|شو|شنو|وش|ايه) (ال)?سبب|how come/],
  ['advice', /(نعمل|اعمل|اسوي|نسوي|نعمله) (ايه|ايش|شو) (عشان|علشان|لحتي)|(ايش|وش|شو) (نسوي|اسوي|اعمل|نعمل) (عشان|علشان|لحتي)|how (do|can|should) (we|i) (sell|get more|increase|improve|grow)|(ازود|نزود|ارفع|نرفع|ازيد) .*ولا |(نصايح|افكار|اقتراحات)(كم|ك)|(ايه|ايش|وش|شو) (اللي |الي )?(نحسنه|نحسن|نطوره|نغيره)|(ال)?خطوه (ال)?(جايه|قادمه)|(هل )?نكمل (في|علي)|(ايش|شو|شنو|وش|ايه|ماذا) (اسوي|اعمل|افعل|لازم)|what (should|can) (i|we)|كيف (ازيد|احسن|ارفع|اطور)|ازاي (ازود|احسن|ارفع)|(كيف|ازاي|شلون|how (can|do) i) (ممكن )?(ا|ن|نقدر |اقدر )?(قلل|خفض|نزل|زيد|زود|حسن|رفع|طور|كبر|increase|improve|reduce|lower|grow|get more|sell more)|اسكر|اوقف (ال)?(حمله|اعلان)/],
  ['overview', /(ال)?حملات (ماشيه ازاي|عامله ايه)|(وش|ايش|شو|ايه) اخبار (ال)?(حملات|اعلانات)|(كيف|شو) (ال)?(نتايج|وضعنا|وضع)|(كيف|ازاي) (ماشيه|ماشي) (ال)?|(كيف|ازاي|شلون) (ماشيه |مشيت )?(ال)?حملات|(شو|ايش|وش) صار ب(ال)?(حمل|اعلان)|(ال)?شغل ماشي ازاي|كيف (ال)?(وضع|شغل|اداء|امور|اعلان|حمل|شهر|اسبوع)|(ايش|وش|شو|ايه|شنو|ايه) (اخبار|صار|وضع|الاخبار)|عامل[^ ]* ايه|عاملين ايه|ماشي[^ ]* ازاي|ازاي ماشي|how (am|are|is|was|did)|going on/],
  ['approvals', /(للمراجعه|للاعتماد|للموافقه)( |$)|to (review|approve)( |$)|(محتاج|بانتظار|مستني|تنتظر|ينتظر|ناقص|تحتاج|يحتاج|منتظر)[^ ]* (ال)?(موافق|اعتماد|رد|ردي)[^ ]*|waiting (for|on) (me|my)|need[^ ]* my/],
  ['upcoming', /(خطه|جدول) (ال)?(محتوي|نشر|بوستات)|what are you (posting|publishing)|(content|posting) (plan|calendar|schedule)|(ال)?(ريل|بوست|منشور) (ال)?(جاي|جديد|قادم) (امتي|متي|هينزل|بينزل)|(امتي|متي|امتا|when)( .*)? (ال)?(بوست|ريل|post|reel) (ال)?(جديد|جاي|قادم|new|next)|في (بوست|ريل) (اليوم|النهارده|بكره)|(هينزل|ينزل|بينزل|راح ينزل|بتنشروا|هتنشروا|تنشرون|تنشروا|منشور[^ ]* (ال)?(جاي|قادم))|next (post|week)|will (you )?(post|publish)|going live/],
  ['work', /(كم|كام) (تصميم|فيديو|ريل|بوست|بوستات) (عملت|سويت|سلمت)|(how many|number of) (designs?|videos?|reels?|posts?) (did you|you)( make| deliver)|(did )?the team (finish|do|deliver)|خلصتوا ايه|خلصتو ايه|(اللي|الي) (تم|اتعمل|اتنفذ)( |$)|(ايه|ايش|وش|شو|اي) (تم|اتعمل)|(وش|ايش|شو|شنو|ايه|ماذا) (سويتو|عملتو|اشتغلتو|انجزتو|سلمتو|قدمتو)|(عملتو|سويتو|اشتغلتو|سلمتو)[^ ]*|what (did|have) you (do|done|deliver|work|made)|you (did|done|do) for (me|us)/],
  ['requests', /بعتلكم (طلب|حاجه)|طلبت (تصميم|بانر|فيديو|بوست)|(ال)?طلب (ديالي|تاعي|بتاعي)|طلباتي|(ال)?طلبات (بتاعتي|بتاعي)|(مستني|منتظر|استني|waiting for)[^ ]* (ال|the |my )?(تصميم|فيديو|بانر|صور|شغل|design|video|banner)|when (will|do|can) i (get|receive|have)|is my (design|video|banner|request|order) (ready|done)|(طلب|طلبات) (عندي )?(مفتوح|متعطل|معلق)|(طلب|طلبات)[^ ]* (عندكم|معاكم|عندك|فين|وين|وصل|جاهز|متاخر)|(فين|وين|حاله) (ال)?طلب|my requests?|(طلب|طلبات|الحاجات|الحاجه|الاشيا|الشغل|شي)[^ ]* (اللي|الي|يلي) ?(انا )?(بعت|طلب|ارسل|طالب)[^ ]*|(اللي|يلي|الي) (انا )?(طلبت|طلبنا|طالب)[^ ]*|i (asked|requested|ordered)|طلب[^ ]* (من|م)(كم|نكم)|طلبت منكم/],
  // "when" + "orders": never about the store
  ['requests', /(طلب|طلبات|طلبي|اوردر|order)[^ ]* .*(امتي|امتا|متي|ايمتي|ايمتا|when)( |$)|(امتي|امتا|متي|ايمتي|ايمتا|when)( |$).*(طلب|اوردر|order)/],
  ['profit', /(ربح|ارباح|مكسب)[^ ]* (ال)?(صافي|بعد)|(كم|كام|قديش)( [^ ]+){0,3} (ربح|ارباح|مكسب|مكسبي|ربحي)( |$)|صافي|بعد (كل )?(ال)?(مصاريف|تكاليف|مصروفات)|(بكسب|كسبان|رابح|ربحان) (ولا|او|or)|making money|after (all )?(costs|expenses)/],
  ['projects', /(موضوع|مشروع) (ال)?(موقع|متجر|هويه)/],
  ['campaigns', /حملات (ال)?(ميتا|سناب|سنابشات|جوجل|تيكتوك|انستجرام) ?(ال)?(شغال|متوقف|حالي)?|(ايش|وش|شو|ايه) (ال)?حملات[^ ]* (ال)?(شغال|موقف|متوقف|واقف)|حملات[^ ]* (اللي |الي )?(ماشيه|خلصت|انتهت|علي|حاليه|شغاله)|حملاتي (ال)?(حاليه|كلها)|(list|show)( me)? my campaigns|(حمل|حمله|حملات|اعلانات|campaign|ads)[^ ]* .*(شغال|واقف|متوقف|نشط|فعال|تنتهي|تخلص|بتخلص|هتخلص|بتنتهي|تبدا|هتبدا|بدات|running|live|active|paused|end|start)|(running|active|live|paused|current) (campaign|ads)|(شغال|واقف|متوقف|نشط|كم|كام|عدد)[^ ]* (ال)?(حمله|حملات)|(ميزانيه|budget)[^ ]* .*(حمل|campaign)/],
  ['tasks', /(شغالين|بتشتغلو|تشتغلون|عم تشتغلو|تشتغلو)[^ ]* (على |ع |علي )?|working on|(في|فيه|شي|حاجه|ايه) ?(ال)?متاخر[^ ]*|overdue|running late/],
  ['news', /(did|have|what)( did)? i miss|^(ال)?(اشعارات|اشعاراتي|جديد)$|اخر (ال)?اخبار|(ايه|وش|ايش|شو|شنو|في|فيه|حاجه|شي)( في)? (ال)?(جديد|جديده)( |$)|what( is|s)? new|any updates|فاتني|since (i|my) (was|last)/],
  ['messages', /(قال|قالت|قلتو|كتبتو|كلمتو|رد|ردو|رديتو)[^ ]* (لي|لنا|عليا|علي|المدير|مدير)|(حد|احد|حدا) رد|قالي|قالولي|(anyone|manager|they|you) (reply|replied|say|said|write|wrote)|reply to me/],
  ['messages', /(بعتلي|كتبلي|قالي|رد عليا|بعتولي) (ايه|ايش|شو)|(مدير حسابي|فريق) (بعت|كتب|قال)/],
  ['posts', /تفاعل (ال)?(انست|فيس|تيك|حساب|صفحه)|(ازاي|كيف) اداء (اخر )?(ريل|بوست)|(بوست|منشور|ريلز|ريل|post|reel|فيديو)[^ ]* .*(لايك|تفاعل|انتشر|اتشاف|انشاف|وصل|مشاهد|تعليقات|like|views|perform|reach|did|do)|(لايك|تفاعل|like|views)[^ ]* .*(بوست|منشور|ريل|post|reel)|(احسن|افضل|اكثر|اكتر|اعلي|اخر|best|top|last) (ال)?(بوست|منشور|ريلز|post|reel)/],
  ['invoices', /(علي|عليا|عليي|عليه|علينا) (فلوس|مبلغ|فاتوره|فواتير|دفعات|كام|كم|شي)|(كم|كام|ايش|ايه) (باقي )?(علي|عليا|علينا)( |$)(?!.*(تارجت|تارقت|هدف|اعلان|ميتا|سناب|جوجل|قوقل|تيك|حمل|snap|meta|google|tiktok|ads))|(باقي|متبقي)[^ ]* (علي|عليا|علينا)|لازم ادفع|ادفعلكم|دفع[^ ]* لكم|do i owe/],
  ['contract', /(ينتهي|بينتهي|يخلص|هيخلص|تجديد) .*(عقد|اشتراك)|(عقد|اشتراك)[^ ]* .*(ينتهي|يخلص|تجديد)/],
  ['contract', /(ينتهي|يخلص|يتجدد|يخلصش|باقي علي|بيخلص|اجدد|مده) (ال)?عقد|عقد(ي|نا)? .*(يخلص|ينتهي|يتجدد)/],
  ['invoices', /what is my balance|do i owe|(balance|amount) due/],
  ['manager', /عايز اكلم|محتاج حد|ابي اكلم|كلموني|كلمني (حد|احد)|(حد|احد) يكلمني|call me( |$)|(مين|من) مدير حسابي|(مدير|مسوول) (ال)?(حساب|اكاونت)|account manager|(رقم|اكلم|اتواصل|ابغي اكلم) .*(حد|احد|شخص|فريق|مدير)/],
  ['help', /(ايش|شو|شنو|وش|ايه|ماذا) (تقدر|بتعرف|تعرف|فيك|تسوي|بتعمل|ممكن تعمل)|تقدر تعمل ايه|بتعمل ايه|(مين|من) (انت|انتي)|what can you|who are you/],
  ['greeting', /^(لاباس|كيداير|واش راك|كي داير)|السلام عليكم|صباح الخير|مساء الخير|كيفك|كيف حالك|ازيك|شلونك|good (morning|evening)/],
  ['thanks', /يعطيك العافيه|الله يعطيك|جزاك الله|يعطيكم/],
  ['services', /(يكلف|بكام|بكم|سعر|تكلفه|كم) .*(تصميم|تصوير|متجر|موقع|سوشيال|سيو|موشن|لوجو) .*عندكم|(how much is|cost for|price (of|for)) (a |an )?(new )?(website|product|logo|photo|seo|email|store|design|video|social)|(بكام|بكم) (ال)?(موقع|متجر|لوجو|هويه|اعلانات|خدمه)|(ايش|شو|وش|ايه|شنو) (ال)?خدمات|تكلفه (ال)?(خدمه|متجر|موقع|سيو|تصميم|تصوير)|(ايش|شو|وش|ايه) (تقدمون|بتقدموا|تسوون)|(هل )?(تسوون|بتعملوا) (فيديو|تصوير|موقع|مواقع|تصميم|سيو|موشن)|how much (is|for) (a |an )?(website|store|logo|video|shoot)|do you do ([a-z]+ )?(editing|design|video|seo|photography)|(اطلب|ابي|ابغي|عايز|بدي) خدمه|new service|do you (offer|do|make|provide|sell)|(كم|كام|قديش|اديش|شو|وش|ايه) (ال)?سعر(?! (ال)?(نقره|كليك|ضغطه|نتيجه|عميل|طلب|دولار|ذهب))|(هيكلفني|يكلفني|بيكلفني|بيكلف|يكلف) (كم|كام|قديش)|(بكم|بكام|كم سعر|سعر) (ال)?(تصوير|تصميم|فيديو|متجر|هويه|اداره)/],
];

const WORD_LIST: Array<{ concept: Concept; word: string }> = Object.entries(WORDS).flatMap(([c, s]) => s!.split(' ').map((word) => ({ concept: c as Concept, word })));
/** every word that is understood, for the Franco reader */
export const WORDS_KNOWN = (): string[] => [...WORD_LIST.map((w) => w.word), ...STOP, ...ANY_MONTH.split('|')];
const EXACT = new Map<string, Set<Concept>>();
for (const { concept, word } of WORD_LIST) EXACT.set(word, (EXACT.get(word) ?? new Set()).add(concept));
/** the core of every word that names a type or a figure (a design, sales ...), not a thing of the client's */
export const WORD_CONCEPTS = new Set(WORD_LIST.filter((w) => !['best', 'worst', 'compare', 'greeting', 'thanks', 'help'].includes(w.concept)).map((w) => stem(w.word)));
const FUZZY = WORD_LIST.filter((w) => w.word.length >= 5);
// common words one letter away from a known one: never "corrected"
const NOT_TYPOS = new Set('السنه الشهر الاسبوع اليوم عندي عندنا عندكم معدل البيت مساحه الجو طريقه فكره things thing where there these those other money'.split(' '));

function conceptsOf(text: string): Set<Concept> {
  const found = new Set<Concept>();
  for (const [c, re] of PHRASES) if (re.test(text)) found.add(c);
  for (const w of text.split(' ')) {
    const forms = variants(w);
    const exact = forms.flatMap((f) => [...(EXACT.get(f) ?? [])]);
    if (exact.length) { exact.forEach((c) => found.add(c)); continue; }
    if (NOT_TYPOS.has(w)) continue;
    const near = FUZZY.find((k) => forms.some((f) => f.length >= 5 && f[0] === k.word[0] && nearlySame(f, k.word)));
    if (near) found.add(near.concept);
  }
  return found;
}

// ───────────────────────── periods ─────────────────────────

const DAY = 86_400_000;
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);
const shift = (s: string, n: number) => dayKey(new Date(at(s).getTime() + n * DAY));
export const spanDays = (p: Period) => Math.round((at(p.to).getTime() - at(p.from).getTime()) / DAY) + 1;
const iso = (y: number, m: number, d: number) => dayKey(new Date(Date.UTC(y, m, d))); // m from 0; d = 0 is the last day of the month before
const monthOf = (y: number, m: number): Period => ({ from: iso(y, m, 1), to: iso(y, m + 1, 0) });
const isWholeMonth = (p: Period) => p.from.endsWith('-01') && p.to === monthOf(+p.from.slice(0, 4), +p.from.slice(5, 7) - 1).to;

const MONTHS = [
  'يناير|كانون الثاني|january|jan', 'فبراير|شباط|february|feb', 'مارس|اذار|march|mar', 'ابريل|نيسان|april|apr', 'مايو|ايار|ماي|may', 'يونيو|يونيه|حزيران|june|jun',
  'يوليو|يوليه|تموز|july|jul', 'اغسطس|غشت|august|aug', 'سبتمبر|ايلول|شتنبر|september|sept|sep', 'اكتوبر|تشرين الاول|october|oct', 'نوفمبر|تشرين الثاني|november|nov', 'ديسمبر|كانون الاول|december|dec',
];
const ANY_MONTH = MONTHS.join('|');
const monthIndex = (name: string) => MONTHS.findIndex((m) => m.split('|').includes(name));
const NOW = '(?:ده|دا|دي|هذا|هذه|هذي|هاد|هاذا|هيدا|الحالي|الحاليه|الجاري)';
const GONE = '(?:(?:اللي|الي|يلي|ال)? ?(?:فات|فاتت|راح|راحت|طاف|مضي|قبله|قبلو|قبلها|قبل)|الماضي|الماضيه|السابق|السابقه|الفايت|الفايته|المنصرم)';
const COUNT: Record<string, number> = { يومين: 2, اسبوعين: 14, شهرين: 60 };

interface Found { at: number; period: Period; before?: 'month' | 'week' }

/** Every period named in the text, in reading order. */
function periodsIn(input: string, today: string): { found: Found[]; rest: string } {
  const out: Found[] = [];
  let text = ` ${input} `;
  const [y, m] = [+today.slice(0, 4), +today.slice(5, 7) - 1];
  const take = (re: RegExp, make: (g: RegExpExecArray) => Period | null, before?: (g: RegExpExecArray) => 'month' | 'week' | undefined) => {
    for (let g = re.exec(text), guard = 0; g && guard < 6; g = re.exec(text), guard++) {
      const p = make(g);
      if (p && isDateOnly(p.from) && isDateOnly(p.to) && p.from <= p.to && p.from <= today) out.push({ at: g.index, period: { from: p.from, to: p.to > today ? today : p.to }, before: before?.(g) });
      text = text.slice(0, g.index) + ' |'.padEnd(g[0].length) + text.slice(g.index + g[0].length);
    }
  };
  /** the latest such month that has started */
  const pastMonth = (i: number, year?: string): Period => (year ? monthOf(+year, i) : monthOf(i > m ? y - 1 : y, i));
  const pastDay = (d: number, mo: number, year?: string): string => { const s = iso(year ? +year : y, mo, d); return !year && s > today ? iso(y - 1, mo, d) : s; };
  const weekStart = shift(today, -((at(today).getUTCDay() + 6) % 7));

  take(/(\d{4}-\d{2}-\d{2})(?: (?:الي|لحد|حتي|to|until|-) (\d{4}-\d{2}-\d{2}))?/, (g) => ({ from: g[1], to: g[2] ?? g[1] }));
  take(new RegExp(`(?:من|from|between)?(?: يوم)? ?(\\d{1,2})(?:st|nd|rd|th)? ?(?:(?:of )?(${ANY_MONTH}))? ?(?:الي|لحد|لغايه|حتي|ل|to|until|and|-) ?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${ANY_MONTH})(?: (20\\d\\d))?(?= )`),
    (g) => { const end = pastDay(+g[3], monthIndex(g[4]), g[5]); const start = iso(+end.slice(0, 4), g[2] ? monthIndex(g[2]) : monthIndex(g[4]), +g[1]); return { from: start > end ? iso(+end.slice(0, 4) - 1, +start.slice(5, 7) - 1, +g[1]) : start, to: end }; });
  take(/(\d{1,2})\/(\d{1,2})(?:\/(20\d\d))? ?(?:الي|لحد|لغايه|حتي|to|until|-) ?(\d{1,2})\/(\d{1,2})(?:\/(20\d\d))?/, (g) => ({ from: pastDay(+g[1], +g[2] - 1, g[3]), to: pastDay(+g[4], +g[5] - 1, g[6]) }));
  take(/(\d{1,2})\/(\d{1,2})(?:\/(20\d\d))?/, (g) => { if (+g[2] > 12 || +g[1] > 31) return null; const d = pastDay(+g[1], +g[2] - 1, g[3]); return { from: d, to: d }; });
  take(new RegExp(` (?:يوم )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${ANY_MONTH})(?: (20\\d\\d))?(?= )`), (g) => { const d = pastDay(+g[1], monthIndex(g[2]), g[3]); return { from: d, to: d }; });
  take(new RegExp(`(?<= |[وفبل]|ال)(?:شهر )?(${ANY_MONTH})(?: (20\\d\\d))?(?= )`), (g) => pastMonth(monthIndex(g[1]), g[2]));
  take(/ (?:ب|ل|و|في )?شهر (1[0-2]|[1-9])(?= )/, (g) => pastMonth(+g[1] - 1));

  // "the month before it": worked out from the period before, see understand()
  take(/ [وفبل]?(?:ال)?(شهر|اسبوع) (?:اللي|الي|يلي) (?:قبله|قبلو|قبليه|قبل)(?= )| (?:the )?(month|week) before(?: that)?(?= )/, (g) => (/(شهر|month)/.test(g[0]) ? monthOf(y, m - 1) : { from: shift(weekStart, -7), to: shift(weekStart, -1) }), (g) => (/(شهر|month)/.test(g[0]) ? 'month' : 'week'));
  take(new RegExp(` [وفبل]{0,2}ا?ل?(?:شهر) ${GONE}(?= )| (?:last|previous|past) month(?= )`), () => monthOf(y, m - 1));
  take(new RegExp(` [وفبل]{0,2}ا?ل?(?:اسبوع) ${GONE}(?= )| (?:last|previous) week(?= )`), () => ({ from: shift(weekStart, -7), to: shift(weekStart, -1) }));
  take(new RegExp(` [وفبل]{0,2}ا?ل?(?:سنه|عام) ${GONE}(?= )| last year(?= )`), () => ({ from: iso(y - 1, 0, 1), to: iso(y - 1, 11, 31) }));

  take(/ [وفبل]?(?:اخر|لاخر|last|past) (\d{1,3}) (يوم|ايام|day|days|اسبوع|اسابيع|week|weeks|شهر|شهور|اشهر|month|months)(?= )/, (g) => {
    const unit = /^(يوم|ايام|day)/.test(g[2]) ? 1 : /^(اس|week)/.test(g[2]) ? 7 : 30;
    return { from: shift(today, -(Math.min(+g[1] * unit, 366) - 1)), to: today };
  });
  take(/ [وفبل]?(?:اخر|لاخر) (يومين|اسبوعين|شهرين)(?= )/, (g) => ({ from: shift(today, -(COUNT[g[1]] - 1)), to: today }));
  take(/ [وفبل]?(?:اخر|لاخر) (اسبوع|شهر|سنه)(?= )| (?:past|last) (?:seven days)(?= )/, (g) => ({ from: shift(today, g[1] === 'شهر' ? -29 : g[1] === 'سنه' ? -364 : -6), to: today }));

  take(new RegExp(` [وفبل]{0,2}(?:ال)?شهر ${NOW}(?= )| (?:هذا|هاد|هاي|هالشهر|هاذا) ?(?:ال)?شهر(?= )| [وفبل]?هالشهر(?= )| this month(?= )| month to date(?= )| (?:من )?(?:اول|بدايه) الشهر(?= )`), () => ({ from: iso(y, m, 1), to: today }));
  take(new RegExp(` [وفبل]{0,2}(?:ال)?اسبوع ${NOW}(?= )| (?:هذا|هاد|هاذا) (?:ال)?اسبوع(?= )| [وفبل]?هالاسبوع(?= )| this week(?= )`), () => ({ from: weekStart, to: today }));
  take(new RegExp(` [وفبل]{0,2}(?:ال)?(?:سنه|عام) ${NOW}(?= )| (?:هذه|هذي|هاي|هذا) (?:ال)?(?:سنه|عام)(?= )| [وفبل]?هالسنه(?= )| this year(?= )| (?:من )?(?:اول|بدايه) السنه(?= )`), () => ({ from: iso(y, 0, 1), to: today }));
  take(/ [وفبل]?(?:امس|امبارح|مبارح|البارح|البارحه|yesterday)(?= )/, () => ({ from: shift(today, -1), to: shift(today, -1) }));
  take(/ [وفبل]?(?:النهارده|النهاردا|انهارده|اليوم|الليله|today)(?= )/, () => ({ from: today, to: today }));
  take(/ (?:من (?:ال)?(?:اول|بدايه)(?! (?:ال)?(?:شهر|سنه|اسبوع))|من ساعه ما (?:بدانا|اشتغلنا)|كل الفتره|طول الفتره|all time|so far|since (?:the )?(?:start|beginning))(?= )/, () => ({ from: shift(today, -365), to: today }));
  return { found: out.sort((a, b) => a.at - b.at), rest: text.replace(/\|/g, ' ').trim() };
}

/** What a period is compared with: the same days a month / week earlier for "this month" / "this week", else the same length right before. */
export function previousPeriod(p: Period, today: string): Period {
  const [y, m] = [+p.from.slice(0, 4), +p.from.slice(5, 7) - 1];
  if (isWholeMonth(p)) return monthOf(y, m - 1);
  if (p.from.endsWith('-01') && p.to === today && spanDays(p) <= 31) {
    const last = monthOf(y, m - 1).to;
    const same = iso(y, m - 1, +p.to.slice(8, 10));
    return { from: iso(y, m - 1, 1), to: same.slice(0, 7) === last.slice(0, 7) ? same : last };
  }
  // this week so far (Monday to today) -> Monday to the same weekday
  if (at(p.from).getUTCDay() === 1 && p.to === today && spanDays(p) < 7) return { from: shift(p.from, -7), to: shift(p.to, -7) };
  return { from: shift(p.from, -spanDays(p)), to: shift(p.from, -1) };
}

// ───────────────────────── question -> query ─────────────────────────

const UNSURE = 0.3;
const MARGIN = 0.02;
const SURE = 0.55;
const CLEAR = 0.18;

// words that say nothing by themselves: "what about September?" is only a period
const FILLER = new Set('و في عن من ايه ايش وش شو شنو كم كام طب طيب زين كيف ازاي كان كانت صار عندي لي ل ب what about how and in the of for ok okay is was'.split(' '));
const TOPICS: Kind[] = ['approvals', 'profit', 'tasks', 'projects', 'messages', 'files', 'invoices', 'contract', 'campaigns', 'upcoming', 'comments', 'posts', 'requests', 'target', 'work', 'services', 'manager', 'news'];
// asking a price is about the menu, whatever the thing is
const PRICE = /(^| )(سعر|اسعار|هيكلفني|price|pricing)( |$)/;
const LISTS: Kind[] = ['requests', 'tasks', 'projects', 'campaigns', 'work', 'comments', 'files', 'posts', 'invoices', 'upcoming', 'approvals', 'messages', 'profit'];
export const NUMBER_KINDS: Kind[] = ['metric', 'rank', 'overview', 'why', 'advice', 'target'];
const STOP = new Set('اللي الي يلي هل هو هي هم انا انت احنا نحن هذا هذه هذي هاي ده دي دا دول كان كانت يكون عن علي الي مع بين بعد قبل كل بعض اي فين وين امتي امتا متي ايمتي ليه ليش كيف ازاي شلون مين منو كام كم قديش شكد ايه ايش وش شو شنو ماذا حاجه حاجات شي اشيا عايز عاوز ابي ابغي بدي اريد قولي قول وريني عطني اعطني هات ممكن لو سمحت لسه خلاص بس كده كدا يعني طب طيب بتاع بتاعي بتاعتي بتاعنا حقي حقتي تبع تبعي عندي عندنا عندكم معاكم منكم لكم ليكم لي لنا فيه فيها الان الحين دلوقتي هلا اليوم امس بكره امبارح شهر الشهر اسبوع الاسبوع سنه السنه يوم الجاي الماضي the and for you your our are was were has have had did does will can could would what when where which who how why with from about this that these those there any all some please show tell give get got month week year day today yesterday last next status ready done late حاله جاهز جاهزه خلص خلصت هتخلص يخلص بيخلص هيخلص تخلص متاخر متاخره وصل وصلت هتجيلي هيجي تيجي هتيجي يجي صار حصل عمل عامل'.split(' '));

const ADVICE = /(نعمل|اعمل|اسوي|نسوي) (ايه|ايش|شو) (عشان|علشان|لحتي)|(ايش|وش|شو) (نسوي|اسوي|اعمل|نعمل) (عشان|علشان|لحتي)|how (do|can|should) (we|i) (sell|get more|increase|improve|grow)|(ازود|نزود|ارفع|نرفع|ازيد) .*ولا |(نصايح|افكار|اقتراحات)(كم|ك)( |$)/;
/** sentences that say plainly what they ask for, whatever else their words may mean; the first that fits wins */
const PLAINLY: Array<[Kind, RegExp, Dimension?]> = [
  ['services', /^(كم|بكم|بكام|كام|سعر|تكلفه|bkam)( [^ ]+)? .*(تصميم|تصوير|متجر|موقع|سوشيال|سيو|موشن|لوجو|هويه).* (عندكم|عندكو|معاكم)$|^(how much (is|for)|(what does it|does it) cost for|price (of|for)) (a |an )?(new )?(website|product|logo|photo|seo|email|store|design|video|social)/],
  ['rank', /(افضل|احسن|اقوي|اقوا|اقوه|اضعف|اسوا|اوحش|انهي) (ال)?اعلان( |$)/, 'creative'],
  ['overview', /حملات (ماشيه ازاي|عامله ايه|كيف ماشيه)|(وش|ايش|شو|ايه) اخبار (عن )?(ال)?(حملات|حملاتي|اعلانات|اعلاناتي)/],
  ['advice', /(عشان|علشان|لحتي) (ال)?(نتايج|مبيعات|طلبات)( |$)/],
  ['profit', /(كسبت|كسبنا|بكسب|بنكسب) (كام|كم)/],
  ['campaigns', /(انهي|اي|كام|كم|وش|ايش|شو|ايه) (ال)?حملات? (ال)?(شغال|موقف|متوقف|واقف)/],
  ['contract', /when can i renew|(ال)?عقد[^ ]* .*(فاضل|باقي|متبقي)/],
  ['messages', /(manager|team|you|anyone) (text|message|messaged|write|wrote)( to)? me/],
  ['campaigns', /(ال)?حمله (بتاعتي|حقتي|ديالي)?.*(ماشيه|شغاله|واقفه|وقفت)|(which|what) (ads|campaigns) are (on|live|running|active)/],
  ['approvals', /(محتاج|مستني)[^ ]* راي/],
  ['advice', /(اركز|نركز) (علي|في)|focus on/],
  ['rank', /what (sells|sold) (the )?(most|best)/, 'product'],
  ['comments', /(تعديل|تعديلات|ملاحظات|عدلت)[^ ]* .*(طلبته|طلبتها|قلت)/],
  ['requests', /(طلبته|طلبتها|i asked for|i requested)( |$)/],
  ['upcoming', /what goes live/],
  ['requests', /طلب .*(وين|فين) (وصل|صار)|طلب[^ ]* .*وصل ل?(وين|فين)/],
  ['advice', /in my place|if you were me|لو مكاني/],
  ['rank', /which ad (should|did|is|was)/, 'creative'],
  ['comments', /عدلت(و|وا|وه) (اللي|الي|ال)/],
  ['news', /anything new|any news/],
  ['posts', /(افضل|احسن|اعلي|اكتر) (ريل|بوست|منشور)( |$)/],
  ['requests', /بعتلكم طلب|طلباتي|طلبات (بتاعتي|ديالي)|(اللي|الي) طلبته .*لسه/],
  ['comments', /(have you|did you) (done|do|apply|see|fix) my (comments|edits|notes|revisions|feedback)/],
  ['manager', /(عايز|ابي|ابغي|محتاج|بدي)[^ ]* (اكلم|اتكلم مع|اتواصل مع) (حد|احد|شخص|ال?مدير|مدير)/],
  ['metric', /how much (money )?(came|did we (make|earn))|دخل(نا|لنا|لي)? (كام|كم|قد ايه)/],
  ['metric', /(واحد|حد|شخص|زاير|زوار) (زار|دخل)( |$).*(موقع|متجر)|(visited|visitors to) (the |my )?(site|website|store)/],
  ['rank', /(محافظه|مدينه|منطقه|city|region|area) .*(بتطلب|تطلب|بتشتري|تشتري|طلب|buys?|orders?)/],
  ['target', /(make|hit|reach) (our|the|my) (number|target|goal)/],
  ['approvals', /بانتظاري|(ل|في) انتظاري|sign off|اوافق علي|موافقتي/],
  ['upcoming', /(ايه|ايش|وش|شو) (اللي|الي)? ?(نازل|هينزل|بينزل|هيتنشر)|(next|upcoming) post/],
  ['invoices', /(مبلغ|فلوس|دفعه) (ال)?(مطلوب|مطلوبه|مستحق|مستحقه)( |$)|(ادفع|الدفع|دفعه جايه) .*(امتي|متي)|(امتي|متي) (ادفع|الدفع)|ابعت (ال)?فلوس/],
  ['manager', /(حد|احد) (يرد|يكلمني|يتواصل)|(speak|talk) to (a |an )?(human|person|someone|real)/],
  ['work', /you.?ve (worked|done|made|been working)|you (have )?worked on|(اشتغلتوا|اشتغلتو|شتغلتوا) (في|علي)? ?(ايه|ايش|شو)/],
  ['services', /^(do you (do|make|offer)|بتعملوا|عندكم خدمه|تسوون) .*(how much|price|بكام|بكم)/],
  ['files', /(ملف|ملفات) (ال)?(شعار|لوجو|هويه|تصاميم|براند)/],
];
const POLITE = /^(can you (please )?tell me|could you tell me|do you know|quick question|please|hi|hey|hello|لو سمحت|لو سمحتو|لو سمحتوا|من فضلك|معلش|ممكن اعرف|ممكن تقولي|ممكن تقول لي|ابي اعرف|ابغي اعرف|عايز اعرف|حابب اعرف|بدي اعرف|بالله|يا جماعه|ممكن) (?!(there|team|تعمل|تساعدني|تجاوب|help)( |$))(?=\S+ \S)/;
/** The question without its polite opening, and with names of two words as one. */
export function tidy(text: string): string {
  let s = text.replace(/سناب شات/g, 'سنابشات').replace(/snap chat/g, 'snapchat').replace(/تيك توك/g, 'تيكتوك');
  for (let i = 0; i < 3; i++) s = s.replace(POLITE, '');
  return s;
}

/** The world outside the account: better to say it is not ours to answer than to answer something else. */
export const OUTSIDE = /(^| )(ال)?(طقس|جو|جوي|دوري|ماتش|مباراه|مباريات|كوره|دولار|يورو|ذهب|دهب|ايفون|بيتكوين|نكته|حكايه|قصه|وصفه|طبخه|كيكه|مطعم|فندق|فيلم|كتاب|سياره|موبايل|سكان|عاصمه|مواعيد (ال)?صلاه|رئيس (ال)?(جمهوريه|امريكا|مصر)|ترجم|ترجملي|عمرك|weather|restaurant|hotel|movie|jokes?|poem|recipe|bitcoin|capital of|homework|pizza|بيتزا|youtube|يوتيوب|واجب|رياضيات|احجزلي|احجز لي|طياره|translate|football|match|president)( |$)|(عندك|عمرك) (كام|كم) سنه|اكتبلي (ايميل|رساله|قصه|كود)|(tell|write) me a /;

/** `last` is the query of the question before, so "and last month?" or "and sales?" continue it. */
export function understand(typed: string, today: string, last?: Query | null): Query {
  const question = fromFranco(typed);
  const text = tidy(normalize(question).slice(0, 500));
  const arabic = (question.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (question.match(/[a-z]/gi) ?? []).length;
  const language: Query['language'] = arabic > 0 && arabic * 2 >= latin ? 'ar' : latin ? 'en' : last?.language ?? 'ar';
  const c = conceptsOf(text);
  const has = (...k: Concept[]) => k.some((x) => c.has(x));

  // ── when ──
  const { found, rest } = periodsIn(text, today);
  if (found.length === 1 && found[0].before && last) {
    const unit = found[0].before;
    const [ly, lm] = [+last.period.from.slice(0, 4), +last.period.from.slice(5, 7) - 1];
    found[0].period = unit === 'month' ? monthOf(ly, lm - 1) : { from: shift(last.period.from, -7), to: shift(last.period.from, -1) };
  }
  const month: Period = { from: `${today.slice(0, 8)}01`, to: today };
  let period = found[0]?.period ?? null;
  let compare: Period | null = null;
  if (found.length > 1) {
    const [a, b] = [found[0].period, found[1].period];
    [period, compare] = a.from >= b.from ? [a, b] : [b, a];
    // "this month or last month?": the month so far against the same days of the month before
    const same = previousPeriod(period, today);
    if (period.to === today && same.from === compare.from && isWholeMonth(compare)) compare = same;
  }

  // ── what ──
  const metrics = METRICS.filter((k) => c.has(`m:${k}`));
  if (has('m:cpc', 'm:ctr')) drop(metrics, 'clicks');
  if (has('m:cpa', 'm:cpc', 'm:aov', 'm:roas')) drop(metrics, 'spend');
  if (has('m:cpa')) drop(metrics, 'results', 'orders');
  if (has('m:aov')) drop(metrics, 'orders');
  if (c.has('paid') && c.has('ads') && !metrics.length) metrics.push('spend');
  let dimension: Dimension | null = DIMENSIONS.find((d) => c.has(`d:${d}`)) ?? null;
  const platform = PLATFORMS.find((p) => c.has(`p:${p}`)) ?? null;
  const twoPlatforms = PLATFORMS.filter((p) => c.has(`p:${p}`)).length > 1;
  if (twoPlatforms) dimension = 'platform';
  const ranks = has('best', 'worst');
  const compares = !!compare || (has('compare') && !twoPlatforms);

  if (!metrics.length && platform && !twoPlatforms && !dimension && /(^| )(how much|كم|كام|قديش|شكد|بكام)( |$)/.test(text)) metrics.push('spend');

  const when = /(^| )[وفبل]?(امتي|امتا|متي|ايمتي|ايمتا|وقتيش|وقتاش|when|موعد|ميعاد|deadline|eta)( |$)|how long|كم يوم|كام يوم|what (date|day|time)/.test(text);
  const state: State | null = /متاخر|اتاخر|تاخير|تاخر|late|overdue|delay/.test(text) ? 'late'
    : /(^| )(ال)?(اخر|احدث|latest|last) (?!(\d|يومين|اسبوع|شهر|سنه|month|week|year))/.test(text) ? 'last'
      : /(^| )[وف]?لس[هاع]( |$)|باقي|فاضل|مفتوح|مخلصش|ما خلص|غير مدفوع|شغال|جاري|open|pending|remaining|unpaid|running|active|not (done|paid)/.test(text) ? 'open'
        : /خلصت|اللي خلص|انتهت|مكتمل|منجز|مدفوع|دفعت|دفعنا|completed|finished|paid|اتسلم|سلمت/.test(text) ? 'done' : null;
  const about = rest.split(/\s+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !variants(w).some((v) => STOP.has(v))).slice(0, 12);

  let kind: Kind = 'unknown';
  if (has('m:followers', 'm:results') && /جديد|new/.test(text)) c.delete('news');
  if (/(did you|you) (make|deliver|do)|عملت[وم]|سويت[وم]|سلمت[وم]|خلصت[وم]/.test(text) && !/كومنت|تعديل|edits/.test(text)) for (const k of ['posts', 'upcoming'] as const) c.delete(k);
  if (/(خطه|جدول) (ال)?(محتوي|نشر|بوستات)/.test(text)) c.delete('posts');
  const topic = TOPICS.find((k) => c.has(k as Concept));
  if (has('why')) kind = 'why';
  else if (has('advice') && ADVICE.test(text)) kind = 'advice';
  else if (c.has('services') && PRICE.test(text) && !metrics.some((m) => ['cpa', 'cpc'].includes(m))) kind = 'services';
  else if (topic === 'requests' && (when || /طلبت|طلبنا|طالب|بعت[^ ]* (ل|لل)|asked|requested/.test(text))) kind = 'requests';
  else if (topic && !(topic === 'work' && (metrics.length || ranks)) && !(topic === 'manager' && (metrics.length || dimension))
    && !((topic === 'requests' || topic === 'upcoming' || topic === 'services') && (metrics.length || dimension))
    && !(topic === 'target' && metrics.length > 0 && !metrics.includes('sales') && !metrics.includes('reach'))) kind = topic;
  else if (c.has('paid') && !metrics.length && !c.has('ads')) kind = 'invoices';
  else if (has('advice')) kind = 'advice';
  else if (dimension && (ranks || twoPlatforms || !metrics.length || has('each') || dimension === 'day')) kind = 'rank';
  else if (metrics.length) kind = dimension && !platform ? 'rank' : 'metric';
  else if (ranks && (has('ads') || platform)) { kind = 'rank'; dimension = has('ads') ? 'creative' : 'campaign'; }
  else if (ranks && has('store')) { kind = 'rank'; dimension = 'product'; }
  else if (has('overview', 'ads', 'store') || platform || compares) kind = 'overview';
  else if (has('thanks')) kind = 'thanks';
  else if (has('help')) kind = 'help';
  else if (has('greeting')) kind = 'greeting';
  else if (period && rest.split(/\s+/).every((w) => !w || FILLER.has(w))) kind = 'overview';

  const plain = PLAINLY.find(([, re]) => re.test(text));
  if (plain && kind !== 'why') { kind = plain[0]; dimension = plain[2] ?? dimension; }

  // the words above say what it is about; the examples settle what they leave open or read differently
  const seen = guess(text);
  if (kind === 'help' && has('thanks')) kind = 'thanks';
  if (OUTSIDE.test(text)) kind = 'unknown';
  else if (/(^| )(ال)?(منافس|منافسين|منافسيني|competitors?|other clients?|عملا تانيين|عملاكم)/.test(text)) kind = 'unknown';
  else if (plain) { /* said plainly */ }
  // a number asked for by its name is not something else that looks like it
  else if (kind === 'metric' && (platform || /(^| )(كم|كام|قديش|شحال|قداش|how (much|many))( |$)/.test(text)) && !['services', 'invoices', 'unknown'].includes(seen.best.kind)) { /* as read */ }
  else if (kind === 'unknown' ? seen.best.score >= UNSURE && seen.best.score - seen.best.runnerUp >= MARGIN : !['metric', 'overview'].includes(seen.best.kind) && seen.best.score >= SURE && seen.best.score - seen.scoreOf(kind) >= CLEAR) {
    kind = seen.best.kind;
    if (kind === 'metric' && !metrics.length) kind = 'overview';
    if (kind === 'rank' && !dimension) dimension = has('store') ? 'product' : 'campaign';
  }

  // "when is the store ready?" is never about figures
  if (when && kind === 'overview' && !found.length) kind = has('store') ? 'projects' : 'requests';

  let q: Query = {
    kind, metrics, dimension: kind === 'rank' || kind === 'advice' ? dimension : null, worst: has('worst') && !has('best'), platform: twoPlatforms ? null : platform,
    period: period ?? month, compare, periodGiven: !!period, language, when, state, about,
  };

  // ── a follow-up: keep what the new question leaves out ──
  const short = text.split(' ').length <= 7;
  const opener = /^(و|طب|طيب|زين|اوكي|ok|okay|and|what about|how about)/.test(text);
  const numbers = (k: Kind) => ['metric', 'rank', 'overview', 'why', 'advice'].includes(k);
  // "and the late ones?", "when?" after a list or a thing: same list, new filter
  if (last && short && !numbers(last.kind) && LISTS.includes(last.kind) && !topic && !metrics.length && !dimension && (opener || text.split(' ').length <= 3) && (when || state || found.length > 0) && (kind === 'unknown' || kind === last.kind || seen.best.score < SURE)) return { ...last, language, when, state: state ?? last.state, period: period ?? last.period, periodGiven: !!period || last.periodGiven };
  if (last && short && numbers(last.kind)) {
    const onlyWhen = (found.length > 0 || compares) && !metrics.length && !dimension && !topic && !has('overview', 'why', 'advice', 'ads', 'store', 'paid') && !ranks;
    if (onlyWhen) q = { ...last, period: period ?? last.period, compare, platform: platform ?? last.platform, language };
    // "best platform?" then "compare it to last month": a comparison is about the totals
    if (onlyWhen && compares && last.kind === 'rank') q = { ...q, kind: 'overview', dimension: null, worst: false };
    else if (!onlyWhen && platform && !metrics.length && !dimension && !topic && opener) q = { ...last, platform, kind: last.kind === 'rank' && last.dimension === 'platform' ? 'overview' : last.kind, dimension: last.dimension === 'platform' ? null : last.dimension, language, period: period ?? last.period, compare };
    else if (!onlyWhen && ranks && !dimension && !metrics.length && !topic && !has('ads', 'store') && last.dimension) q = { ...last, kind: 'rank', worst: q.worst, language };
    else if (!onlyWhen && numbers(q.kind) && !period && last.periodGiven && (opener || (text.split(' ').length <= 3 && !metrics.includes('followers')))) q = { ...q, period: last.period, periodGiven: true };
  }
  if ((compares || q.kind === 'why') && !q.compare) q.compare = previousPeriod(q.period, today);
  return q;
}

function drop<T>(list: T[], ...values: T[]) {
  for (const v of values) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); }
}
