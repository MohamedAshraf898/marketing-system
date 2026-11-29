// Types for phase 4: Meta automation and accounting.
import type { ExpenseCategory, SocialChannel } from '@shared/enums';

export interface MetaConnection {
  connected: boolean;
  metaUserName?: string | null; tokenHint?: string; connectedAt?: string; lastSyncAt?: string | null;
  lastSyncStatus?: 'ok' | 'partial' | 'error' | null; lastSyncError?: string | null; missingScopes?: string[];
}
export interface MetaAssets {
  adAccounts: Array<{ id: string; name: string; currency: string | null; active: boolean }>;
  pages: Array<{ id: string; name: string; instagram: { id: string; username: string } | null }>;
}
export interface MetaLinkRow {
  clientId: string; companyName: string;
  link: { adAccountId: string | null; adAccountName: string | null; pageId: string | null; pageName: string | null; instagramId: string | null; instagramName: string | null; currency: string | null; lastSyncAt: string | null; lastSyncError: string | null; ownToken?: boolean; tokenHint?: string | null; tokenUserName?: string | null } | null;
}
export interface AdTotals { spend: number; reach: number; impressions: number; clicks: number; conversions: number; conversionValue: number; ctr: number; cpc: number; cpm: number; roas: number }
export interface SocialSummary {
  followers: number | null; followersChange: number | null; reach: number; views: number; engagement: number; profileViews: number; linkClicks: number;
  series: Array<{ date: string; reach: number; engagement: number; views: number }>;
}
export interface SocialPostRow {
  id: string; channel: SocialChannel; permalink: string | null; caption: string | null; mediaType: string | null; thumbnailUrl: string | null; postedAt: string;
  reach: number; views: number; likes: number; comments: number; shares: number; saves: number; engagement: number; client?: string;
}
export interface MetaOverview {
  range: { from: string; to: string; days: number };
  ads: { totals: AdTotals; previous: AdTotals; series: Array<{ date: string; spend: number; clicks: number; conversions: number; impressions: number }>; campaigns: Array<AdTotals & { id: string; name: string; status: string | null }> };
  facebook: SocialSummary | null;
  instagram: SocialSummary | null;
  topPosts: SocialPostRow[];
  sync: { linkedClients: number; lastSyncAt: string | null; errors: number };
}

export interface Expense {
  id: string; date: string; category: ExpenseCategory; description: string; amount: number; vendor: string | null; notes: string | null;
  client: { id: string; companyName: string } | null; user: { id: string; name: string } | null;
}
export interface BudgetRow { clientId: string; companyName: string; budget: number | null; spent: number; percent: number | null; notes: string | null }
export interface ProfitRow { clientId: string; companyName: string; revenue: number; collected: number; directCosts: number; teamCost: number; hours: number; profit: number; margin: number | null }
export interface ProfitData {
  month: string;
  totals: { revenue: number; collected: number; expenses: number; net: number; margin: number | null; overhead: number };
  byCategory: Record<ExpenseCategory, number>;
  items: ProfitRow[];
}
export interface TrendPoint { month: string; revenue: number; collected: number; expenses: number; net: number }

/** One ad of a Meta campaign with its results in the chosen period. */
export interface AdCreativeRow {
  id: string; name: string; status: string | null; format: string | null; image: string | null;
  headline: string | null; body: string | null; callToAction: string | null;
  results: { spend: number; reach: number; impressions: number; clicks: number; ctr: number; cpc: number; cpm: number; conversions: number; conversionValue: number; roas: number };
}
export interface AdCreativesResponse { range: { from: string; to: string; days: number }; items: AdCreativeRow[] }
