import { timeToMinutes, toLocalDateTime } from './time';

export type Daypart = 'peak' | 'offpeak';

export type PricingRule = {
  id: string;
  sportId: string | null;
  resourceId: string | null;
  dayOfWeek: number | null;
  startTime: string;
  endTime: string;
  daypart: Daypart;
  pricePaise: number;
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
};

export type PriceQuery = {
  resourceId: string;
  sportId: string;
  startsAt: Date;
  endsAt: Date;
  timeZone: string;
};

export type ResolvedPrice = { pricePaise: number; daypart: Daypart; ruleId: string };

/**
 * Mirrors public.resolve_price: most specific rule wins (resource > sport > venue default),
 * then a day-of-week rule over an every-day rule, then the narrowest time window.
 */
export function resolvePrice(
  rules: readonly PricingRule[],
  query: PriceQuery,
): ResolvedPrice | null {
  if (query.endsAt <= query.startsAt) return null;
  const start = toLocalDateTime(query.startsAt, query.timeZone);
  const end = toLocalDateTime(query.endsAt, query.timeZone);
  const endMinutes =
    end.date === start.date
      ? end.minutes
      : end.minutes === 0 && isNextDay(start.date, end.date)
        ? 1440
        : null;
  if (endMinutes === null) return null;

  const matches = rules.filter(
    (rule) =>
      rule.isActive &&
      (rule.resourceId === null || rule.resourceId === query.resourceId) &&
      (rule.sportId === null || rule.sportId === query.sportId) &&
      (rule.dayOfWeek === null || rule.dayOfWeek === start.dayOfWeek) &&
      (rule.validFrom === null || start.date >= rule.validFrom) &&
      (rule.validTo === null || start.date <= rule.validTo) &&
      start.minutes >= timeToMinutes(rule.startTime) &&
      endMinutes <= timeToMinutes(rule.endTime),
  );

  const best = [...matches].sort(compareSpecificity)[0];
  return best ? { pricePaise: best.pricePaise, daypart: best.daypart, ruleId: best.id } : null;
}

function isNextDay(date: string, candidate: string): boolean {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10) === candidate;
}

function compareSpecificity(a: PricingRule, b: PricingRule): number {
  const flags = (r: PricingRule) => [
    r.resourceId !== null,
    r.sportId !== null,
    r.dayOfWeek !== null,
  ];
  const [fa, fb] = [flags(a), flags(b)];
  for (let i = 0; i < fa.length; i++) {
    if (fa[i] !== fb[i]) return fa[i] ? -1 : 1;
  }
  const width = (r: PricingRule) => timeToMinutes(r.endTime) - timeToMinutes(r.startTime);
  if (width(a) !== width(b)) return width(a) - width(b);
  if (a.validFrom !== b.validFrom) {
    if (a.validFrom === null) return 1;
    if (b.validFrom === null) return -1;
    return a.validFrom > b.validFrom ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
