/**
 * Display-only price estimate. The database recalculates the real price at booking time
 * (Phase 3 `quote_price`), using the same rule:
 *   each full 24 h → day rate; leftover hours → hourly rate, capped at one day rate.
 */
export function estimate(day: number, hour: number, hours: number, capExtra = true): number {
  const h = Math.max(0, Math.ceil(hours));
  const days = Math.floor(h / 24);
  const extra = h % 24;
  const extraCost = capExtra ? Math.min(extra * hour, day) : extra * hour;
  return days * day + extraCost;
}

export const EXAMPLES: { label: string; hours: number }[] = [
  { label: '6 hours', hours: 6 },
  { label: '1 day', hours: 24 },
  { label: '1 day 4 hours', hours: 28 },
  { label: '3 days', hours: 72 },
];
