// Prices of the service menu, shared by service orders (routes/catalog.ts) and lead offers (services/leadOffer.ts).
import { round2 } from './projects';

/** First payment = half the total (rounded to fils), second = whatever is left, so the two always add up to the total. */
export const splitTotal = (total: number) => {
  const deposit = round2(total / 2);
  return { deposit, balance: round2(total - deposit) };
};

/** What one unit of a menu service costs when ordered: the price, or for ad management the share of the minimum ad spend. */
export const unitPrice = (i: { price: number; priceType: string; minSpend: number | null }) =>
  i.priceType === 'PERCENT_OF_SPEND' ? round2((i.price / 100) * (i.minSpend ?? 0)) : i.price;
