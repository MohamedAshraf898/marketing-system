import type { clientHomeEn } from './clientHome.en';

// Arabic strings of the client's first page.
export const clientHomeAr: Record<keyof typeof clientHomeEn, string> = {
  'nav.client.home': 'الرئيسية', 'nav.client.store': 'مبيعات المتجر', 'nav.client.ads': 'نتائج الإعلانات', 'nav.client.content': 'خطة المحتوى', 'nav.client.files': 'الملفات والفواتير',
  'filesHub.subtitle': 'فواتيرك وعقودك وتقاريرك الشهرية وملفاتك في مكان واحد.', 'filesHub.reports': 'التقارير الشهرية', 'filesHub.report': 'تقرير {month}', 'filesHub.monthSoFar': 'هذا الشهر حتى اليوم',
  'filesHub.noReports': 'لا توجد تقارير بعد', 'filesHub.noReportsHint': 'يظهر هنا تقرير لكل شهر تعمل فيه إعلاناتك.',
  'ads.otherCampaigns': 'حملاتك الأخرى', 'svc.tab.myOrders': 'طلبات الخدمات',
  'home.sales': 'مبيعاتك', 'home.salesFromStore': 'من متجرك', 'home.salesFromAds': 'مبيعات سجّلتها ميتا من إعلاناتك',
  'home.spend': 'صرفك على الإعلانات', 'home.spendHint': 'إعلانات ميتا، وهو نفس الرقم في نتائج الإعلانات',
  'home.perDirham': 'عائد كل درهم إعلاني', 'home.perDirhamHint': 'المبيعات ÷ الصرف على الإعلانات', 'home.perDirhamNone': 'لا يوجد صرف على الإعلانات في هذه الفترة',
  'home.target': 'هدف المبيعات الأسبوعي', 'home.targetOf': '{achieved} من {target}', 'home.targetNone': 'لم يُحدَّد بعد', 'home.targetNoneHint': 'سيحدّده مدير حسابك معك.',
  'home.targetWeek': 'هذا الأسبوع، من الاثنين حتى اليوم',
  'home.workTitle': 'ما أنجزناه لك هذا الأسبوع', 'home.workEmpty': 'لم نسلّم أعمالًا هذا الأسبوع بعد.', 'home.workSince': 'منذ الاثنين {date}', 'home.workAll': 'كل الأعمال',
  'home.needsApproval': 'بانتظار موافقتك ({n})', 'home.requestService': 'اطلب خدمة',
  'home.targetField': 'هدف المبيعات الأسبوعي', 'home.targetFieldHint': 'يظهر في صفحة العميل الأولى مع شريط تقدّم. اتركه فارغًا إذا لم يوجد هدف.',
  'campaign.spentShort': 'صرف {v}', 'campaign.budgetShort': 'ميزانية {v}', 'campaign.noBudget': 'دون ميزانية للحملة',
};
