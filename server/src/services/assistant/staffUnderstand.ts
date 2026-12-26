/** What someone on the team is asking OG Agent about: a topic, whose (a person, a client), which state and when. */
import { dayKey } from '../../lib/dates';
import { ENGLISH, fromFranco, isEveryday, soundsLike } from './franco';
import { trained } from './learn';
import { STAFF_EXAMPLES } from './staffExamples';
import { nearlySame, normalize, stem, understand, WORD_CONCEPTS, type Period, type Query, OUTSIDE, tidy, WORDS_KNOWN } from './understand';

export const TOPICS = ['briefing', 'mine', 'tasks', 'workload', 'team', 'attendance', 'leave', 'staffreq', 'approvals', 'requests', 'projects', 'campaigns', 'figures', 'invoices', 'contracts', 'expenses', 'profit', 'clients', 'client', 'leads', 'meetings', 'complaints', 'time', 'content', 'orders', 'messages', 'notes', 'files', 'news', 'work', 'report', 'onboarding', 'services', 'greeting', 'thanks', 'help', 'unknown'] as const;
export type Topic = (typeof TOPICS)[number];
export interface Entity { id: string; name: string; more?: string; /** no longer a client: second to one who is */ old?: boolean }
export interface StaffQuery {
  topic: Topic;
  q: Query;
  clientId: string | null;
  personId: string | null;
  /** more than one person or client has that name */
  between: Entity[];
  /** one row per ... */
  by: 'person' | 'client' | null;
  /** the days asked about for things that are due: may be in the future */
  due: Period | null;
  text: string;
}
export interface Last { topic: Topic; q: Query; clientId: string | null; personId: string | null; by: StaffQuery['by']; due: Period | null }

const guess = trained(STAFF_EXAMPLES);

// read in this order: the first that fits wins, the examples settle the rest. Written the normalised way (ه for ة, ي for ى, no hamza).
/** "اعملي ريبورت عن اللي تم ...", "what was done for ...": the work done in a period, as a report */
const REPORT = /(^| )(ال)?(ريبورت|ريبورتات|تقرير|تقارير|reports?|riport)( |$)/;
const DONE = /(^| )(اللي|الي|يلي|ما) (تم|اتعمل|اتنفذ|انجز|اتنجز|خلصناه|عملناه|انعمل|صار)( |$)|(^| )(ايه|ايش|وش|شو|اي) (تم|اتعمل|اتنفذ|انجزنا|سوينا|عملنا)( |$)|(what|everything) (was|has been|got|is|have we|did we|we) (done|did|do)( |$)|work done/;
const RULES: Array<[Topic, RegExp]> = [
  ['leads', /(^| )(ال)?(ليد|ليدز|leads?)( |$)/],
  ['tasks', /(يتسلم|يخلص|نسلمه) (ال)?(نهارده|يوم|بكره)|(^| )(وش|شو|ايش|ايه) (عنده|عندها)( |$)/],
  ['workload', /مزنوق في (ال)?شغل/],
  ['clients', /مع مين من (ال)?اك[ا]?ونت/],
  ['approvals', /(عميل|عملا) .*(اعتمد|وافق|رد)[^ ]*( |$).*(ش$|لسه)|لسه (ال)?(عميل|عملا) (ما )?(اعتمد|وافق)/],
  ['briefing', /^ملخص( سريع)?$|(look at|start with|do) first( |$)/],
  ['time', /how much time|كم وقت|(كام|كم) (ساعه|ساعات)/],
  ['invoices', /فلوس (متاخره|باقيه|معلقه)|فلوس .*عند (ال)?عم/],
  ['clients', /who (is|s) (responsible|in charge)/],
  ['workload', /^(ادي|اديها|اديله|اعطي|نعطي|ندي) .*(ل|علي)?(مين|من)$|(تاسك|مهمه|شغل)[^ ]* (دي|ده|دا|هاي|هذي|جديد|جديده)? ?(ل|علي)?(مين|من)$|(who|anyone) can (take|handle|do)|(اقل|اكتر|اكثر) (واحد|حد|شخص) (عليه|عنده) (شغل|ضغط)/],
  ['attendance', /^(وصل|وصلت|جه|جت|حضر|حضرت|مشي|مشيت)( |$).*(ولا|لسه|$)/],
  ['leave', /(who.?s|who is|anyone) off( |$)|راجع[^ ]* من (ال)?اجازه/],
  ['invoices', /نحصل (منه|منهم|من)|(paid|pay) (us|yet)|(سدد|دفع)[^ ]* ولا/],
  ['expenses', /(we|did we) spend on (tools|software|office|salaries|subscriptions)/],
  ['requests', /(عايز|عاوز|محتاج|طالب|طلب)(ه|ة|ين|وا|و|ت)? (ايه|ايش|شو|وش)|ask(ed)? us( |$)/],
  ['content', /(ننزل|هننزل|بننزل|نازل|هينزل) (ايه|ايش|شو|وش)|(going|goes) (out|live)/],
  ['messages', /(حد|احد) (من (ال)?عملا )?(كتب|بعت|رد)( |$)|(كتب|بعت)[^ ]* (حد|احد)/],
  ['staffreq', /who asked for (staff|advance|a raise|an advance)/],
  ['services', /(^| )(بكام|بكم|سعر|اسعار)( |$).*(تصميم|تصوير|سوشيال|موشن|موقع|لوجو)/],
  ['workload', /(most|least) work/],
  ['team', /(list|who are) (the |our )?(designers|media buyers|account managers|employees|developers|editors)/],
  ['projects', /^(ال)?مشروع |^(ال)?مشاريع /],
  ['onboarding', /تهيي?ه|(تجهيز|يتجهز|التجهيز)/],
  ['profit', /(شركه|وكاله) (كسبانه|رابحه|خسرانه|خاسره|بتكسب|تكسب|بتخسر)|(نسبه|هامش) (ال)?رب|made? (any )?(money|profit)|make money/],
  ['invoices', /(اتحصل|حصلنا|تحصل) (كام|كم)/],
  ['requests', /(عايزين|عاوزين|محتاجين|طالبين|طلبوا|طلبو|طلبت) (ايه|ايش|شو|وش)|(ask|asked|asking) for(?! (a |some )?(changes?|edits?|raise|an advance))|(did|does) .*(want|request)( |$)/],
  ['time', /(قضي|قضت) وقت/],
  ['work', /(بعتنا|سلمنا|عملنا) (ايه|ايش|شو)|(تصميم|شغل|فيديو) (بعتناه|سلمناه)/],
  ['leads', /(نسبه|معدل|تحويل|rate|conversion).*(ليد|lead)|(ليد|lead).*(conversion|rate)/],
  ['content', /مواعيد (ال)?(نشر|بوست|محتوي)|جدول (ال)?(نشر|محتوي)/],
  ['briefing', /(ال)?(عاجل|مستعجل|مهم) (ال)?(يوم|نهارده)$|(ايه|ايش|وش|شو) (ال)?(عاجل|مهم|مستعجل|صاير)( |$)|(ال)?شغل (عامل ايه|ماشي ازاي|كيف)|we focus on|overview of the agency|(وش|ايش|شو) (صاير|في اليوم)|تقرير (ال)?(يوم|يومي|صباح)|daily report|what happened|ايه اللي حصل|وش صار|ايش صار|شو صار|محتاج[^ ]* (متابعه|اهتمام)|يحتاج[^ ]* (متابعه|اهتمام)|اتابع مين|follow up|مستجدات|(ازاي|كيف|ايه اخبار|اخبار) (ال)?(شغل|وكاله|شركه|فريق)( |$)/],
  ['meetings', /مواعيد|ميتنج|ميتينج|ميتنق|اجتماع|مكالم|حجوز|حجز|meeting|no ?shows?|محضرش|calls? (today|tomorrow|booked)|(upcoming|next) calls?/],
  ['complaints', /شكو[يه]|شكاو|اشتك|complain/],
  ['staffreq', /زياده (في )?(ال)?(مرتب|راتب)|طلب[^ ]* (من )?(ال)?(موظف|فريق|تيم)|طلب زياده|(ياجل|تاجيل) (ال)?تاسك|سلف|زياده (في )?(ال)?(مرتب|راتب)|طلب[^ ]* (ال)?(موظف|فريق|تيم|تاجيل|معدات|زياده)|staff request|advance request|raise|postpone/],
  ['tasks', /(اتاخر|متاخر|تاخير)[^ ]* (في|عن) (ال)?(تسليم|شغل|مواعيد)/],
  ['leave', /anyone off|مستاذن|استاذن|(^| )(ال|ل|ب)?اجاز|vacation|on leave|leave (request|balance)|leaves?( this| next|$)|day off|(is|are) off( |$)|مسافر/],
  ['attendance', /حضور|حاضر|حضر|غايب|غياب|بصم|شيك ?ان|check(ed)? ?(in|out)|attendance|absent|دوام|انصراف|(^| )(ما )?سجل[^ ]* (ال)?(حضور|دخول)|(^| )(هل|is) .*(موجود|موجوده|here|in today)( |$)|(^| )(موجود|موجوده)( دلوقتي| النهارده| اليوم| الحين)?$|(مين|من|who|حد)( .*)? (موجود|مجاش|جه|جت|اتاخر|بيتاخر|online)( |$)|(مين|who)( .*)? (متاخر|late).*(النهارده|اليوم|today|morning)|(came|come|comes) (in )?late|(was|were) late( |$)|(^| )present( |$)|did not come|(مين|من) تاخر|(^| )وصل (امبارح|امس|النهارده|اليوم)|(جه|جا|جت|جات|وصل|وصلت) (ال)?ساعه|in the office|في المكتب|من البيت|from home|working (now|right now)|who is in( |$)|(who|is)( .*)? in today|(اتاخر|جه|جت|وصل) .*(الساعه|كام مره|مرات)/],
  ['onboarding', /(كمل|كملوا|خلص|خلصوا|مرحله|ناقص)[^ ]* (في )?(ال)?(تجهيز|تهيئه)|onboard|اونبورد|اون بورد|تهيي?ه (ال)?عم|تجهيز (ال)?عم|بيتجهز/],
  ['orders', /(طلب|اوردر)[^ ]* (ال)?(خدم|منيو)|عربون|service orders?|deposit|(orders?|طلبات) (waiting|مستني)[^ ]* (for confirm|تاكيد)/],
  ['notes', /ملاحظات|ملاحظه|(^| )(ال)?نوتس?( |$)|internal notes?|(^| )notes?( |$)/],
  ['approvals', /(اعتمد|يعتمد)[^ ]* (ال)?عم|واقف[^ ]* عند (ال)?عم|رد[^ ]* علي (ال)?(تصميم|تصاميم|شغل)|موافق[هات]|وافق|اعتماد|approv|تعديلات|طلب[^ ]* تعديل|changes requested|asked for (a |some )?(changes?|edits?)|(رفض|رفضوا|رفضوه|رفضه|مرفوض|rejected)|(مستني|منتظر|waiting)[^ ]* (رد|for|علي) .*(عميل|client)/],
  ['workload', /who needs help|مين محتاج مساعده|يمسك عميل|(اكتر|اكثر) (واحد|حد) عليه|(مش|مو|ما) شغال[ه]? علي (حاجه|شي)|معندوش شغل|ما عنده شغل|nothing to do|(يستلم|يمسك|يقدر ياخد) (شغل|تاسك)|ضغط|مضغوط|(^| )فاضي|مشغول|busy|busiest|(is|are) free|workload|overload|capacity|حمل الشغل|توزيع الشغل|عنده وقت|(اديله|ياخد) شغل|more work/],
  ['time', /وقت (ال)?(فريق|تيم)|(اكتر|اكثر) وقت|(مين|من|who) (اشتغل|worked)|(^| )(ال)?ساعات|كام ساعه|كم ساعه|ساعاتي|hours|time (spent|logged|tracked)|tracked time|تايمر|timer|وقت الشغل/],
  ['messages', /رسال|رسايل|(^| )(ال)?شات( |$)|messages?|(^| )chat|waiting on us|(waiting|wait) for (an )?(answer|reply)|(last|latest) thing .* said|محادث|(مستني|waiting for)[^ ]* (رد|a reply)( |$)|كلمنا|مردناش|(قالوا|كتبوا|قالو|كتبو|بعتوا|بعتو) (ايه|ايش|شو)|unread(?! notif)|inbox|(العميل|client) (قال|بعت|كتب|said|say)|did .* say/],
  ['files', /(^| )(ال)?(ملف|ملفات)( |$)/],
  ['invoices', /(متاخر|late).*(دفع|pay)/],
  ['contracts', /عقد|عقود|contract|تجديد|renew/],
  ['invoices', /(^| )collect( |$)|فاتور|فواتير|invoice|مستحق|مديون|مدفعش|مدفعوش|ما ?سدد|سداد|سدد|فلوسنا|ما ?دفع|(باقي|فاضل)[^ ]* (لنا|لينا|ليا|عند)|فلوس[^ ]* (عند|علي) (ال)?عم|لم يدفع|عليه[م]? فلوس|(فلوس|كام|كم) (ل[ي]?نا|ليا) عند|دخل (علينا|لنا) (كام|كم|فلوس)|لينا كام|علينا كام|unpaid|owed?s?( |$)|has ?n.?t paid|not paid|(^| )(دفع|دفعوا|دفعت|pay|paid)( |$)|حصلنا|تحصيل|collected/],
  ['expenses', /(صرف|صرفت|دفعت) (ال)?(شركه|وكاله|مكتب)|(ال)?(شركه|وكاله) (صرفت|دفعت)|علي (ال)?(برامج|اشتراكات|سوفتوير|معدات|مكتب)( |$)|مصروف|مصاريف|expenses?|نفقات|رواتب|مرتبات|(^| )(ال)?ايجار|salar(y|ies)|(^| )rent( |$)|(software|سوفتوير)[^ ]*( costs?)?/],
  ['profit', /صافي|(ربح|ارباح|ايراد|ايرادات|دخل) (ال)?(شركه|وكاله)|ارباحنا|ايراداتنا|دخلنا|كسبنا|كسبانين|خسرنا|خسرانين|مربح|ربحي[هات]|هامش|profit|our revenue|margin|making money/],
  ['leads', /(^| )(ال|وال|لل|بال)?(ليد|ليدز|ليدات|lead|leads)( |$)|محتمل|الفورم|(^| )form( |$)|enquir|inquir/],
  ['news', /اشعار|notification|فاتني|did i miss|whats new|what is new|^(ايه|وش|شو|في) (ال)?جديد$/],
  ['content', /ننشر|publish|posting|محتوي|كونتنت|كونتينت|content|بوست|منشور|النشر|هينزل|هننشر|(^| )post(s|ing)?( |$)|calendar/],
  ['files', /(^| )(ال)?(ملف|ملفات|فايل|فايلات)( |$)|(^| )files?( |$)|لوجو|(^| )logo( |$)/],
  ['mine', /(^| )(ورايا|وراي|مطلوب مني|مهامي|تاسكاتي|شغلي)( |$)|المطلوب مني|(^| )(انا )?(عندي|عليا|علي) (ايه|ايش|شو|وش)|(ايه|ايش|شو|وش) (اللي )?(عندي|عليا|ورايا)|(وش|شو|ايش) علي( |$)|my (overdue |open |late )?(tasks?|day|work|plate)|(do|should) i (have|do|work)|اعمل ايه (دلوقتي|النهارده)|ابدا بايه/],
  ['tasks', /what (is |are )?(doing|working on)|(ايه|ايش|وش|شو) (بيعمل|بتعمل|يسوي|تسوي)( |$)|(شو|ايش|وش) علي[يا]?( |$)|(is|are) doing (today|now)|(بيعمل|بتعمل|يسوي|تسوي) (ايه|ايش|شو)|تاسك|تاسكات|مهمات|مهام|(^| )(ال)?مهمه|(^| )tasks?( |$)/],
  ['team', /(^| )(ال)?(موظف|موظفين)( |$)|employees|team members|on the team|مين في (ال)?(فريق|تيم)|(ال)?(فريق|تيم) (مين|كام)|(وريني|لسته) (ال)?(فريق|تيم)|(كام|كم|مين|list|who are|how many) (ال|the )?(people( |$)|مصمم|مصممين|مصور|مصورين|ديزاينر|ميديا باير|اكاونت مانجر|اكونت مانجر|account managers?|designers?|media buyers?|developers?|مطور|editors?|مونتير|محاسب)|بيعمل (فيديو|تصميم|محتوي)/],
  ['tasks', /تاسك|تاسكات|مهمه|مهمات|مهام|tasks?( |$)|(شغال|شغاله|بيشتغل|بتشتغل|working) (علي|on)|وراه|وراها|عليه ايه|عليها ايه|عنده ايه|عندها ايه|خلص ايه|خلصت ايه|عمل ايه|عملت ايه/],
  ['work', /سلمنا|اتسلم|اتبعت[^ ]* لل?عم|deliver(ed|y|ies)?|(كام|كم|how many) (ال)?(تصميم|فيديو|ريل|ريلز|designs?|videos?|reels?)|شغلنا/],
  ['projects', /مشروع|مشاريع|projects?( |$)/],
  ['requests', /طلب|requests?( |$)/],
  ['briefing', /ملخص|الاخبار|الدنيا|الوضع|وضع (ال)?(وكاله|شركه)|brief|summary|attention|urgent|انتباه|بيحصل|مشاكل|(agency|we) doing/],
  ['clients', /(^| )(ال|لل|ل|ب)?(عميل|عملا|عملاي|عملايا|عملاينا|اكاونتات)( |$)|clients?( |$)|(مين|who) (ماسك|مسوول عن|manages|handles)|اك[ا]?ونت مانجر|account manager/],
  ['tasks', /متاخر|ماخر|مقصر|مزنوق|مطلوب تسليم|(^| )(late|overdue|due)( |$)|تسليم|finish(ed)?|واقف|متعطل|blocked/],
];

// ───────────────────────── who ─────────────────────────

const NOT_NAMES = new Set('علي غير موثق موثوق مجهول معروف بدون لا'.split(' '));
const PLAIN = new Set('demo test co the and store shop brand group company llc fze for of شركه متجر براند موسسه مجموعه تجربه طلب فكره عطور محل و admin og form website عميل'.split(' '));
const nameWords = (s: string) => normalize(s).split(' ').filter((w) => w.length >= 2);
const bare = (w: string) => { const out = [w]; if (/^[\u0600-\u06FF]/.test(w)) for (const p of ['وال', 'بال', 'لل', 'ال', 'ل', 'ب', 'و', 'ف']) if (w.startsWith(p) && w.length - p.length >= 3) out.push(w.slice(p.length)); return out; };
const same = (asked: string, name: string) => asked === name || (asked.length >= 5 && name.length >= 5 && asked[0] === name[0] && nearlySame(asked, name)) || (!ENGLISH.has(asked) && !isEveryday(asked) && soundsLike(asked, name));

/** People or clients named in the text; the best match only, more than one when they tie. */
export function whoIn(text: string, list: Entity[], family = false): Entity[] {
  // «لما» that opens a question is "when", not the client Lamma
  const asked = text.replace(/^لما (?=[^ ]+ )/, '').split(' ').filter((w) => w.length >= 2);
  const pairs = asked.slice(1).map((w, i) => asked[i] + w);
  const scored = list.map((e) => {
    let score = 0;
    for (const [n, name] of [e.name, e.more ?? ''].entries()) {
      const words = nameWords(name);
      // a contact called "علي" is not every "على", and "غير موثق" is nobody's name
      const telling = words.filter((w) => !PLAIN.has(w) && w.length >= 3 && !(n && words.length < 3 && (NOT_NAMES.has(w) || isEveryday(w))));
      // "cloudhome" for Cloud Home, "drop gear" for DropGear
      const joined = words.join('');
      if (!n && joined.length >= 6 && (words.length > 1 ? asked : pairs).some((a) => bare(a).some((x) => x.length >= 6 && same(x, joined)))) score = Math.max(score, words.length + 0.1);
      const hit = telling.filter((w) => asked.some((a) => bare(a).some((x) => bare(w).some((y) => same(x, y)))));
      // the first name must be there (or most of the name); a word that names a topic needs the whole name
      const common = hit.every((w) => WORD_CONCEPTS.has(stem(w)));
      if (hit.length && (hit.includes(telling[0]) || hit.length / telling.length > 0.5) && (!common || hit.length === telling.length)) score = Math.max(score, hit.length + hit.length / telling.length / 10 - n * 0.5);
      else if (family && hit.length) score = Math.max(score, 0.5); // a family name alone
      else if (!telling.length && words.length && words.every((w) => asked.includes(w)) && words.length > 1) score = Math.max(score, 1);
    }
    return { e, score: score && e.old ? score - 0.3 : score };
  }).filter((s) => s.score > 0);
  const best = Math.max(0, ...scored.map((s) => s.score));
  return scored.filter((s) => s.score >= best - 0.06).map((s) => s.e);
}

// ───────────────────────── when (days to come) ─────────────────────────

const DAY = 86_400_000;
const add = (s: string, n: number) => dayKey(new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY));
function dueIn(text: string, today: string): Period | null {
  const t = ` ${text} `;
  const monday = add(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const month = (n: number): Period => { const [y, m] = [+today.slice(0, 4), +today.slice(5, 7) - 1 + n]; return { from: dayKey(new Date(Date.UTC(y, m, 1))), to: dayKey(new Date(Date.UTC(y, m + 1, 0))) }; };
  const next = '(?:الجاي|الجايه|الجي|القادم|القادمه|المقبل|اللي جاي|الياي)';
  if (/ بعد بكره | day after tomorrow /.test(t)) return { from: add(today, 2), to: add(today, 2) };
  if (/ [وبل]?(بكره|بكرا|باكر|غدا) | tomorrow /.test(t)) return { from: add(today, 1), to: add(today, 1) };
  if (new RegExp(` (?:ال)?اسبوع ${next} | next week `).test(t)) return { from: add(monday, 7), to: add(monday, 13) };
  if (new RegExp(` (?:ال)?شهر ${next} | next month `).test(t)) return month(1);
  const n = /(?:خلال|في|كمان|بعد|in|within|next) (\d{1,3}) (يوم|ايام|days?|اسابيع|weeks?|شهور|months?)/.exec(t);
  if (n) return { from: today, to: add(today, +n[1] * (/اسا|week/.test(n[2]) ? 7 : /شه|month/.test(n[2]) ? 30 : 1)) };
  if (/ (النهارده|اليوم|الليله|today|tonight) /.test(t)) return { from: today, to: today };
  if (/ (الاسبوع (ده|دا|هذا)|هالاسبوع|هذا الاسبوع|this week) /.test(t)) return { from: monday, to: add(monday, 6) };
  if (/ (الشهر (ده|دا|هذا)|هالشهر|هذا الشهر|this month) /.test(t)) return month(0);
  if (/ (قريب|قريبا|soon) /.test(t)) return { from: today, to: add(today, 30) };
  return null;
}

// ───────────────────────── question -> query ─────────────────────────

const ME = /(^| )(انا|عندي|عليا|ورايا|مني|بتاعي|بتاعتي|بتوعي|ليا|اجازاتي|اجازتي|ساعاتي|حضوري|تاسكاتي|مهامي|طلباتي|عملاي|عملايا|عملايي|my|mine|i|me)( |$)/;
const NUMBERS = new Set(['metric', 'rank', 'overview', 'why', 'advice', 'target']);
const OPEN = /^(و|طب|طيب|زين|اوكي|ok|okay|and|what about|how about)/;
const PRONOUN = /(عنده|عندها|عندهم|عليه|عليها|وراه|وراها|بتاعه|بتاعته|بتاعها|بتاعتها|بتاعهم|فواتيره|فواتيرهم|تاسكاته|تاسكاتها|حملاته|عقده|عقدهم|رقمه|رقمها|ايميله|مشاريعه|مبيعاته|صرفه|(^| )(his|her|their|them|him|they|he|she)( |$)|العميل ده|العميل دا|this client|that client)/;
const AD_WORDS = /اعلان|ادز|حمل|كامبين|ميتا|سناب|جوجل|قوقل|تيك|فيس|انستا|(^| )ads?( |$)|campaign|meta|google|tiktok|snap|منصه/;

let reportWords: Set<string> | null = null;
/** "a report on X": X, when it is no word that a report is asked for with. */
export function strangerIn(text: string): string | null {
  reportWords ??= new Set([...WORDS_KNOWN().flatMap((w) => normalize(w).split(' ')), ...normalize(STAFF_EXAMPLES.report!.replace(/\|/g, ' ')).split(' '), ...'شركه وكاله مكتب سيستم موقع social media سوشيال ميديا فريق تيم agency company office team كله كلها كل حد دا ده دي هذا هذه الان فقط full complete all everything everyone so far please'.split(' ')]);
  const known = (w: string) => bare(w).some((x) => reportWords!.has(x) || reportWords!.has(`ال${x}`) || isEveryday(x));
  const m = /(?<=^| )(?:عن|في|علي|مع|for|on|about|with) ((?:(?!(?:ال)?(?:شهر|اسبوع|سنه|يوم)|(?:this|last|in|for|on|عن|في|علي|مع) )[^ ]+(?: |$)){1,3})/g;
  for (const hit of text.matchAll(m)) { const words = hit[1].trim().split(' '); if (!known(words[0]) && !/^\d/.test(words[0]) && !['the', 'our', 'my', 'a'].includes(words[0])) return words.filter((w) => !known(w)).join(' '); }
  return null;
}

export function understandStaff(question: string, today: string, people: Entity[], clients: Entity[], last?: Last | null): StaffQuery {
  const arabised = fromFranco(question);
  const text = tidy(normalize(arabised).slice(0, 500));
  const persons = whoIn(text, people, true);
  let companies = whoIn(text, clients);
  // a company is looked for as typed too: turned into Arabic, "ofo2" could become another word
  if (!companies.length && !persons.length && arabised !== question) { const hit = whoIn(normalize(question).slice(0, 500), clients.map(({ id: cid, name, old }) => ({ id: cid, name, old }))); companies = clients.filter((c) => hit.some((h) => h.id === c.id)); }
  // the question without the names: "الأفق" must not read as "وافق", nor a client called "Content House" as content
  const names = [...persons, ...companies].flatMap((e) => nameWords(`${e.name} ${e.more ?? ''}`)).filter((n) => !PLAIN.has(n) && n.length >= 3);
  const joined = companies.map((e) => nameWords(e.name).join(''));
  const isName = (a: string) => bare(a).some((x) => names.some((n) => bare(n).some((y) => same(x, y))) || (x.length >= 6 && joined.some((j) => same(x, j))));
  const kept = text.split(' ').filter((a, i, l) => !isName(a) && !(PLAIN.has(a.replace(/^ل/, '')) && companies.length && i + 1 < l.length && isName(l[i + 1]))).join(' ');
  const q = understand(kept || text, today, last?.q);
  q.language = arabised === question && !/[\u0600-\u06FF]/.test(question) ? 'en' : 'ar';
  const seen = guess(kept || text);
  const metric = NUMBERS.has(q.kind) && (q.metrics.length > 0 || !!q.platform || (q.kind === 'rank' && !!q.dimension) || q.kind === 'why');
  const ads = AD_WORDS.test(text);

  // a name and nothing else ("Cloud Home" is not about who works from home)
  let topic: Topic = !kept && companies.length ? 'client' : (RULES.find(([, re]) => re.test(kept)) ?? RULES.find(([, re]) => re.test(text)))?.[0] ?? 'unknown';
  const strong = topic !== 'unknown' && !!kept;
  if (topic === 'expenses' && companies.length && /(^| )صرف( |$)/.test(kept)) topic = 'figures';
  if (topic === 'leads' && (companies.length || q.metrics.includes('cpa') || /حمل|كامبين|اعلان|campaign|(^| )ads?( |$)/.test(text))) topic = 'figures';
  if (['clients', 'client', 'unknown', 'tasks', 'work', 'invoices'].includes(topic) && !/فاتور|فواتير|invoice/.test(kept) && /(^| )(ال)?(مبيعات|صرف|نتايج|روس|ادا|اداء)( |$)|باع(وا|و|ت|ه)? ب?(كام|كم)|(which|what) client .*(worst|best|badly|well)|(صرفوا|صرفو|جابوا|جابو) (كام|كم)|(sales|spend|results|roas|performing)( |$)/.test(kept)) topic = 'figures';
  if (topic === 'clients' && /(افضل|احسن|اعلي|اسوا|اضعف|اقوي|best|worst|top) (ال)?(عميل|عملا|clients?)/.test(text)) topic = 'figures';
  if (topic === 'team' && companies.length) topic = 'clients';
  if (['clients', 'briefing'].includes(topic) && /اداء|perform|خسران|losing/.test(text)) topic = 'figures';
  if (topic === 'briefing' && /العميل|client/.test(text) && !/متابعه|اهتمام|attention|follow/.test(text)) topic = 'client';
  if (topic === 'invoices' && /(^| )(ال)?(ليد|ليدز|leads?)( |$)/.test(text)) topic = 'leads';
  if (['clients', 'unknown'].includes(topic) && /بنكسب|نكسب|profitable/.test(text)) topic = 'profit';
  if (topic === 'profit' && /(خسرنا|كسبنا) (ال)?عم|عميل[^ ]* (خسرنا|كسبنا)/.test(text)) topic = 'clients';
  if (topic === 'expenses' && ads) topic = 'figures';
  if (['profit', 'invoices'].includes(topic) && companies.length && q.metrics.includes('sales') && !/صافي|ربح|profit|فاتور|فواتير|invoice|دفع|paid|pay|لينا|لنا|مستحق|باقي|owe/.test(text)) topic = 'figures';
  if (['clients', 'briefing', 'projects', 'work', 'unknown', 'tasks'].includes(topic) && metric && !/متابعه|اهتمام|attention|follow/.test(text) && !(topic === 'tasks' && /تاسك|مهم|مهام|task/.test(text)) && !(topic === 'clients' && /كام عميل|كم عميل|عميل جديد|عملا جداد|how many clients|new clients|(مين|who) (ماسك|manages)/.test(text))) topic = 'figures';
  if (topic === 'unknown' && /(شركه|وكاله|agency|company) .*(كسب|خسر|ربح|profit)/.test(text)) topic = 'profit';
  if (topic === 'unknown') topic = ({ campaigns: 'campaigns', services: 'services', greeting: 'greeting', thanks: 'thanks', help: 'help', projects: 'projects', files: 'files', news: 'news' } as Partial<Record<Query['kind'], Topic>>)[q.kind] ?? 'unknown';
  if (topic !== 'figures' && q.kind === 'campaigns' && !strong && (!persons.length || /حمل|campaign|اعلان/.test(text))) topic = 'campaigns';
  // "show me the campaigns" is a list, "the best campaign" is a figure
  if (topic === 'figures' && q.kind === 'rank' && q.dimension === 'campaign' && !q.metrics.length && !q.worst && !/(افضل|احسن|اعلي|اقوي|اضعف|اسوا|اوحش|اقل|اكتر|اكثر|انجح|best|top|worst|weak|highest|lowest|most|least|better|perform)/.test(text)) topic = 'campaigns';
  if (companies.length && ['unknown', 'files', 'clients', 'briefing'].includes(topic) && /(عايز|عاوز|يبي|يبغي|محتاج|طالب|wants?|needs?) ?(ايه|ايش|شو|وش)?( |$)/.test(kept) && !/ملف|file|لوجو|logo/.test(kept)) topic = 'requests';
  if (['tasks', 'clients', 'unknown'].includes(topic) && q.kind === 'campaigns' && /حمل|campaign|اعلان/.test(text)) topic = 'campaigns';
  if (['requests', 'clients', 'unknown', 'team'].includes(topic) && (q.kind === 'services' || /(^| )(ال)?(اسعار|اسعارنا|خدماتنا|باقات|services|pricing)( |$)|سعر|we charge/.test(text)) && !/عقد|اعلان/.test(text)) topic = 'services';
  if (/^(السلام|سلام|اهلا|مرحبا|هاي|هلا|صباح|مساء|ازيك|hi|hello|hey|good)( |$)/.test(text) && text.split(' ').length <= 3) topic = 'greeting';
  if (/^(شكرا|تسلم|متشكر|thanks|thank)/.test(text) && text.split(' ').length <= 4) topic = 'thanks';
  if (/(بتعرف|تقدر|ممكن) (تعمل|تساعدني|تجاوب)|اسالك|(^| )(انت|انتي) مين|مين انت|what can (you|i ask)|who are you|^(help|ساعدني)/.test(text)) topic = 'help';

  const sure = seen.best.score >= 0.62 && seen.best.score - seen.scoreOf(topic) >= 0.2;
  if (topic === 'unknown' ? seen.best.score >= 0.34 && seen.best.score - seen.best.runnerUp >= 0.03 : sure && !strong) topic = seen.best.kind;

  if (topic === 'figures' && !companies.length && !ads && /(^| )(ال)?(ايراد|ايرادات|دخل|revenue|income)( |$)/.test(kept) && !/(عميل|عملا|client|متجر|store)/.test(kept)) topic = 'profit';
  let personId = persons.length === 1 ? persons[0].id : null;
  let clientId = companies.length === 1 ? companies[0].id : null;
  // a first name that is also a client's owner: the topic decides who is meant
  if (personId && clientId && normalize(companies[0].name) !== normalize(companies[0].more ?? '') && !whoIn(text, [{ id: 'x', name: companies[0].name }]).length) clientId = null;
  let between = clientId ? [] : companies.length > 1 && !personId ? companies : persons.length > 1 && !clientId ? persons : [];
  if (between.length > 6) between = [];

  // a name alone: a summary of that client, the tasks of that person
  const rest = text.split(' ').length;
  if (clientId && (topic === 'unknown' || topic === 'briefing' || (topic === 'clients' && !/(مين|who|من) .*(ماسك|مانجر|مسوول|manage|handle|responsible|in charge)|مانجر|account manager/.test(text)) || (topic === 'figures' && q.kind === 'overview' && !q.compare && !q.periodGiven && !/ارقام|نتايج|اداء|نتيجه|performance|numbers|results|sales|مبيع/.test(text)))) topic = 'client';
  if (clientId && ['client', 'unknown', 'briefing', 'clients'].includes(topic) && (/(^| )(ال)?(ads|اعلان|اعلانات)( |$)|ارقام|نتايج|اداء|numbers|results|performance/.test(text) || (NUMBERS.has(q.kind) && q.periodGiven && q.metrics.length > 0))) topic = 'figures';
  if (clientId && /(^| )(ال)?رقم|تليفون|موبايل|ايميل|phone|email|عنوان|contact/.test(text) && !/فاتور|عقد/.test(text)) topic = 'client';
  if (personId && !clientId && ['unknown', 'briefing', 'team'].includes(topic) && rest <= 6) topic = topic === 'team' && !/شغل|work/.test(kept) ? 'team' : 'tasks';
  if (topic === 'unknown' && ads) topic = 'figures';
  if (topic === 'unknown' && NUMBERS.has(q.kind) && q.kind !== 'advice' && q.periodGiven) topic = 'figures';

  if (companies.length && /^(احكيلي|احكي لي|قولي|عرفني|كلمني|tell me|give me everything|update|everything)( |$)/.test(kept) && kept.split(' ').length <= 5) topic = 'client';
  // a report on a client, or on everyone: what was done. "Attendance report" stays attendance.
  const wantsReport = REPORT.test(text);
  const finished = /(اللي|الي|بكل اللي) (خلص|خلصناه|خلصنا|سويناه|سوينا|عملناه|عملنا|انتهي)( |$)|(did we|have we|we) (finish|finished|completed?)( |$)|(انجزنا|خلصنا|سوينا) (ايه|ايش|شو|وش)|لخص[^ ]* (ال)?شغل/;
  if (companies.length && !persons.length && (finished.test(kept) || /^لخص/.test(kept) || /^ملخص (ال)?شغل/.test(kept) || (wantsReport && topic === 'requests'))) topic = 'report';
  else if (DONE.test(kept) && !persons.length && !['meetings', 'expenses', 'attendance'].includes(topic)) topic = 'report';
  else if (wantsReport && !persons.length && (['unknown', 'client', 'clients', 'work', 'help', 'services', 'files'].includes(topic) || (topic === 'briefing' && !!companies.length) || (['figures', 'tasks', 'briefing'].includes(topic) && !q.metrics.length && !/اعلان|حمل|اداء|نتايج|تاسك|مهام|task|ads?( |$)|campaign|perform|result|اليوم|يومي|صباح|daily/.test(kept)))) topic = 'report';

  // the world outside the company is not ours to answer: better to say so than to give the wrong list
  if (!companies.length && !persons.length && OUTSIDE.test(text)) topic = 'unknown';

  const everyone = /(^| )(كلنا|الفريق|عندنا|مين|حد|كل|who|team|everyone|anyone|all)( |$)/.test(text);
  if (!personId && ME.test(` ${text} `) && !everyone && ['tasks', 'time', 'attendance', 'leave', 'staffreq', 'clients', 'meetings', 'leads'].includes(topic)) personId = 'me';
  if (topic === 'mine') { topic = 'tasks'; if (!personId) personId = 'me'; }

  let by: StaffQuery['by'] = null;
  if (/(^| )(كل|لكل|حسب|per|by|each) (ال|the )?(موظف|واحد|شخص|فرد|مصمم|اكاونت مانجر|اكونت مانجر|person|member|employee|account manager)|(مين|من|who)( .*)? (اكتر|اكثر|اقل|اعلي|most|least|عنده|عندهم|خلص|has|have|finished|logged|سجل)|(اكتر|اكثر|اقل) (واحد|موظف|حد)|^(مين|who) (متاخر|is late)/.test(text)) by = 'person';
  if (/(^| )(كل|لكل|حسب|per|by|each|انهي|اي|which) (ال|the )?(عميل|العملا|client)|(اكتر|اكثر|اعلي|افضل|احسن|اضعف|اسوا|اقل|best|worst|top) .*(عميل|client)/.test(text)) by = 'client';

  let due = dueIn(text, today);
  if (due && q.periodGiven && q.period.to < today) due = null;

  // ── a follow-up keeps what it leaves out ──
  if (last) {
    // "per person?", "by client": the same thing, split
    if (by && /^(و|طب |طيب |and )?(لكل|كل|حسب|per|by|each) \S+( \S+)?$/.test(text)) return { topic: last.topic, q: { ...last.q, language: q.language }, clientId: by === 'client' ? null : last.clientId, personId: by === 'person' ? null : last.personId, between: [], by, due: last.due, text };
    const short = rest <= 6;
    const named = !!personId || !!clientId;
    const vague = !strong && topic !== 'figures' && !['greeting', 'thanks', 'help', 'services'].includes(topic);
    if (short && (OPEN.test(text) || rest <= 3) && (vague || (named && rest <= 3 && /^و?[^ ]+( [^ ]+){0,2}$/.test(text) && ['team', 'clients', 'tasks'].includes(topic) && !strong) || (topic === 'client' && !!clientId && OPEN.test(text)) || (topic === 'tasks' && !/تاسك|مهم|مهام|task/.test(text))) && (named || q.periodGiven || due || q.state || q.platform) && !['client', 'greeting', 'help', 'thanks', 'unknown'].includes(last.topic)) {
      topic = last.topic; by = named ? null : by ?? last.by;
      if (!clientId && !personId) ({ clientId, personId } = last);
      else if (clientId && last.personId && last.personId !== 'me') personId = null;
      if (!due && !q.periodGiven && !q.state) due = last.due;
      if (topic === 'figures') return { topic, q: { ...last.q, period: q.periodGiven ? q.period : last.q.period, periodGiven: q.periodGiven || last.q.periodGiven, platform: q.platform ?? last.q.platform, compare: q.compare, language: q.language }, clientId, personId, between, by, due, text };
      return { topic, q: { ...q, state: q.state ?? last.q.state, period: q.periodGiven ? q.period : last.q.period, periodGiven: q.periodGiven || (last.q.periodGiven && !due) }, clientId, personId, between, by, due, text };
    }
    if (!clientId && !personId && (PRONOUN.test(text) || (OPEN.test(text) && short && !by && !everyone))) { clientId = last.clientId; if (!clientId || ['tasks', 'attendance', 'time', 'leave', 'workload'].includes(topic)) personId = last.personId; }
  }
  return { topic, q, clientId, personId, between, by, due, text };
}
