import { expect, test } from "vitest";
import { radiusKm } from "../src/modules/dispatch/surge.js";

test("widens the search radius only when orders pile up", () => {
  expect(radiusKm(10)).toBe(5);
  expect(radiusKm(11)).toBe(8);
});