import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";
import { expect } from "vitest";
import { evaluateExpression, isValidOperation } from "@/lib/game/numbers";

const smallTile = gen.int({ min: 1, max: 10 });
const distinctOffset = gen.int({ min: 1, max: 9 });

propTest(
  "equal tiles cannot be subtracted even inside a positive expression",
  { seed: 20261231, maxRuns: 100 },
  property(smallTile, distinctOffset, (a, offset) => {
    const b = ((a - 1 + offset) % 10) + 1;
    const tiles = [a, a, b];
    expect(isValidOperation(a, a, "-")).toBe(false);
    expect(evaluateExpression(`(${a}-${a})+${b}`, tiles).valid).toBe(false);
  }).example([1, 1]),
);

propTest(
  "grouped positive arithmetic consumes available tiles and yields the expected result",
  { seed: 20261231, maxRuns: 100 },
  property(smallTile, distinctOffset, (a, offset) => {
    const b = ((a - 1 + offset) % 10) + 1;
    const tiles = [a, a, b];
    const result = evaluateExpression(`(${a}+${a})*${b}`, tiles);
    expect(result.valid).toBe(true);
    expect(result.result).toBe(2 * a * b);
    expect(result.usedNumbers).toEqual(tiles);
    expect(evaluateExpression(`(${a}+${a})*${b}`, [a, b]).valid).toBe(false);
  }),
);
