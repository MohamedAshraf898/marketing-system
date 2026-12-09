import type { appealsEn } from './appeals.en';

export const appealsAr: Record<keyof typeof appealsEn, string> = {
  'att.tab.appeals': 'التظلمات',
  'appeal.appeal': 'تظلم', 'appeal.title': 'تظلم من التأخير', 'appeal.intro': 'سجّلت حضورك متأخرًا {late} يوم {date}. اكتب السبب وسيقرر المسؤول. عند قبول التظلم لا يُحتسب هذا اليوم تأخيرًا.',
  'appeal.reason': 'السبب', 'appeal.reasonHint': 'مثلًا: حادث مروري، اجتماع مع عميل خارج المكتب، مشكلة في النظام…', 'appeal.submit': 'إرسال التظلم', 'appeal.sent': 'تم إرسال التظلم',
  'appeal.excused': 'معفى', 'appeal.mine': 'تظلماتي', 'appeal.team': 'تظلمات للمراجعة', 'appeal.none': 'لا توجد تظلمات بعد. يمكنك التظلم من يوم تأخير من سجل حضورك.',
  'appeal.noneToReview': 'لا شيء للمراجعة', 'appeal.pendingCount': '{n} بانتظار القرار',
  'appeal.lateBy': 'تأخير {late} · الحضور {time}', 'appeal.approve': 'قبول', 'appeal.reject': 'رفض', 'appeal.approved': 'تم قبول التظلم وإلغاء التأخير', 'appeal.rejected': 'تم رفض التظلم',
  'appeal.withdraw': 'سحب التظلم', 'appeal.withdrawn': 'تم سحب التظلم', 'appeal.withdrawTitle': 'سحب هذا التظلم؟', 'appeal.withdrawMessage': 'يمكنك التظلم من هذا اليوم مرة أخرى لاحقًا.',
  'appeal.rejectTitle': 'رفض تظلم {name}', 'appeal.rejectReason': 'السبب (اختياري، يظهر للموظف)', 'appeal.rejectedBecause': 'السبب: {reason}',
  'appeal.reviewedBy': 'قرار {name} · {when}',
  'appeal.editedBy': 'عدّل القرار {name} · {when}', 'appeal.change': 'تعديل القرار', 'appeal.changeTitle': 'تعديل القرار على تظلم {name}',
  'appeal.changeTo': 'القرار الجديد', 'appeal.toApproved': 'قبول', 'appeal.toRejected': 'رفض', 'appeal.toPending': 'إلغاء القرار',
  'appeal.toApprovedHint': 'يُلغى التأخير في هذا اليوم.', 'appeal.toRejectedHint': 'يرجع اليوم يتحسب تأخير.', 'appeal.toPendingHint': 'يرجع التظلم لانتظار القرار، ويتحسب اليوم تأخير لحد ما حد يقرر.',
  'appeal.changeSave': 'حفظ القرار', 'appeal.changed': 'تم تعديل القرار',
  'notif.LATE_APPEAL_CHANGED': 'عدّل {by} القرار على تظلمك من التأخير يوم {date}', 'auditAction.LATE_APPEAL_CHANGED': 'تعديل قرار تظلم من التأخير',
  'notif.LATE_APPEAL_SUBMITTED': 'قدّم {by} تظلمًا من التأخير يوم {date}', 'notif.LATE_APPEAL_APPROVED': 'تم قبول تظلمك من التأخير يوم {date}', 'notif.LATE_APPEAL_REJECTED': 'تم رفض تظلمك من التأخير يوم {date}',
  'auditAction.LATE_APPEAL_SUBMITTED': 'تقديم تظلم من التأخير', 'auditAction.LATE_APPEAL_APPROVED': 'قبول تظلم من التأخير', 'auditAction.LATE_APPEAL_REJECTED': 'رفض تظلم من التأخير', 'auditAction.LATE_APPEAL_WITHDRAWN': 'سحب تظلم من التأخير',
  'auditEntity.late_appeal': 'تظلم من التأخير',
  'error.NOT_LATE': 'هذا اليوم غير مسجل كتأخير.', 'error.ALREADY_APPEALED': 'تم التظلم من هذا اليوم بالفعل.', 'error.APPEAL_TOO_OLD': 'مر على هذا اليوم أكثر من 30 يومًا، لا يمكن التظلم منه.',
};
