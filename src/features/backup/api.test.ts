import { describe, expect, it } from "vitest";
import { defaultBackupFileName } from "./api";

describe("backup default filename", () => {
  it("uses Suji brand prefix instead of legacy brand name", () => {
    const fixedDate = new Date(2026, 11, 5, 21, 8, 9);
    const name = defaultBackupFileName(fixedDate);
    expect(name).toBe("素记备份-20261205-210809.zip");
    expect(name).not.toContain("花笺");
    expect(name).not.toContain("花箋");
  });
});
