import { describe, expect, it } from "vitest";
import { applyBps, formatMoney, fromMajor, splitByBps, toMajor, ZERO } from "@/lib/money";

describe("money", () => {
  describe("fromMajor / toMajor", () => {
    it("round-trips dollars to cents without float drift", () => {
      // 0.1 + 0.2 problems are exactly what integer cents exist to prevent.
      expect(fromMajor(0.1) + fromMajor(0.2)).toBe(30n);
      expect(fromMajor("19.99")).toBe(1999n);
      expect(toMajor(1999n)).toBe(19.99);
    });

    it("rounds to the nearest cent", () => {
      expect(fromMajor(1.006)).toBe(101n);
      expect(fromMajor(1.004)).toBe(100n);
    });

    it("documents the float literal caveat", () => {
      // 1.005 is not representable as a double — the nearest value is
      // 1.00499999999999989, so it correctly rounds down. This is a property of
      // the caller's input, not of the conversion, and it is exactly why money
      // should arrive here as a string wherever a user typed it.
      expect(fromMajor(1.005)).toBe(100n);
      expect(fromMajor("1.005")).toBe(100n);
      // Strings sidestep the problem for values that *are* representable.
      expect(fromMajor("0.07")).toBe(7n);
      expect(fromMajor(0.07)).toBe(7n);
    });
  });

  describe("applyBps", () => {
    it("computes basis points with half-up rounding", () => {
      expect(applyBps(10_000n, 1000)).toBe(1000n); // 10% of $100
      expect(applyBps(999n, 1000)).toBe(100n); // 99.9 -> 100
      expect(applyBps(994n, 1000)).toBe(99n); // 99.4 -> 99
    });

    it("returns zero for a zero rate", () => {
      expect(applyBps(50_000n, 0)).toBe(ZERO);
    });

    it("rejects a negative rate", () => {
      expect(() => applyBps(100n, -1)).toThrow();
    });
  });

  describe("splitByBps", () => {
    it("conserves the total exactly", () => {
      const shares = splitByBps(10_000n, [5000, 3000, 2000]);
      expect(shares).toEqual([5000n, 3000n, 2000n]);
      expect(shares.reduce((a, b) => a + b, ZERO)).toBe(10_000n);
    });

    it("never loses a cent to rounding", () => {
      // 100 / 3 does not divide evenly; the remainder must still be allocated.
      const shares = splitByBps(100n, [3333, 3333, 3334]);
      expect(shares.reduce((a, b) => a + b, ZERO)).toBe(100n);
    });

    it("gives rounding dust to the largest weight first", () => {
      const shares = splitByBps(10n, [5000, 3000, 2000]);
      expect(shares.reduce((a, b) => a + b, ZERO)).toBe(10n);
      // Top place absorbs the extra cent — the convention players expect.
      expect(shares[0]).toBeGreaterThanOrEqual(shares[1]);
    });

    it("conserves across a wide sweep of totals", () => {
      const weights = [5000, 2500, 1500, 700, 300];
      for (let total = 0n; total < 500n; total += 7n) {
        const shares = splitByBps(total, weights);
        expect(shares.reduce((a, b) => a + b, ZERO)).toBe(total);
        expect(shares.every((s) => s >= ZERO)).toBe(true);
      }
    });

    it("rejects weights that sum to zero", () => {
      expect(() => splitByBps(100n, [0, 0])).toThrow();
    });
  });

  describe("formatMoney", () => {
    it("drops decimals on whole amounts", () => {
      expect(formatMoney(2500n)).toBe("$25");
      expect(formatMoney(2550n)).toBe("$25.50");
    });

    it("handles negatives and explicit signs", () => {
      expect(formatMoney(-2500n)).toBe("-$25");
      expect(formatMoney(2500n, { signed: true })).toBe("+$25");
    });

    it("can force decimals", () => {
      expect(formatMoney(2500n, { forceDecimals: true })).toBe("$25.00");
    });
  });
});
