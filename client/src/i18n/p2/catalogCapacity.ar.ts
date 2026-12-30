// Arabic strings of the 'catalogCapacity' feature group. Must contain every key of catalogCapacity.en.ts (TypeScript enforces it).
import type { catalogCapacityEn } from './catalogCapacity.en';

export const catalogCapacityAr: Record<keyof typeof catalogCapacityEn, string> = {
  'nav.jobBook': 'دفتر مهامي',

  'workType.REEL': 'ريل', 'workType.STATIC': 'ستاتيك', 'workType.CAROUSEL': 'كاروسيل', 'workType.SHOPIFY_STORE': 'متجر Shopify',
  'workType.LANDING_PAGE': 'صفحة هبوط', 'workType.PAGE_EDIT': 'تعديل صفحة', 'workType.CONTENT_PLAN': 'خطة محتوى', 'workType.FREE_AUDIT': 'Free Audit',
  'cat.workType': 'نوع العمل', 'cat.reelShort': 'ريل أقل من دقيقة (ساعة)', 'cat.reelLong': 'ريل أكتر من دقيقة (ساعتين)', 'cat.estimateFromTemplate': 'الوقت التقديري: {h}', 'cat.oneHour': 'ساعة', 'cat.twoHours': 'ساعتين', 'cat.nHours': '{n} ساعة', 'cat.noWorkType': 'غير محدد', 'cat.units': 'عدد القطع', 'cat.unitsHint': 'كل قطعة تتحسب مهمة للموظف (فيديوهين = 2).', 'cat.unitsAsk': 'كام قطعة مطلوبة؟ (فيديوهين = 2)', 'cat.countsAs': 'عدد المهام التي تُحسب للموظف: {n}', 'cat.pieceLess': 'قطعة أقل', 'cat.pieceMore': 'قطعة أكثر',
  'cat.defaultReviewer': 'المراجع الافتراضي', 'cat.noReviewer': 'بدون مراجع', 'cat.secondReviewer': 'المراجع التاني', 'cat.secondReviewerHint': 'بيراجع بعد موافقة الأول (مثلاً صانع المحتوى الأول، وبعده الأكاونت مانجر)',
  'cat.addStandard': 'إضافة القوالب القياسية التسعة', 'cat.standardAdded': 'تمت إضافة {n} من القوالب القياسية', 'cat.standardNone': 'القوالب القياسية التسعة موجودة بالفعل',

  'cat.pieces': 'القطع', 'cat.piecesOfTarget': '{used} / {target} قطعة', 'cat.piecesNoTarget': '{used} قطعة · بدون هدف', 'cat.piecesHint': 'القطع المستحقة في الفترة (تُحسب المهمة بعدد قطعها، أو 1 إن لم يُحدد) مقارنةً بهدف القطع الأسبوعي.',

  'jobBook.title': 'دفتر المهام', 'jobBook.mine': 'دفتر مهامي', 'jobBook.subtitle': 'دورك ومسؤولياتك وهدفك ورصيد هذا الشهر.',
  'jobBook.member': 'عضو الفريق', 'jobBook.pickMember': 'اختر عضوًا من الفريق', 'jobBook.roles': 'الأدوار الوظيفية', 'jobBook.noRoles': 'لم يُحدد دور وظيفي بعد.',
  'jobBook.responsibilities': 'المسؤوليات', 'jobBook.roleResponsibilities': 'مسؤوليات الدور ({role})', 'jobBook.personalResponsibilities': 'مسؤوليات شخصية', 'jobBook.noResponsibilities': 'لم تُكتب مسؤوليات بعد.',
  'jobBook.weeklyTarget': 'الهدف الأسبوعي', 'jobBook.targetValue': '{n} {unit} أسبوعيًا', 'jobBook.noTarget': 'لا يوجد هدف', 'jobBook.targetPersonal': 'هدف شخصي', 'jobBook.targetRole': 'هدف الدور الوظيفي',
  'jobBook.thisWeek': 'هذا الأسبوع', 'jobBook.schedule': 'ساعات العمل المعتمدة', 'jobBook.days': 'الأيام', 'jobBook.hours': 'الساعات', 'jobBook.break': 'الاستراحة: {n} دقيقة', 'jobBook.noSchedule': 'لم يُحدد جدول عمل.',
  'jobBook.month': 'رصيد هذا الشهر', 'jobBook.piecesDone': 'القطع المسلّمة', 'jobBook.monthlyTarget': 'الهدف الشهري', 'jobBook.hoursWorked': 'ساعات العمل (الحضور)', 'jobBook.hoursLogged': 'الساعات المسجلة (المؤقت)', 'jobBook.leaveTaken': 'أيام الإجازة',
  'jobBook.email': 'أرسل لي نسخة بالبريد', 'jobBook.emailMember': 'إرسال نسخة للعضو بالبريد', 'jobBook.emailed': 'تم إرسال دفتر المهام بالبريد', 'jobBook.unit': 'قطعة',

  'jobProfiles.title': 'دفتر المهام (حسب الدور الوظيفي)', 'jobProfiles.subtitle': 'مسؤوليات كل دور وظيفي وهدفه. الهدف الشخصي للعضو (من المستخدمين) يتقدم على هدف الدور.',
  'jobProfiles.responsibilities': 'المسؤوليات', 'jobProfiles.onePerLine': 'مسؤولية في كل سطر', 'jobProfiles.weeklyTarget': 'هدف القطع الأسبوعي', 'jobProfiles.weeklyTargetHint': '0 = بدون هدف قطع',
  'jobProfiles.unitLabel': 'اسم الوحدة', 'jobProfiles.unitLabelHint': 'ما هي القطعة، مثل: ريلز، تصاميم، صفحات', 'jobProfiles.saved': 'تم حفظ الدور الوظيفي',

  'user.responsibilities': 'المسؤوليات الشخصية', 'user.responsibilitiesHint': 'تُضاف إلى مسؤوليات الدور الوظيفي في دفتر المهام.',
  'user.weeklyUnitsTarget': 'هدف القطع الأسبوعي الشخصي', 'user.weeklyUnitsTargetHint': 'فارغ = هدف الدور الوظيفي.',

  'targetKind.PIECES': 'قطع', 'targetKind.ACCOUNTS': 'حسابات', 'targetKind.SITES': 'مواقع',
  'targetPeriod.DAILY': 'يوميًا', 'targetPeriod.WEEKLY': 'أسبوعيًا', 'targetPeriod.MONTHLY': 'شهريًا',
  'jobBook.target': 'الهدف', 'jobBook.targetPer.DAILY': '{n} {unit} يوميًا', 'jobBook.targetPer.WEEKLY': '{n} {unit} أسبوعيًا', 'jobBook.targetPer.MONTHLY': '{n} {unit} شهريًا',
  'jobBook.kindUnit.PIECES': 'قطعة', 'jobBook.kindUnit.ACCOUNTS': 'حساب', 'jobBook.kindUnit.SITES': 'موقع',
  'jobBook.done.PIECES': 'القطع المسلّمة', 'jobBook.done.ACCOUNTS': 'الحسابات الحالية', 'jobBook.done.SITES': 'المواقع المسلّمة',
  'jobBook.monthlyByHand': 'الهدف الشهري مكتوب يدويًا', 'jobBook.monthlyOnWorkDays': 'الشهر = {n} يوم عمل',
  'jobProfiles.target': 'الهدف', 'jobProfiles.targetHint': '0 = بدون هدف', 'jobProfiles.targetKind': 'نوع الهدف', 'jobProfiles.targetPeriod': 'الفترة',
  'jobProfiles.monthlyTarget': 'الهدف الشهري (يدويًا)', 'jobProfiles.monthlyTargetHint': 'فارغ = يُحسب على أيام العمل فقط',
  'user.target': 'الهدف الشخصي', 'user.targetHint': 'فارغ = هدف الدور الوظيفي.', 'user.sameAsRole': 'مثل الدور الوظيفي',

  'notif.CAPACITY_LOW': 'لدى {name} {pieces} قطعة فقط من أصل {target} مخطط لها هذا الأسبوع ({percent}%).',
  'auditAction.JOB_PROFILE_UPDATED': 'تحديث دفتر الدور الوظيفي', 'auditAction.JOB_BOOK_EMAILED': 'إرسال دفتر المهام بالبريد', 'auditEntity.job_profile': 'دفتر الدور الوظيفي',
  'error.EMAIL_FAILED': 'تعذّر إرسال البريد الإلكتروني. يرجى المحاولة لاحقًا.',
  'error.EMAIL_NOT_CONFIGURED': 'البريد الإلكتروني غير مُعدّ بعد (RESEND_API_KEY و MAIL_FROM غير موجودين).',
};
