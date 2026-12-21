import type { ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { cx } from './cx';

export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'orange' | 'teal';

const TONES: Record<Tone, { chip: string; dot: string }> = {
  neutral: { chip: 'bg-zinc-100 text-zinc-700 ring-zinc-200', dot: 'bg-zinc-400' },
  blue: { chip: 'bg-sky-50 text-sky-800 ring-sky-200', dot: 'bg-sky-500' },
  green: { chip: 'bg-emerald-50 text-emerald-800 ring-emerald-200', dot: 'bg-emerald-500' },
  amber: { chip: 'bg-amber-50 text-amber-900 ring-amber-200', dot: 'bg-amber-500' },
  red: { chip: 'bg-rose-50 text-rose-800 ring-rose-200', dot: 'bg-rose-500' },
  violet: { chip: 'bg-violet-50 text-violet-800 ring-violet-200', dot: 'bg-violet-500' },
  orange: { chip: 'bg-orange-50 text-orange-900 ring-orange-200', dot: 'bg-orange-500' },
  teal: { chip: 'bg-teal-50 text-teal-800 ring-teal-200', dot: 'bg-teal-500' },
};

export function Badge({ tone = 'neutral', dot = true, children, className }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  const c = TONES[tone];
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', c.chip, className)}>
      {dot && <span className={cx('size-1.5 rounded-full', c.dot)} />}
      {children}
    </span>
  );
}

const TONE_MAP: Record<string, Record<string, Tone>> = {
  leadStage: { NEW: 'blue', BOOKED: 'violet', MET: 'amber', INVOICED: 'orange', WON: 'green', NO_REPLY: 'neutral', NOT_FIT: 'red', DEFERRED: 'neutral' },
  leadMsg: { SENT: 'green', FAILED: 'red', SKIPPED: 'neutral' },
  leadTemp: { HOT: 'red', WARM: 'amber', COLD: 'blue' },
  clientStatus: { LEAD: 'blue', PROSPECT: 'violet', ONBOARDING: 'amber', ACTIVE: 'green', PAUSED: 'orange', CHURNED: 'red', ARCHIVED: 'neutral' },
  onboardingStatus: { NOT_STARTED: 'neutral', IN_PROGRESS: 'amber', COMPLETED: 'green' },
  projectStatus: { PLANNING: 'neutral', IN_PROGRESS: 'blue', REVIEW: 'violet', CLIENT_APPROVAL: 'amber', COMPLETED: 'green', ON_HOLD: 'orange', CANCELLED: 'red' },
  taskStatus: { TODO: 'neutral', IN_PROGRESS: 'blue', REVIEW: 'violet', BLOCKED: 'red', DONE: 'green' },
  contentStatus: { IDEA: 'neutral', DRAFT: 'blue', IN_REVIEW: 'violet', CLIENT_APPROVAL: 'amber', APPROVED: 'green', SCHEDULED: 'teal', PUBLISHED: 'green', REJECTED: 'red' },
  approvalStatus: { NOT_SUBMITTED: 'neutral', PENDING: 'amber', APPROVED: 'green', CHANGES_REQUESTED: 'red' },
  contractStatus: { DRAFT: 'neutral', ACTIVE: 'green', EXPIRING: 'amber', EXPIRED: 'red', TERMINATED: 'neutral' },
  invoiceStatus: { DRAFT: 'neutral', SENT: 'blue', PENDING: 'amber', PAID: 'green', OVERDUE: 'red', CANCELLED: 'neutral' },
  userStatus: { ACTIVE: 'green', INACTIVE: 'neutral' },
  campaignStatus: { PLANNING: 'neutral', PENDING_APPROVAL: 'amber', RUNNING: 'green', PAUSED: 'orange', COMPLETED: 'blue' },
  deliverableStatus: { DRAFT: 'neutral', PENDING_APPROVAL: 'amber', APPROVED: 'green', CHANGES_REQUESTED: 'red', PUBLISHED: 'violet' },
  decision: { PENDING: 'amber', APPROVED: 'green', CHANGES_REQUESTED: 'red' },
  requestStatus: { NEW: 'blue', IN_PROGRESS: 'violet', WAITING_CLIENT: 'amber', COMPLETED: 'green', CANCELLED: 'neutral' },
  priority: { LOW: 'neutral', NORMAL: 'blue', HIGH: 'orange', URGENT: 'red' },
  role: { ADMIN: 'violet', TEAM: 'blue', CLIENT: 'teal' },
  attendanceStatus: { PRESENT: 'green', LATE: 'amber', ABSENT: 'red', HALF_DAY: 'orange', ON_LEAVE: 'violet', DAY_OFF: 'neutral', HOLIDAY: 'teal', WFH: 'blue' },
  presence: { WORKING: 'green', ON_BREAK: 'amber', CHECKED_OUT: 'blue', NOT_CHECKED_IN: 'neutral', ABSENT: 'red', ON_LEAVE: 'violet', DAY_OFF: 'neutral', HOLIDAY: 'teal' },
  leaveStatus: { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red', CANCELLED: 'neutral' },
  complaintStatus: { NEW: 'red', IN_REVIEW: 'amber', CLOSED: 'green' },
  taskVisibility: { INTERNAL: 'neutral', CLIENT_VISIBLE: 'teal' },
};

/** Colour of a status value (for dots, calendar cells, charts). */
export const toneOf = (group: string, value: string): Tone => TONE_MAP[group]?.[value] ?? 'neutral';

/** Status badge: colour comes from the value, text is translated. */
export function StatusBadge({ group, value, className }: { group: keyof typeof TONE_MAP | string; value: string; className?: string }) {
  const { label } = useI18n();
  return (
    <Badge tone={TONE_MAP[group]?.[value] ?? 'neutral'} className={className}>
      {label(group, value)}
    </Badge>
  );
}
