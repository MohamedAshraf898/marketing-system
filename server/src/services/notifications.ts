import type { Permission } from '../../../shared/src/permissions';
import { effectivePermissions } from '../authz/permissions';
import { prisma } from '../db';
import '../integrations/email';
import '../integrations/webPush';
import { dispatchToChannels, hasChannels } from '../integrations/registry';

export interface NotificationInput {
  type: string; // NEW_REQUEST | DELIVERABLE_SUBMITTED | DELIVERABLE_APPROVED | CHANGES_REQUESTED | REQUEST_STATUS_CHANGED | REQUEST_ASSIGNED | NEW_COMMENT
  // phase 2: TASK_ASSIGNED | TASK_DUE_SOON | TASK_OVERDUE | CONTRACT_EXPIRING | INVOICE_OVERDUE | REPORT_AVAILABLE (each needs a 'notif.<TYPE>' text)
  // phase 3: TASK_MENTION | TASK_STATUS_CHANGED | TASK_REVIEW | TASK_UPDATED | TASK_DEPENDENCY_DONE | TASK_APPROVAL_REQUESTED | TASK_AUTOMATION
  //          LEAVE_REQUESTED | LEAVE_APPROVED | LEAVE_REJECTED | ATTENDANCE_CORRECTED
  //          LATE_APPEAL_SUBMITTED | LATE_APPEAL_APPROVED | LATE_APPEAL_REJECTED | LATE_APPEAL_CHANGED
  entity: 'deliverable' | 'request' | 'campaign' | 'task' | 'project' | 'contract' | 'invoice' | 'report' | 'content' | 'client' | 'leave' | 'attendance' | 'late_appeal' | 'chat' | 'staff_request' | 'job_book' | 'service_order' | 'team_chat' | 'complaint' | 'lead' | 'service_item';
  entityId: string;
  data: Record<string, unknown>;
}

/** Active admins + team members assigned to the client (or the specific campaign). */
export async function staffRecipients(clientId: string, campaignId?: string | null): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      OR: [
        { role: 'ADMIN' },
        { role: 'TEAM', clientAssignments: { some: { clientId } } },
        ...(campaignId ? [{ role: 'TEAM' as const, campaignAssignments: { some: { campaignId } } }] : []),
      ],
    },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

/** Active staff holding a permission (ADMIN always), e.g. everyone who may approve leave. */
export async function permissionRecipients(perm: Permission): Promise<string[]> {
  const users = await prisma.user.findMany({ where: { status: 'ACTIVE', role: { in: ['ADMIN', 'TEAM'] } }, select: { id: true, role: true, permissions: true, jobRole: true, jobRoles: true } });
  return users.filter((u) => effectivePermissions(u).has(perm)).map((u) => u.id);
}

export async function clientRecipients(clientId: string): Promise<string[]> {
  const users = await prisma.user.findMany({ where: { role: 'CLIENT', clientId, status: 'ACTIVE' }, select: { id: true } });
  return users.map((u) => u.id);
}

/** Stores an in-app notification for each recipient (never the actor) and hands it to future channels. */
export async function notify(recipientIds: string[], input: NotificationInput, actorId: string): Promise<void> {
  const ids = [...new Set(recipientIds)].filter((id) => id !== actorId);
  if (ids.length === 0) return;
  try {
    await prisma.notification.createMany({
      data: ids.map((userId) => ({
        userId,
        type: input.type,
        entity: input.entity,
        entityId: input.entityId,
        data: JSON.stringify(input.data),
      })),
    });
    // Email (when configured). Awaited, not fire-and-forget: Cloudflare Workers stop unfinished work after the response.
    if (hasChannels()) {
      const users = await prisma.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, name: true, email: true, locale: true, role: true } });
      await Promise.all(
        users.map((u) =>
          dispatchToChannels({ recipient: { id: u.id, name: u.name, email: u.email, role: u.role }, locale: u.locale, type: input.type, data: input.data, entity: input.entity, entityId: input.entityId }),
        ),
      ).catch((err) => console.error('[notify] channels failed', err));
    }
  } catch (err) {
    console.error('[notify] failed', err);
  }
}
