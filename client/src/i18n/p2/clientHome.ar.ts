import type { clientHomeEn } from './clientHome.en';

// Arabic strings of the client's first page.
export const clientHomeAr: Record<keyof typeof clientHomeEn, string> = {
  // client menu: Home, then three groups (work, results, services & billing)
  'nav.home': 'الرئيسية', 'nav.section.results': 'النتائج', 'nav.section.billing': 'الخدمات والفواتير',
  'home.messageUs': 'كلّمنا',
  'home.sales': 'بعت بكام', 'home.salesFromStore': 'من متجرك', 'home.salesFromAds': 'مبيعات سجّلتها ميتا من إعلاناتك',
  'home.spend': 'صرفت على الإعلانات', 'home.spendHint': 'إعلانات ميتا، نفس رقم صفحة ميتا',
  'home.perDirham': 'كل 1 درهم إعلان جاب', 'home.perDirhamHint': 'المبيعات ÷ الصرف على الإعلانات', 'home.perDirhamNone': 'مفيش صرف إعلانات في الفترة دي',
  'home.target': 'التارجت الأسبوعي', 'home.targetOf': '{achieved} من {target}', 'home.targetNone': 'لسه ما اتحددش', 'home.targetNoneHint': 'مدير حسابك هيحدده معاك.',
  'home.targetWeek': 'الأسبوع ده، من الاتنين لحد النهارده',
  'home.workTitle': 'اشتغلنا لك إيه الأسبوع ده', 'home.workEmpty': 'لسه مفيش شغل اتسلّم الأسبوع ده.', 'home.workSince': 'من يوم الاتنين {date}', 'home.workAll': 'كل الأعمال',
  'home.needsApproval': 'محتاج موافقتك ({n})', 'home.requestService': 'اطلب خدمة',
  'home.targetField': 'تارجت المبيعات الأسبوعي', 'home.targetFieldHint': 'بيظهر في الصفحة الأولى عند العميل بشريط تقدّم. سيبه فاضي لو مفيش.',
  'campaign.spentShort': 'صرف {v}', 'campaign.budgetShort': 'ميزانية {v}', 'campaign.noBudget': 'من غير ميزانية للحملة',
};
