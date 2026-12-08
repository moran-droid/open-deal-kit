import { describe, expect, it } from "vitest";
import { decimalToMinor, formatMinor, parseMoneyText, parseMoneyValue } from "../src/money.js";

describe("decimalToMinor", () => {
  it("shifts with string arithmetic — no float drift", () => {
    expect(decimalToMinor("1.2", 6)).toBe(BigInt(120_000_000)); // 1.2M dollars in cents
    expect(decimalToMinor("1234")).toBe(BigInt(123_400));
    expect(decimalToMinor("0.35")).toBe(BigInt(35));
    expect(decimalToMinor("1.005", 3)).toBe(BigInt(100_500));
  });
  it("refuses sub-cent precision instead of rounding silently", () => {
    expect(decimalToMinor("1.005")).toBeNull(); // $1.005 is not a price
    expect(decimalToMinor("1.0050", 1)).toBe(BigInt(1005)); // trailing zeros are fine
  });
});

describe("parseMoneyText — currency is never defaulted", () => {
  it("reads unambiguous symbols", () => {
    expect(parseMoneyText("£450,000")).toEqual({
      kind: "amount",
      amountMinor: BigInt(45_000_000),
      currency: "GBP",
    });
    expect(parseMoneyText("€1.5M")).toMatchObject({ currency: "EUR", amountMinor: BigInt(150_000_000) });
  });
  it("a bare $ is ambiguous and needs contextual evidence", () => {
    expect(parseMoneyText("$100,000")).toMatchObject({ kind: "unparseable" });
    expect(parseMoneyText("$100,000", { currencyHint: "CAD" })).toEqual({
      kind: "amount",
      amountMinor: BigInt(10_000_000),
      currency: "CAD",
    });
  });
  it("an explicit code beats the hint", () => {
    expect(parseMoneyText("US$2m", { currencyHint: "CAD" })).toMatchObject({ currency: "USD" });
  });
  it("a bare number with no context is a parse error, not USD", () => {
    expect(parseMoneyText("350000")).toMatchObject({ kind: "unparseable" });
  });
  it("recognises disclosure phrases", () => {
    expect(parseMoneyText("Price on request")).toEqual({ kind: "on_request" });
    expect(parseMoneyText("Contact for price")).toEqual({ kind: "on_request" });
    expect(parseMoneyText("Not disclosed")).toEqual({ kind: "not_disclosed" });
    expect(parseMoneyText("N/A")).toEqual({ kind: "not_disclosed" });
    expect(parseMoneyText("")).toEqual({ kind: "not_disclosed" });
  });
  it("parses ranges into low/high", () => {
    expect(parseMoneyText("$900,000 - $1,100,000", { currencyHint: "USD" })).toEqual({
      kind: "range",
      lowMinor: BigInt(90_000_000),
      highMinor: BigInt(110_000_000),
      currency: "USD",
    });
  });
});

describe("parseMoneyValue — raw values", () => {
  it("integer major units become minor units under a determined currency", () => {
    expect(parseMoneyValue(1_400_000, { currencyHint: "USD" })).toEqual({
      kind: "amount",
      amountMinor: BigInt(140_000_000),
      currency: "USD",
    });
  });
  it("a number with no determinable currency is unparseable — never USD", () => {
    expect(parseMoneyValue(1_400_000)).toMatchObject({ kind: "unparseable" });
  });
  it("absent means not disclosed; zero means blank, not free", () => {
    expect(parseMoneyValue(undefined)).toEqual({ kind: "not_disclosed" });
    expect(parseMoneyValue(null)).toEqual({ kind: "not_disclosed" });
    expect(parseMoneyValue(0, { currencyHint: "USD" })).toEqual({ kind: "not_disclosed" });
  });
});

describe("formatMinor", () => {
  it("renders plain-English amounts for reasons", () => {
    expect(formatMinor(BigInt(140_000_000), "USD")).toBe("$1.4M");
    expect(formatMinor(BigInt(145_000_000), "USD")).toBe("$1.45M");
    expect(formatMinor(BigInt(200_000_000), "USD")).toBe("$2M");
    expect(formatMinor(BigInt(41_000_000), "USD")).toBe("$410k");
    expect(formatMinor(BigInt(45_000_000), "GBP")).toBe("£450k");
    expect(formatMinor(BigInt(75_000), "USD")).toBe("$750");
    expect(formatMinor(BigInt(10_000_000), "USD")).toBe("$100k");
  });
});
