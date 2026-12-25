// The waiting list of the service menu. An account manager marks a service "full": no payment link is made or opened
// for it, whoever asks goes on its waiting list, and the ads and management people are told so they slow its ads down.
import { prisma } from '../db';
import { notify } from './notifications';
import { parseLines } from './orderPricing';

/** Puts the client on each service's list, once while they wait. */
export async function addToWaiting(clientId: string, serviceIds: string[], leadId: string | null = null): Promise<void> {
  for (const serviceId of new Set(serviceIds)) {
    if (await prisma.serviceWaiting.findFirst({ where: { serviceId, clientId, doneAt: null }, select: { id: true } })) continue;
    await prisma.serviceWaiting.create({ data: { serviceId, clientId, leadId } });
  }
}

/** Of these services, the ones that are full now. */
export const fullAmong = (serviceIds: string[]) =>
  prisma.serviceItem.findMany({ where: { id: { in: serviceIds }, fullAt: { not: null } }, select: { id: true, name: true, nameAr: true } });

export const fullInOrder = (order: { items: string }) => fullAmong(parseLines(order.items).map((l) => l.serviceId));

/** Administrators, operations managers, media buyers and account managers (sales). */
export async function tellAvailability(item: { id: string; name: string; nameAr: string | null }, full: boolean, actorId: string): Promise<void> {
  const [staff, waiting] = await Promise.all([
    prisma.user.findMany({ where: { status: 'ACTIVE', OR: [{ role: 'ADMIN' }, { role: 'TEAM', jobRoles: { hasSome: ['OPERATIONS_MANAGER', 'MEDIA_BUYER', 'ACCOUNT_MANAGER'] } }] }, select: { id: true } }),
    prisma.serviceWaiting.count({ where: { serviceId: item.id, doneAt: null } }),
  ]);
  await notify(staff.map((u) => u.id), { type: full ? 'SERVICE_FULL' : 'SERVICE_AVAILABLE', entity: 'service_item', entityId: item.id, data: { name: item.nameAr || item.name, waiting } }, actorId);
}
