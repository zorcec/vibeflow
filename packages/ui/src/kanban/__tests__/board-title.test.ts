import { describe, expect, it } from "vitest";
import { formatBoardTitle } from "../utils";

describe("formatBoardTitle", () => {
  it("falls back to the static shell title when the name is missing", () => {
    expect(formatBoardTitle(undefined)).toBe("Vibeflow — Board");
    expect(formatBoardTitle(null)).toBe("Vibeflow — Board");
    expect(formatBoardTitle("")).toBe("Vibeflow — Board");
    expect(formatBoardTitle("   ")).toBe("Vibeflow — Board");
  });

  it("puts the project first so truncated tabs keep the unique part", () => {
    expect(formatBoardTitle("acme")).toBe("Acme — Vibeflow Board");
    expect(formatBoardTitle("vibeflow")).toBe("Vibeflow — Vibeflow Board");
  });

  it("trims whitespace and capitalizes like the header", () => {
    expect(formatBoardTitle("  acme board  ")).toBe(
      "Acme board — Vibeflow Board",
    );
  });

  it("leaves the rest of the name untouched", () => {
    expect(formatBoardTitle("Vibeflow-private-monorepo")).toBe(
      "Vibeflow-private-monorepo — Vibeflow Board",
    );
  });

  it("appends the dev suffix in dev mode", () => {
    expect(formatBoardTitle("acme", { dev: true })).toBe(
      "Acme — Vibeflow Board (dev)",
    );
    expect(formatBoardTitle("", { dev: true })).toBe(
      "Vibeflow — Board (dev)",
    );
  });
});
