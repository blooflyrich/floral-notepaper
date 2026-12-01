import { describe, expect, test } from "vitest";
import { hashVaultPin, isValidVaultPin, verifyVaultPin } from "./vaultPin";

describe("vaultPin", () => {
  test("accepts 4 to 6 numeric digits and rejects invalid inputs", () => {
    expect(isValidVaultPin("1234")).toBe(true);
    expect(isValidVaultPin("123456")).toBe(true);
    expect(isValidVaultPin("123")).toBe(false);
    expect(isValidVaultPin("1234567")).toBe(false);
    expect(isValidVaultPin("12ab")).toBe(false);
  });

  test("hashes and verifies vault PIN deterministically", async () => {
    const hash = await hashVaultPin("2580");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifyVaultPin("2580", hash)).toBe(true);
    expect(await verifyVaultPin("0000", hash)).toBe(false);
    expect(await verifyVaultPin("2580", "")).toBe(false);
  });
});
