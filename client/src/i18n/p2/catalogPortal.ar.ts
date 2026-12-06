// catalogPortal: نوع النشاط للعملاء، أرقام بوابة العميل، وحاسبة صافي الربح.
import type { catalogPortalEn } from './catalogPortal.en';

export const catalogPortalAr: Record<keyof typeof catalogPortalEn, string> = {
  'nav.profit': 'صافي الربح',
  'portal.businessModel': 'نوع النشاط', 'portal.businessModelHint': 'يحدد الأرقام التي يراها العميل في لوحته',
  'portal.model.none': 'غير محدد', 'portal.model.ECOMMERCE': 'متجر إلكتروني', 'portal.model.LEADS': 'خدمات وعملاء محتملين', 'portal.model.AWARENESS': 'وعي وبراند',
  'portal.preview': 'معاينة البوابة', 'portal.previewHint': 'ما يراه هذا العميل في لوحته',
  'portal.storeSales': 'مبيعات المتجر', 'portal.storeSalesHint': 'المبيعات اليومية من متجرك على شوبيفاي',
  'portal.sales': 'المبيعات', 'portal.orders': 'الطلبات', 'portal.aov': 'متوسط الطلب',
  'portal.social': 'أرقامك', 'portal.socialHint': 'من إعلانات ميتا وصفحاتك ({model})', 'portal.noData': 'لا توجد أرقام إعلانات أو صفحات في هذه الفترة بعد',
  'portal.vsPrevious': 'مقارنة بالفترة السابقة', 'portal.followersNow': '{n} متابع حاليًا',
  'portal.kpi.sales': 'المبيعات', 'portal.kpi.orders': 'الطلبات', 'portal.kpi.roas': 'العائد على الإنفاق', 'portal.kpi.purchases': 'مشتريات من الإعلانات', 'portal.kpi.spend': 'الإنفاق الإعلاني',
  'portal.kpi.leads': 'العملاء المحتملون والرسائل', 'portal.kpi.costPerLead': 'تكلفة العميل المحتمل', 'portal.kpi.clicks': 'نقرات الإعلانات', 'portal.kpi.linkClicks': 'نقرات روابط الصفحة',
  'portal.kpi.reach': 'الوصول', 'portal.kpi.impressions': 'مرات الظهور', 'portal.kpi.followersGrowth': 'متابعون جدد', 'portal.kpi.engagement': 'التفاعل', 'portal.kpi.views': 'المشاهدات',
  'profit.title': 'صافي الربح', 'profit.subtitle': 'مبيعات المتجر بعد خصم كل التكاليف، لأي فترة.', 'profit.pickClient': 'اختر عميلًا',
  'profit.noStores': 'لا يوجد عميل لديه متجر شوبيفاي متصل بعد', 'profit.noStore': 'لا يوجد متجر شوبيفاي متصل', 'profit.noStoreHint': 'تعتمد الحاسبة على مبيعات المتجر، لذا يجب ربط متجر شوبيفاي أولًا.',
  'profit.inputs': 'التكاليف', 'profit.inputsHint': 'تُحفظ لهذا العميل وتُستخدم لكل فترة', 'profit.saved': 'تم حفظ التكاليف',
  'profit.cogsPercent': 'تكلفة البضاعة (% من المبيعات)', 'profit.tabbySharePercent': 'حصة تابي من المبيعات (%)', 'profit.tabbyFeePercent': 'عمولة تابي (%)',
  'profit.tamaraSharePercent': 'حصة تمارا من المبيعات (%)', 'profit.tamaraFeePercent': 'عمولة تمارا (%)', 'profit.shippingPerOrder': 'تكلفة الشحن لكل طلب', 'profit.otherMonthly': 'تكاليف شهرية أخرى',
  'profit.breakdown': 'التفاصيل', 'profit.grossSales': 'إجمالي المبيعات', 'profit.refunds': 'المرتجعات', 'profit.netSales': 'صافي المبيعات', 'profit.cogs': 'تكلفة البضاعة',
  'profit.tabbyFees': 'عمولات تابي', 'profit.tamaraFees': 'عمولات تمارا', 'profit.shipping': 'الشحن', 'profit.adSpend': 'الإنفاق على إعلانات ميتا', 'profit.otherCosts': 'تكاليف أخرى ({days} يوم)',
  'profit.netProfit': 'صافي الربح', 'profit.netMargin': 'هامش الربح الصافي', 'profit.perOrder': 'الربح لكل طلب', 'profit.orders': '{n} طلب',
};
