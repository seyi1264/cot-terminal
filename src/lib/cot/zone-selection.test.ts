import assert from "node:assert/strict";
import test from "node:test";
import { chooseActiveZone, instrumentZoneSummary, type PriceZoneCandidate } from "./zone-selection.ts";

const zones: PriceZoneCandidate[] = [
  { instrumentCode: "097741", direction: "demand", lowerPrice: 140, upperPrice: 145, quality: "fresh", active: true },
  { instrumentCode: "097741", direction: "supply", lowerPrice: 150, upperPrice: 155, quality: "fresh", active: true },
  { instrumentCode: "097741", direction: "demand", lowerPrice: 150, upperPrice: 155, quality: "fresh", active: true },
  { instrumentCode: "097741", direction: "supply", lowerPrice: 150, upperPrice: 155, quality: "removed", active: true },
];

test("an older active zone containing price is selected over a newer out-of-range zone", () => {
  const selected = chooseActiveZone(zones, "097741", 142, () => false);
  assert.equal(selected?.lowerPrice, 140);
});

test("overlapping zones prefer the direction supported by COT", () => {
  const selected = chooseActiveZone(zones, "097741", 152, (direction) => direction === "supply");
  assert.equal(selected?.direction, "supply");
});

test("inactive, removed, and other-instrument zones are excluded", () => {
  const selected = chooseActiveZone(zones, "ES", 152, () => true);
  assert.equal(selected, null);
});

const invalidating: PriceZoneCandidate[] = [
  { instrumentCode: "097741", direction: "demand", lowerPrice: 140, upperPrice: 145, quality: "fresh", active: true, invalidationPrice: 138 },
  { instrumentCode: "097741", direction: "supply", lowerPrice: 150, upperPrice: 155, quality: "fresh", active: true, invalidationPrice: 160 },
];

test("a zone price has invalidated is never used for the trade gate", () => {
  // Below the demand invalidation, only the supply zone is still live.
  assert.equal(chooseActiveZone(invalidating, "097741", 137, () => true)?.direction, "supply");
  // Above the supply invalidation, only the demand zone is still live.
  assert.equal(chooseActiveZone(invalidating, "097741", 162, () => true)?.direction, "demand");
  assert.deepEqual(instrumentZoneSummary(invalidating, "097741", 137), { total: 2, usable: 1, breached: 1 });
  assert.deepEqual(instrumentZoneSummary(invalidating, "097741", 148), { total: 2, usable: 2, breached: 0 });
});

test("without a quote every saved zone stays in play and none counts as invalidated", () => {
  assert.equal(chooseActiveZone(invalidating, "097741", null, () => false)?.direction, "demand");
  assert.deepEqual(instrumentZoneSummary(invalidating, "097741", null), { total: 2, usable: 2, breached: 0 });
});