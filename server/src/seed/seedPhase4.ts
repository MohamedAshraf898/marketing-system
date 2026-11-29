import type { SocialChannel } from '@prisma/client';
import { prisma } from '../db';
import type { SeedCtx } from './ctx';

/**
 * Demo data for phase 4: Meta (Facebook / Instagram) numbers, expenses and ad budgets. Everything is labelled "(DEMO)".
 * The Meta links carry names only (no tokens), so nothing is synced until a real Meta connection is made in Meta > Setup.
 */
export async function seedPhase4(ctx: SeedCtx): Promise<void> {
  const { admin, lumen, ufuq, dayOnly } = ctx;
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const thisMonth = (day: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Math.min(day, now.getUTCDate())));

  // ── Meta links + 30 days of page / Instagram stats ──
  await prisma.metaLink.createMany({
    data: [
      { clientId: lumen.id, adAccountId: 'act_demo_lumen', pageId: 'page_demo_lumen', instagramId: 'ig_demo_lumen', adAccountName: 'Lumen Coffee Ads (DEMO)', pageName: 'Lumen Coffee Roasters (DEMO)', instagramName: 'lumen.coffee.demo', currency: 'USD', lastSyncAt: now },
      { clientId: ufuq.id, adAccountId: 'act_demo_ufuq', pageId: 'page_demo_ufuq', instagramId: 'ig_demo_ufuq', adAccountName: 'Al-Ufuq Ads (DEMO)', pageName: 'الأفق (DEMO)', instagramName: 'alufuq.demo', currency: 'USD', lastSyncAt: now },
    ],
  });
  const wave = (i: number, base: number, swing: number) => Math.round(base + swing * Math.sin(i / 3) + (i % 5) * swing * 0.15);
  const daily: Array<{ clientId: string; channel: SocialChannel; date: Date; followers: number | null; reach: number; views: number; engagement: number; profileViews: number }> = [];
  for (const [client, scale] of [[lumen, 1], [ufuq, 0.6]] as const) {
    for (let d = 29; d >= 0; d--) {
      const i = 29 - d;
      daily.push({ clientId: client.id, channel: 'FACEBOOK', date: dayOnly(d), followers: d === 0 ? Math.round(12400 * scale) : null,
        reach: wave(i, 1800 * scale, 500 * scale), views: wave(i, 3100 * scale, 800 * scale), engagement: wave(i, 140 * scale, 50 * scale), profileViews: wave(i, 60 * scale, 20 * scale) });
      daily.push({ clientId: client.id, channel: 'INSTAGRAM', date: dayOnly(d), followers: d === 0 ? Math.round(8600 * scale) : null,
        reach: wave(i, 2600 * scale, 900 * scale), views: wave(i, 5200 * scale, 1500 * scale), engagement: wave(i, 310 * scale, 120 * scale), profileViews: wave(i, 120 * scale, 40 * scale) });
    }
  }
  await prisma.socialDaily.createMany({ data: daily });

  const posts = [
    { client: lumen, channel: 'INSTAGRAM', type: 'REEL', caption: 'Cold brew season is here (DEMO)', ago: 3, reach: 9800, views: 15400, likes: 820, comments: 64, shares: 41, saves: 120 },
    { client: lumen, channel: 'INSTAGRAM', type: 'CAROUSEL_ALBUM', caption: 'Meet our roasters (DEMO)', ago: 8, reach: 5200, views: 7100, likes: 430, comments: 22, shares: 9, saves: 55 },
    { client: lumen, channel: 'FACEBOOK', type: 'PHOTO', caption: 'Spring Sale - 20% off all beans (DEMO)', ago: 5, reach: 4100, views: 6000, likes: 260, comments: 31, shares: 18, saves: 0 },
    { client: ufuq, channel: 'INSTAGRAM', type: 'REEL', caption: 'عروض رمضان (DEMO)', ago: 2, reach: 7300, views: 11800, likes: 610, comments: 48, shares: 37, saves: 90 },
    { client: ufuq, channel: 'FACEBOOK', type: 'VIDEO', caption: 'فيديو العرض الترويجي (DEMO)', ago: 11, reach: 3900, views: 6400, likes: 190, comments: 17, shares: 12, saves: 0 },
  ] as const;
  await prisma.socialPost.createMany({
    data: posts.map((p, i) => ({
      clientId: p.client.id, channel: p.channel, externalId: `demo_post_${i + 1}`, caption: p.caption, mediaType: p.type, postedAt: dayOnly(p.ago),
      reach: p.reach, views: p.views, likes: p.likes, comments: p.comments, shares: p.shares, saves: p.saves, engagement: p.likes + p.comments + p.shares + p.saves,
    })),
  });

  // ── accounting: this month's costs and ad budgets (salaries are left for the "Add this month's salaries" button) ──
  await prisma.expense.createMany({
    data: [
      { date: thisMonth(1), category: 'RENT', description: 'Office rent (DEMO)', amount: 1200, vendor: 'Smart Village', createdById: admin.id },
      { date: thisMonth(2), category: 'SOFTWARE', description: 'Adobe Creative Cloud (DEMO)', amount: 240, vendor: 'Adobe', createdById: admin.id },
      { date: thisMonth(2), category: 'SOFTWARE', description: 'Figma + Canva (DEMO)', amount: 75, vendor: 'Figma', createdById: admin.id },
      { date: thisMonth(4), category: 'FREELANCER', description: 'Voice-over for the Cold Brew reel (DEMO)', amount: 180, clientId: lumen.id, vendor: 'Freelance VO', createdById: admin.id },
      { date: thisMonth(6), category: 'FREELANCER', description: 'Arabic copy review (DEMO)', amount: 120, clientId: ufuq.id, vendor: 'Freelance editor', createdById: admin.id },
      { date: thisMonth(7), category: 'EQUIPMENT', description: 'Camera light kit (DEMO)', amount: 310, createdById: admin.id },
    ],
  });
  await prisma.adBudget.createMany({
    data: [
      { clientId: lumen.id, month, amount: 9000 },
      { clientId: ufuq.id, month, amount: 5000 },
    ],
  });
}
