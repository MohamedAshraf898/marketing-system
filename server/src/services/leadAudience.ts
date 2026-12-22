// The client machine, step 4: every week the website leads who never replied go to Meta as a Customer File custom
// audience in the agency's own ad account, for the success-story ads.
//   Who:  leads 7 to 180 days old that never booked, replied or paid, did not ask us to stop, and are NEW, NO_REPLY or
//         DEFERRED. Each upload REPLACES the whole audience (/usersreplace), so people who replied or paid since drop out.
//   How:  email and phone, normalised and SHA-256 hashed here (Meta never gets them in the clear), at most 10,000 a batch.
//   When: from the hourly cron, once 7 days have passed since the last upload; staff can also run it from the leads page.
// Settings: LEAD_AUDIENCE_AD_ACCOUNT (act_...) and a token with ads_management on that ad account: LEAD_AUDIENCE_TOKEN,
// else the agency's Meta connection (which then needs ads_management). The ad account must have accepted Meta's
// Custom Audience terms.
import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { graphPost, MetaApiError } from '../integrations/meta/graph';
import { getToken } from './meta';
import { waIdOf } from '../integrations/whatsapp';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const MINUTE = 60_000;
export const AUDIENCE_EVERY = 7 * DAY;
/** After an error (say the Custom Audience terms were not accepted yet) the next hourly run tries again, not a week later. */
export const AUDIENCE_RETRY = HOUR;
const waitAfter = (s: { lastStatus: string | null } | null) => (s?.lastStatus === 'error' ? AUDIENCE_RETRY : AUDIENCE_EVERY);
export const MIN_AGE = 7 * DAY; // the follow-ups get a week first
export const MAX_AGE = 180 * DAY;
const BATCH = 10_000;
export const AUDIENCE_NAME = 'OG - website leads who did not reply';

const env = process.env;
export const audienceAdAccount = () => {
  const v = env.LEAD_AUDIENCE_AD_ACCOUNT?.trim().replace(/^act_/, '');
  return v && /^\d+$/.test(v) ? `act_${v}` : null;
};
const audienceToken = async () => env.LEAD_AUDIENCE_TOKEN?.trim() || (await getToken().catch(() => null));
export const audienceConfigured = () => !!audienceAdAccount();

const sha = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
/** Meta's normalisation: email trimmed + lowercase; phone as digits with the country code, no leading zeros. */
export const normEmail = (e: string) => {
  const v = e.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : '';
};
export const normPhone = (p: string, waId?: string | null) => {
  const v = (waId || waIdOf(p)).replace(/\D/g, '').replace(/^0+/, '');
  return v.length >= 8 ? v : '';
};

export function audienceWhere(now = new Date()): Prisma.LeadWhereInput {
  return {
    stage: { in: ['NEW', 'NO_REPLY', 'DEFERRED'] },
    bookedAt: null, repliedAt: null, paidAt: null, optedOutAt: null,
    createdAt: { lte: new Date(now.getTime() - MIN_AGE), gte: new Date(now.getTime() - MAX_AGE) },
  };
}

/** The hashed rows [EMAIL, PHONE] for everyone in the audience now (one row per person; empty cell when missing). */
export async function audienceRows(now = new Date()): Promise<string[][]> {
  const leads = await prisma.lead.findMany({ where: audienceWhere(now), select: { email: true, phone: true, waId: true }, orderBy: { createdAt: 'desc' }, take: 50_000 });
  const seen = new Set<string>();
  const rows: string[][] = [];
  for (const l of leads) {
    const e = normEmail(l.email);
    const p = normPhone(l.phone, l.waId);
    const key = e || p;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    rows.push([e ? sha(e) : '', p ? sha(p) : '']);
  }
  return rows;
}

export type AudienceRun =
  | { status: 'not_configured' }
  | { status: 'not_due'; nextAt: Date }
  | { status: 'ok'; count: number; invalid: number; audienceId: string }
  | { status: 'error'; error: string };

const state = () => prisma.leadAudience.findUnique({ where: { id: 'singleton' } });
const save = (data: Prisma.LeadAudienceUncheckedCreateInput) =>
  prisma.leadAudience.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });

/** Uploads the audience if it is due (or `force`). Never throws: the result says what happened and it is saved. */
export async function runLeadAudience(now = new Date(), force = false): Promise<AudienceRun> {
  const account = audienceAdAccount();
  if (!account) return { status: 'not_configured' };
  const s = await state();
  if (!force && s?.lastRunAt && now.getTime() - s.lastRunAt.getTime() < waitAfter(s) - (s.lastStatus === 'error' ? 10 * MINUTE : HOUR)) {
    return { status: 'not_due', nextAt: new Date(s.lastRunAt.getTime() + waitAfter(s)) };
  }
  const token = await audienceToken();
  if (!token) {
    const error = 'No Meta token: set LEAD_AUDIENCE_TOKEN or connect Meta.';
    await save({ adAccountId: account, lastRunAt: now, lastStatus: 'error', lastError: error });
    return { status: 'error', error };
  }
  try {
    // the audience: the saved one (if it is still in this ad account), else a new one
    let audienceId = s?.adAccountId === account ? s.audienceId : null;
    if (!audienceId) {
      const created = await graphPost<{ id: string }>(`${account}/customaudiences`, token, {
        name: AUDIENCE_NAME, subtype: 'CUSTOM', customer_file_source: 'USER_PROVIDED_ONLY',
        description: 'Website leads (7-180 days) who never booked, replied or paid. Replaced every week by OG System.',
      });
      audienceId = created.id;
      await save({ adAccountId: account, audienceId });
    }

    const rows = await audienceRows(now);
    let invalid = 0;
    if (rows.length) {
      const sessionId = Number(`${Math.floor(now.getTime() / 1000)}${crypto.randomInt(100, 999)}`);
      const batches = Math.ceil(rows.length / BATCH);
      for (let i = 0; i < batches; i++) {
        const r = await graphPost<{ num_invalid_entries?: number }>(`${audienceId}/usersreplace`, token, {
          session: { session_id: sessionId, batch_seq: i + 1, last_batch_flag: i === batches - 1, estimated_num_total: rows.length },
          payload: { schema: ['EMAIL', 'PHONE'], data: rows.slice(i * BATCH, (i + 1) * BATCH) },
        });
        invalid += r.num_invalid_entries ?? 0;
      }
    }
    // an empty list is not sent (Meta cannot replace with nothing): the audience keeps last week's people
    await save({ adAccountId: account, audienceId, lastRunAt: now, lastStatus: 'ok', lastCount: rows.length, lastInvalid: invalid, lastError: null });
    return { status: 'ok', count: rows.length, invalid, audienceId };
  } catch (err) {
    const error = err instanceof MetaApiError ? err.message : 'Upload failed.';
    // the audience was deleted in Ads Manager: make a new one next time
    const gone = err instanceof MetaApiError && err.code === 100 && /does not exist|cannot be loaded|Unsupported post request/i.test(err.message);
    await save({ adAccountId: account, ...(gone ? { audienceId: null } : {}), lastRunAt: now, lastStatus: 'error', lastError: error.slice(0, 500) });
    console.error('[leads] audience upload failed', error.slice(0, 200));
    return { status: 'error', error };
  }
}

/** For the leads page. */
export async function audienceStatus(now = new Date()) {
  const s = await state();
  const account = audienceAdAccount();
  return {
    configured: !!account,
    adAccountId: account,
    audienceId: s?.adAccountId === account ? s?.audienceId ?? null : null,
    lastRunAt: s?.lastRunAt ?? null,
    lastStatus: s?.lastStatus ?? null,
    lastCount: s?.lastCount ?? null,
    lastInvalid: s?.lastInvalid ?? null,
    lastError: s?.lastError ?? null,
    nextAt: account ? (s?.lastRunAt ? new Date(s.lastRunAt.getTime() + waitAfter(s)) : now) : null,
    inAudienceNow: await prisma.lead.count({ where: audienceWhere(now) }),
  };
}
