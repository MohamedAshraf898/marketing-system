// A task counts as many times as it has pieces: "2 videos" in one task = 2 tasks for the person doing it.
// Every number that says how many tasks someone has / finished goes through here (lists and pages still count rows).
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** How many tasks one task counts as. Nothing written = 1. */
export const piecesOf = (t: { units?: number | null }): number => t.units ?? 1;

export const sumPieces = (rows: Array<{ units?: number | null }>): number => r2(rows.reduce((a, t) => a + piecesOf(t), 0));

/** Like prisma.task.count, but every task counts as its pieces. */
export async function countPieces(where: Prisma.TaskWhereInput): Promise<number> {
  const r = await prisma.task.aggregate({ where, _count: { _all: true, units: true }, _sum: { units: true } });
  return r2(r._count._all - r._count.units + (r._sum.units ?? 0));
}

type GroupField = 'status' | 'projectId' | 'clientId' | 'listId';
/** Pieces per value of one column. */
export async function piecesBy(field: GroupField, where: Prisma.TaskWhereInput): Promise<Array<{ key: string | null; n: number }>> {
  const rows = await prisma.task.groupBy({ by: [field], where, _count: { _all: true, units: true }, _sum: { units: true } });
  return rows.map((r) => ({ key: (r as unknown as Record<string, string | null>)[field], n: r2(r._count._all - r._count.units + (r._sum.units ?? 0)) }));
}

/** Pieces per assignee (a shared task counts for each of them). */
export async function piecesByAssignee(where: Prisma.TaskWhereInput): Promise<Array<{ key: string | null; n: number }>> {
  const rows = await prisma.taskAssignee.findMany({ where: { task: where }, select: { userId: true, task: { select: { units: true } } } });
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.userId, r2((m.get(r.userId) ?? 0) + piecesOf(r.task)));
  return [...m].map(([key, n]) => ({ key, n }));
}
