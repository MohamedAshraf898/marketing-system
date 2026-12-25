// New website leads are split evenly between the account managers who take leads: one each, in turn.
import { prisma } from '../db';

/** The next account manager in turn (null when there are none). The counter moves in one statement, so two leads at once never get the same turn. */
export async function nextAccountManager(): Promise<string | null> {
  const ams = await prisma.user.findMany({
    where: { status: 'ACTIVE', role: 'TEAM', jobRoles: { has: 'ACCOUNT_MANAGER' }, takesLeads: true },
    select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!ams.length) return null;
  const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`INSERT INTO "LeadTurn" ("id", "n") VALUES (1, 1) ON CONFLICT ("id") DO UPDATE SET "n" = "LeadTurn"."n" + 1 RETURNING "n"`;
  return ams[(Number(n) - 1) % ams.length]!.id;
}
