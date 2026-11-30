export type PriceZoneCandidate = {
  instrumentCode: string;
  direction: "demand" | "supply";
  lowerPrice: number;
  upperPrice: number;
  quality: string;
  active: boolean;
  /** A demand zone dies below this price, a supply zone above it. */
  invalidationPrice?: number;
};

/** True once price has traded through the level that kills the zone. */
function isInvalidated(zone: PriceZoneCandidate, price: number): boolean {
  if (zone.invalidationPrice == null || !Number.isFinite(zone.invalidationPrice)) return false;
  return zone.direction === "demand" ? price < zone.invalidationPrice : price > zone.invalidationPrice;
}

/**
 * Every zone saved for one instrument, split by whether price has already
 * invalidated it. `price` is null while the quote is still loading, and then
 * nothing counts as invalidated.
 */
export function instrumentZoneSummary<Zone extends PriceZoneCandidate>(
  zones: Zone[],
  instrumentCode: string,
  price: number | null,
): { total: number; usable: number; breached: number } {
  const saved = zones.filter((zone) =>
    zone.instrumentCode === instrumentCode && zone.active && zone.quality !== "removed",
  );
  const breached = price === null ? 0 : saved.filter((zone) => isInvalidated(zone, price)).length;
  return { total: saved.length, usable: saved.length - breached, breached };
}

/**
 * The one zone the trade gate reads: a zone price is inside wins, then one whose
 * direction the COT read supports, then the most recently touched zone. A zone
 * price has invalidated never qualifies.
 */
export function chooseActiveZone<Zone extends PriceZoneCandidate>(
  zones: Zone[],
  instrumentCode: string,
  price: number | null,
  supportsDirection: (direction: Zone["direction"]) => boolean,
): Zone | null {
  const active = zones.filter((zone) =>
    zone.instrumentCode === instrumentCode
    && zone.active
    && zone.quality !== "removed"
    && (price === null || !isInvalidated(zone, price)),
  );
  if (price === null) {
    return active.find((zone) => supportsDirection(zone.direction)) ?? active[0] ?? null;
  }
  const containing = active.filter((zone) => price >= zone.lowerPrice && price <= zone.upperPrice);
  return containing.find((zone) => supportsDirection(zone.direction)) ?? containing[0] ?? active[0] ?? null;
}
