// Late appeals (تظلم): a team member contests being marked late; an approver accepts or rejects it.
export const appealsEn = {
  'att.tab.appeals': 'Late appeals',
  'appeal.appeal': 'Appeal', 'appeal.title': 'Appeal this late day', 'appeal.intro': 'You checked in {late} late on {date}. Explain why and an administrator will decide. If it is approved, this day no longer counts as late.',
  'appeal.reason': 'Reason', 'appeal.reasonHint': 'For example: traffic accident, client meeting outside the office, system problem…', 'appeal.submit': 'Send appeal', 'appeal.sent': 'Appeal sent',
  'appeal.excused': 'Excused', 'appeal.mine': 'My appeals', 'appeal.team': 'Appeals to review', 'appeal.none': 'No appeals yet. You can appeal a late day from your attendance history.',
  'appeal.noneToReview': 'Nothing to review', 'appeal.pendingCount': '{n} waiting for a decision',
  'appeal.lateBy': '{late} late · checked in {time}', 'appeal.approve': 'Accept', 'appeal.reject': 'Reject', 'appeal.approved': 'Appeal accepted - the lateness was removed', 'appeal.rejected': 'Appeal rejected',
  'appeal.withdraw': 'Withdraw', 'appeal.withdrawn': 'Appeal withdrawn', 'appeal.withdrawTitle': 'Withdraw this appeal?', 'appeal.withdrawMessage': 'You can appeal this day again later.',
  'appeal.rejectTitle': 'Reject the appeal from {name}', 'appeal.rejectReason': 'Reason (optional, shown to them)', 'appeal.rejectedBecause': 'Reason: {reason}',
  'appeal.reviewedBy': 'Decided by {name} · {when}',
  'notif.LATE_APPEAL_SUBMITTED': '{by} appealed being late on {date}', 'notif.LATE_APPEAL_APPROVED': 'Your late appeal for {date} was accepted', 'notif.LATE_APPEAL_REJECTED': 'Your late appeal for {date} was rejected',
  'auditAction.LATE_APPEAL_SUBMITTED': 'Late appeal sent', 'auditAction.LATE_APPEAL_APPROVED': 'Late appeal accepted', 'auditAction.LATE_APPEAL_REJECTED': 'Late appeal rejected', 'auditAction.LATE_APPEAL_WITHDRAWN': 'Late appeal withdrawn',
  'auditEntity.late_appeal': 'Late appeal',
  'error.NOT_LATE': 'This day is not marked late.', 'error.ALREADY_APPEALED': 'This day was already appealed.', 'error.APPEAL_TOO_OLD': 'This day is too old to appeal (30 days).',
};
