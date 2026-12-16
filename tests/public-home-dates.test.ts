import { describe, expect, it } from "vitest";
import {
  dayKey,
  eventOnDay,
  eventWhen,
  eventWhere,
  mondayFor,
  shiftDay,
  validDay,
} from "../src/features/public-home/dates";
import type { ClubEvent } from "../src/types/domain";

const event: ClubEvent = {
  id: "festival",
  code: "festival",
  title: "Hội xuân",
  description: "",
  starts_at: "2026-12-31T15:00:00Z",
  ends_at: "2027-01-01T17:00:00Z",
  status: "published",
  venue_name: "",
  address: "Sân trường",
  directions: "",
  place_id: "",
  maps_url: "",
  latitude: null,
  longitude: null,
  created_at: "2026-09-30T17:00:00Z",
  updated_at: "2026-09-30T17:00:00Z",
};

describe("public calendar in Ho Chi Minh City time", () => {
  it("starts a Monday in Viet Nam while it is still Sunday in UTC", () => {
    const local = dayKey(Date.parse("2026-12-27T17:01:00Z"));
    expect(local).toBe("2026-12-28");
    expect(mondayFor(local)).toBe(local);
    expect(mondayFor("2027-01-03")).toBe(local);
    expect(shiftDay(local, 7)).toBe("2027-01-04");
    expect(shiftDay("2024-03-01", -1)).toBe("2024-02-29");
  });

  it("rejects impossible and noncanonical URL day filters", () => {
    expect(validDay("2024-02-29")).toBe(true);
    for (const value of [
      "",
      "2026-02-29",
      "0000-01-01",
      "9999-12-31",
      "2026-05",
      "2026-1-1",
      "10/20/26",
      "2026-13-01",
    ])
      expect(validDay(value)).toBe(false);
  });

  it("covers every day of a spanning event but excludes its midnight ending", () => {
    expect(eventOnDay(event, "2026-12-30")).toBe(false);
    expect(eventOnDay(event, "2026-12-31")).toBe(true);
    expect(eventOnDay(event, "2027-01-01")).toBe(true);
    expect(eventOnDay(event, "2027-01-02")).toBe(false);
    expect(eventWhen(event)).toBe("31/12/2026 · 22:00 đến 02/01/2027 · 00:00");
  });

  it("uses creation dates only for greetings and never displays a stale venue", () => {
    const greeting = { ...event, event_type: "congratulation" } as const;
    expect(eventOnDay(greeting, "2026-10-01")).toBe(true);
    expect(eventOnDay(greeting, "2026-12-31")).toBe(false);
    expect(eventWhere(greeting)).toBe("");
    expect(eventWhen(greeting)).toBe("Ngày tạo: 01/10/2026");
  });

  it("does not invent a schedule for an unscheduled invitation", () => {
    const noTime = { ...event, starts_at: null, ends_at: null };
    expect(eventOnDay(noTime, "2026-10-01")).toBe(false);
    expect(eventWhen(noTime)).toBe("Chưa có lịch");
    expect(eventWhere(noTime)).toBe("Sân trường");
    expect(eventWhere({ ...noTime, address: "" })).toBe(
      "Địa điểm sẽ được thông báo",
    );
  });
});
