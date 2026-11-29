// Shopify: one store per client (orders and sales only; no customer data is read).

export interface ShopifyStore {
  shopDomain: string;
  shopName: string | null;
  currency: string | null;
  timezone: string | null;
  authType: 'token' | 'client_credentials';
  secretHint: string | null;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  createdAt: string;
}

export interface ShopifyStoreRow {
  clientId: string;
  companyName: string;
  store: ShopifyStore | null;
}

export interface ShopifyTotals {
  orders: number;
  revenue: number;
  discounts: number;
  refunds: number;
  itemsSold: number;
  cancelled: number;
  netRevenue: number;
  aov: number;
}

export interface ShopifyOverview {
  range: { from: string; to: string; days: number };
  currency: string | null;
  mixedCurrencies: boolean;
  totals: ShopifyTotals;
  previous: ShopifyTotals;
  series: Array<{ date: string; revenue: number; orders: number }>;
  topProducts: Array<{ title: string; quantity: number; revenue: number }>;
  recentOrders: Array<{ id: string; name: string; placedAt: string; total: number; refunded: number; items: number; financialStatus: string | null; cancelled: boolean; client?: string }>;
  ads: { metaSpend: number; blendedRoas: number | null; currencyMismatch: boolean };
  stores: Array<{ clientId: string; client?: string; shopName: string | null; currency: string | null; lastSyncAt: string | null; hasError: boolean; error?: string | null }>;
}
