import { describe, expect, it } from "vitest";
import { dateKey } from "./time";

describe("dateKey", () => {
  it("returns an ISO date independent of locale output ordering", () => {
    expect(dateKey("2026-11-12T13:58:00.000Z", "Europe/Berlin")).toBe("2026-11-12");
    expect(dateKey("2026-11-12T23:30:00.000Z", "Europe/Berlin")).toBe("2026-11-13");
  });
});
