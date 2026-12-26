/** What the assistant knows besides the records: a calculator, the date and time, marketing words, and where things are done. */
import type { Permission } from '../../../../shared/src/permissions';
import { normalize } from './understand';

type Lang = 'ar' | 'en';
export interface Fact { text: string[]; link?: { to: string; label: string } }
const fmt = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(n);

// ───────────────────────── calculator ─────────────────────────

/** + - * / and brackets, read by hand (no eval). null when it is not a sum. */
export function calculate(s: string): number | null {
  const t = s.replace(/\s+/g, '').match(/\d+(?:\.\d+)?|[+\-*/()]/g);
  if (!t || t.join('') !== s.replace(/\s+/g, '')) return null;
  let i = 0;
  const atom = (): number => {
    if (t[i] === '-') { i++; return -atom(); }
    if (t[i] === '(') { i++; const v = sum(); if (t[i++] !== ')') throw new Error('bracket'); return v; }
    const v = Number(t[i++]);
    if (Number.isNaN(v)) throw new Error('number');
    return v;
  };
  const product = (): number => { let v = atom(); while (t[i] === '*' || t[i] === '/') v = t[i++] === '*' ? v * atom() : v / atom(); return v; };
  const sum = (): number => { let v = product(); while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + product() : v - product(); return v; };
  try { const v = sum(); return i === t.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

function maths(question: string): string | null {
  const s = question.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/٪/g, '%').replace(/٫/g, '.').replace(/(\d)[,٬](?=\d{3})/g, '$1').toLowerCase();
  const pct = /(\d+(?:\.\d+)?) ?(?:%|في المي?[ةه]|في المئ[ةه]|بالمي?[ةه]|بالمئ[ةه]|percent) ?(?:من|of) ?(\d+(?:\.\d+)?)/.exec(s);
  if (pct) return `${pct[1]}% × ${fmt(+pct[2])} = ${fmt((+pct[1] * +pct[2]) / 100)}`;
  const e = s.replace(/[×x✕](?= ?[\d(])/g, '*').replace(/÷/g, '/').replace(/(\d) ?(?:ضرب|في|times) ?(?=\d)/g, '$1*').replace(/(\d) ?(?:على|علي|divided by) ?(?=\d)/g, '$1/').replace(/(\d) ?(?:زائد|زايد|plus) ?(?=\d)/g, '$1+').replace(/(\d) ?(?:ناقص|minus) ?(?=\d)/g, '$1-');
  const m = /[(\d][\d\s.()+*/-]*[+*/-][\d\s.()+*/-]*[\d)]/.exec(e);
  if (!m || /^\s*\d{1,4}\s*[/-]\s*\d{1,2}(\s*[/-]\s*\d{1,4})?\s*$/.test(m[0])) return null; // a date, not a division
  // only a sum when nearly nothing else was typed
  if (e.replace(m[0], '').replace(/كام|كم|يساوي|احسب|احسبلي|حساب|ناتج|equals?|calculate|what|is|how much|[=؟?\s]/g, '').length > 3) return null;
  const v = calculate(m[0]);
  return v === null ? null : `${m[0].trim().replace(/\s*([+*/-])\s*/g, ' $1 ').replace(/\*/g, '×').replace(/\//g, '÷')} = ${fmt(v)}`;
}

// ───────────────────────── words ─────────────────────────

const TERMS: Array<[RegExp, string, string]> = [
  [/roas|روس|رواس|العايد علي (الانفاق|الاعلان|الصرف)|return on ad spend/, 'ROAS أو العائد على الإنفاق: المبيعات التي جاءت من الإعلانات مقسومة على الصرف. لو صرفت 100 وبعت بـ400 فالعائد 4x.', 'ROAS (return on ad spend): sales from the ads divided by what they cost. Spend 100, sell 400, and it is 4x.'],
  [/cpl|cost per lead|تكلفه الليد/, 'CPL أو تكلفة الليد: الصرف مقسومًا على عدد العملاء المحتملين الذين تركوا بياناتهم.', 'CPL (cost per lead): spend divided by the number of people who left their details.'],
  [/cpa|cost per (result|action|acquisition)|تكلفه النتيجه/, 'CPA أو تكلفة النتيجة: الصرف مقسومًا على عدد النتائج، سواء كانت شراء أو تسجيل بيانات.', 'CPA (cost per action): spend divided by the number of results, such as purchases or sign-ups.'],
  [/cpm/, 'CPM: تكلفة كل ألف ظهور للإعلان. ارتفاعها يعني أن الوصول للجمهور أصبح أغلى.', 'CPM: what a thousand views of the ad cost. When it rises, reaching people got more expensive.'],
  [/cpc|cost per click|تكلفه (النقره|الكليك)/, 'CPC أو تكلفة النقرة: الصرف مقسومًا على عدد النقرات.', 'CPC (cost per click): spend divided by clicks.'],
  [/ctr|click ?through|نسبه النقر/, 'CTR أو نسبة النقر: عدد النقرات مقسومًا على مرات الظهور. توضّح هل الإعلان يلفت الانتباه.', 'CTR (click-through rate): clicks divided by views. It shows whether the ad catches attention.'],
  [/aov|average order|متوسط (قيمه )?الطلب/, 'AOV أو متوسط قيمة الطلب: مبيعات المتجر مقسومة على عدد الطلبات.', 'AOV (average order value): store sales divided by the number of orders.'],
  [/ltv|lifetime value/, 'LTV أو القيمة العمرية للعميل: مجموع ما يشتريه العميل طوال فترة تعامله معك.', 'LTV (lifetime value): everything a customer buys over the whole time they stay with you.'],
  [/retarget|remarket|ريتارجت|اعاده (ال)?استهداف/, 'إعادة الاستهداف: إعلانات تظهر لمن زار الموقع أو تفاعل معك من قبل ولم يشترِ.', 'Retargeting: ads shown to people who visited or interacted before but did not buy.'],
  [/lookalike|الجمهور المشابه|جمهور مشابه/, 'الجمهور المشابه: أشخاص تختارهم المنصة لأنهم يشبهون عملاءك الحاليين.', 'Lookalike audience: people the platform picks because they resemble your current customers.'],
  [/pixel|بيكسل/, 'البيكسل: كود صغير في الموقع يخبر منصة الإعلانات بما فعله الزائر، مثل الشراء أو ملء النموذج.', 'Pixel: a small piece of code on the site that tells the ad platform what a visitor did, such as buying or filling a form.'],
  [/utm/, 'UTM: كلمات تضاف إلى آخر الرابط لتعرف من أي إعلان أو منصة جاء الزائر.', 'UTM: tags at the end of a link that show which ad or platform a visitor came from.'],
  [/funnel|فانل|قمع/, 'الفانل: المراحل التي يمر بها العميل من مشاهدة الإعلان حتى الشراء، وعدد من يكمل كل مرحلة.', 'Funnel: the steps from seeing an ad to buying, and how many people reach each one.'],
  [/landing|لاندينج|صفحه الهبوط/, 'اللاندينج: صفحة واحدة يصل إليها الزائر من الإعلان، هدفها خطوة واحدة مثل الشراء أو ملء النموذج.', 'Landing page: the single page an ad leads to, built for one step such as buying or filling a form.'],
  [/engagement|انجيجمنت|التفاعل/, 'التفاعل: مجموع الإعجابات والتعليقات والمشاركات والحفظ على المحتوى.', 'Engagement: likes, comments, shares and saves on the content together.'],
  [/impression|مرات الظهور|الانطباعات/, 'مرات الظهور: عدد مرات عرض الإعلان، ويمكن أن يراه الشخص نفسه أكثر من مرة.', 'Impressions: how many times the ad was shown. One person can count more than once.'],
  [/reach|الوصول|ريتش/, 'الوصول: عدد الأشخاص المختلفين الذين شاهدوا الإعلان.', 'Reach: how many different people saw the ad.'],
  [/conversion|التحويل|كونفرجن/, 'التحويل: الخطوة التي نريدها من الزائر، مثل الشراء أو ملء النموذج.', 'Conversion: the step we want a visitor to take, such as buying or filling a form.'],
  [/a ?\/? ?b test|اختبار a/, 'اختبار A/B: تجربة نسختين من الإعلان أو الصفحة في الوقت نفسه لمعرفة الأفضل بالأرقام.', 'A/B test: running two versions of an ad or page at the same time to see which does better.'],
  [/retainer|ريتينر/, 'الريتينر: اشتراك شهري ثابت مقابل خدمات متفق عليها.', 'Retainer: a fixed monthly fee for agreed services.'],
  [/kpi/, 'KPI: المؤشر الذي نقيس به النجاح، مثل المبيعات أو تكلفة النتيجة.', 'KPI: the number success is measured by, such as sales or cost per result.'],
  [/seo|سيو/, 'SEO: تحسين الموقع ليظهر في نتائج البحث من دون إعلان مدفوع.', 'SEO: improving a site so it shows in search results without paid ads.'],
];
const ASKS_MEANING = /يعني ايه|ايه يعني|وش يعني|شو يعني|ايش يعني|معني|معناه|معناها|اشرح|شرح|ما هو|ما هي|ايه هو|ايه هي|ايش هو|شو هو|وش هو|what does|meaning|define|explain|stands? for/;

// ───────────────────────── where things are done ─────────────────────────

export interface Place { re: RegExp; to: string; ar: string; en: string; perm?: Permission; admin?: boolean }
export const PLACES: Place[] = [
  { re: /مصروف|مصاريف|expense/, to: '/accounting', ar: 'الحسابات', en: 'Accounting', perm: 'expenses.view' },
  { re: /فاتور|فواتير|invoice/, to: '/invoices', ar: 'الفواتير', en: 'Invoices', perm: 'invoices.view' },
  { re: /عقد|عقود|contract/, to: '/contracts', ar: 'العقود', en: 'Contracts', perm: 'contracts.view' },
  { re: /اجاز|حضور|انصراف|leave|vacation|attendance|check ?(in|out)/, to: '/attendance', ar: 'الحضور والإجازات', en: 'Attendance' },
  { re: /شكو|complain/, to: '/complaints', ar: 'الشكاوى', en: 'Complaints' },
  { re: /سلف|زياده مرتب|معدات|advance|raise|equipment/, to: '/my-requests', ar: 'طلباتي', en: 'My requests' },
  { re: /مستخدم|يوزر|موظف|صلاحي|user|permission|employee/, to: '/users', ar: 'المستخدمون', en: 'Users', admin: true },
  { re: /باسورد|كلمه (ال)?سر|كلمه (ال)?مرور|لغه|اشعار|password|language|profile|settings|اعدادات/, to: '/settings', ar: 'الإعدادات', en: 'Settings' },
  { re: /ليد|ليدز|lead/, to: '/leads', ar: 'العملاء المحتملون', en: 'Leads' },
  { re: /تاسك|مهمه|مهام|task/, to: '/tasks', ar: 'المهام', en: 'Tasks', perm: 'tasks.view' },
  { re: /مشروع|project/, to: '/projects', ar: 'المشاريع', en: 'Projects', perm: 'projects.view' },
  { re: /حمله|حملات|campaign/, to: '/campaigns', ar: 'الحملات', en: 'Campaigns', perm: 'campaigns.view' },
  { re: /محتوي|بوست|منشور|كونتنت|content|post/, to: '/content', ar: 'المحتوى', en: 'Content', perm: 'content.view' },
  { re: /تقرير|report/, to: '/reports', ar: 'التقارير', en: 'Reports', perm: 'reports.view' },
  { re: /خدمه|خدمات|سعر|اسعار|منيو|service|menu|price/, to: '/menu', ar: 'قائمة الخدمات', en: 'Service menu' },
  { re: /ملف|file/, to: '/files', ar: 'الملفات', en: 'Files' },
  { re: /ميتا|فيسبوك|meta|facebook/, to: '/meta', ar: 'ميتا', en: 'Meta', perm: 'meta.view' },
  { re: /شوبيفاي|متجر|shopify|store/, to: '/shopify', ar: 'شوبيفاي', en: 'Shopify', perm: 'shopify.view' },
  { re: /عميل|عملا|client/, to: '/clients', ar: 'العملاء', en: 'Clients', perm: 'clients.view' },
  { re: /سجل|audit/, to: '/audit-log', ar: 'سجل العمليات', en: 'Audit log', admin: true },
];
const HOW = /(ازاي|كيف|شلون|منين|من وين|how (do|can|to)|where (do|can) i) .*(اضيف|اعمل|انشي|اسجل|ادخل|اغير|اعدل|احذف|امسح|اطلب|ارفع|اقدم|اشوف|افتح|نضيف|نعمل|add|create|make|change|edit|delete|remove|request|upload|submit|open|see|find)|^(افتحلي|وديني|خدني|افتح|open|go to|take me) |(فين|وين|where is|wheres) (ال)?(صفحه|مكان|page)|(صفحه|page) .*(فين|وين)/;

export function where(text: string): Place | null {
  return HOW.test(text) ? PLACES.find((p) => p.re.test(text)) ?? null : null;
}

/** An answer that needs no record at all, or null. */
export function fact(question: string, lang: Lang, now = new Date(), tz = 'Asia/Dubai'): Fact | null {
  const L = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const sum = maths(question);
  if (sum) return { text: [sum] };
  const t = normalize(question);
  const locale = lang === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB';
  if (/^(طيب |طب |هي |هو )?(الساعه (كام|كم)|كم الساعه|كام الساعه)( دلوقتي| الحين| الان)?$|^what time is it|^(whats|what is) the time/.test(t)) return { text: [L(`الساعة الآن ${new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(now)} بتوقيت الإمارات.`, `It is ${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(now)} in the UAE.`)] };
  if (/^(النهارده|اليوم) (ايه|كام|كم|ايش|وش|شو|يوم ايه)( في الشهر)?$|^(تاريخ|ايه تاريخ|كم تاريخ|ما هو تاريخ) (النهارده|اليوم)$|(what|whats) .*(date|day) .*today|todays date|what day is (it|today)/.test(t)) return { text: [L(`اليوم ${new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: tz }).format(now)}.`, `Today is ${new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: tz }).format(now)}.`)] };
  const bare = /^(what is|whats|what are) (an? |the )?(.+)$/.exec(t);
  if (ASKS_MEANING.test(t) || (bare && !/ (my|our|for|in|on|this|last|today|of) /.test(` ${bare[3]} `) && bare[3].split(' ').length <= 4)) {
    const hit = TERMS.find(([re]) => re.test(bare && !ASKS_MEANING.test(t) ? bare[3] : t));
    if (hit) return { text: [L(hit[1], hit[2])] };
  }
  return null;
}
