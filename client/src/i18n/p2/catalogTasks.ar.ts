// مسار مهام المنفّذين: "استلمت"، "تسليم"، عدّاد اليوم، تنبيه عدم الاستلام وقائمة المنفّذ.
import type { catalogTasksEn } from './catalogTasks.en';

export const catalogTasksAr: Record<keyof typeof catalogTasksEn, string> = {
  'nav.myRequests': 'طلباتي', 'nav.notifications': 'الإشعارات', 'nav.section.more': 'المزيد',
  'tasks.received': 'تم الاستلام', 'tasks.notReceived': 'لم تُستلم بعد', 'tasks.receive': 'استلمت', 'tasks.receiveHint': 'أكّد أنك اطّلعت على المهمة واستلمتها',
  'tasks.receivedToast': 'تم تسجيل الاستلام', 'tasks.receivedOn': 'استُلمت {when}',
  'tasks.deliver': 'تسليم', 'tasks.deliverHint': 'سلّم العمل: يذهب للمراجعة إذا كان للمهمة مراجِع، وإلا تُعتبر مكتملة',
  'tasks.deliveredReview': 'أُرسلت للمراجعة', 'tasks.deliveredDone': 'تم التسليم',
  'tasks.today.title': 'مهام اليوم', 'tasks.today.progress': '{done} من {total}', 'tasks.today.hint': 'المنجز / المستحق اليوم',
  'tasks.kpi.received': 'مستلمة', 'tasks.kpi.notReceived': 'لم تُستلم بعد',
  'tasks.act.received': 'سجّل استلام المهمة',
  'auditAction.TASK_RECEIVED': 'استلام مهمة', 'auditAction.TASK_MOVED': 'نقل مهمة', 'auditAction.TASK_REVIEW_PASSED': 'عدّت المراجعة الأولى',
  'tasks.act.moved': 'نقلها من {from} إلى {to}', 'tasks.act.reviewPassed': 'وافق في المراجعة الأولى واتنقلت للمراجع التاني',
  'tasks.dueTime': 'ساعة التسليم', 'tasks.dueTimeDefault': 'من غير ساعة: التسليم 6:00 مساءً',
  'tasks.pickProjectToMove': 'اختار مشروع العميل ده علشان التاسك تتنقل له',
  'notif.TASK_RECEIVED': 'استلم {by} المهمة "{title}"',
  'notif.TASK_NOT_RECEIVED': 'أُسندت "{title}" إلى {assignee} منذ أكثر من 4 ساعات ولم تُستلم بعد',
  'tasks.dueTimeNeeded': 'اليوم والساعة مطلوبان لكل مهمة.',
  'tasks.proofTitle': 'إثبات التسليم قبل القفل', 'tasks.proofHint': 'ارفع الملف أو ضع رابط الشغل، وبعدها تُقفل المهمة.', 'tasks.proofLink': 'رابط الشغل', 'tasks.proofFile': 'أو ارفع الملف', 'tasks.proofClose': 'حفظ وقفل المهمة',
  'tasks.needReviewerTitle': 'مين هيراجع المهمة؟', 'tasks.needReviewerHint': 'لازم يتحدد المراجع قبل بداية الشغل.', 'tasks.needReviewerGo': 'حفظ وبدء',
  'tasks.bulkNoProof': '{n} من غير ملف أو رابط.', 'tasks.bulkNoReviewer': '{n} من غير مراجع.',
  'error.TASK_PROOF_REQUIRED': 'ارفع الملف أو ضع رابط الشغل قبل قفل المهمة.', 'error.TASK_REVIEWER_REQUIRED': 'حدد من سيراجع المهمة قبل بدايتها.',
  'notif.CHECKOUT_REMINDER': 'خلص وقت الشيفت ولسه ما سجلتش انصرافك. سجّله قبل ما تمشي.', 'notif.CHECKOUT_MISSED': 'يوم {date} من غير تسجيل انصراف. اطلب من المسؤول تصحيحه.',
};
