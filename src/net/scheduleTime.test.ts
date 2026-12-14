import { describe, expect, test } from "bun:test";
import { nextTime, parseWhen, plainOf, zoneOk } from "./scheduleTime";

const AMS = "Europe/Amsterdam";
const at = (iso: string) => Date.parse(iso);
/** The next `n` times, as local clock text of the zone. */
const times = (cron: string, tz: string, from: string, n: number) => {
  const out: string[] = []; let t = at(from);
  for (let i = 0; i < n; i++) { t = nextTime(cron, tz, t)!; out.push(new Date(t).toISOString().slice(0, 16)); }
  return out;
};

describe("when: plain words and cron text", () => {
  const PLAIN: [string, string][] = [
    ["every day at 08:00", "0 8 * * *"],
    ["weekdays at 08:00", "0 8 * * 1-5"],
    ["weekends at 10:15", "15 10 * * 0,6"],
    ["every Monday at 09:30", "30 9 * * 1"],
    ["every Monday and Thursday at 09:30", "30 9 * * 1,4"],
    ["every Monday, Thursday and Sunday at 09:30", "30 9 * * 0,1,4"],
    ["every 15 minutes", "*/15 * * * *"],
    ["every hour", "0 * * * *"],
    ["every 2 hours", "0 */2 * * *"],
    ["every month on day 1 at 09:00", "0 9 1 * *"],
  ];
  for (const [text, cron] of PLAIN) test(`${text} <-> ${cron}`, () => {
    expect(parseWhen(text)).toEqual({ cron, text });
    expect(parseWhen(cron)).toEqual({ cron, text });
  });
  test("case, spaces and a one-digit hour do not matter", () => {
    expect(parseWhen("  Every  Day at 8:05 ")).toEqual({ cron: "5 8 * * *", text: "every day at 08:05" });
    for (const w of ["every monday and thursday at 9:30", "EVERY MONDAY AND THURSDAY AT 09:30"]) expect(parseWhen(w)).toEqual({ cron: "30 9 * * 1,4", text: "every Monday and Thursday at 09:30" });
  });
  test("the same days written another way give the same plain form", () => {
    expect(plainOf("0 8 * * 1,2,3,4,5")).toBe("weekdays at 08:00");
    expect(plainOf("0 8 * * 6-7")).toBe("weekends at 08:00");
    expect(plainOf("0,30 * * * *")).toBe("every 30 minutes");
  });
  test("cron text with no plain form has text null", () => {
    expect(parseWhen("0  8,17 * * 1-5")).toEqual({ cron: "0 8,17 * * 1-5", text: null });
    for (const c of ["0 8 */2 * *", "0 8 1 * 1", "0 8 * 3 *", "5 */2 * * *", "*/7 * * * *"]) expect([c, plainOf(c)]).toEqual([c, null]);
  });
  test("what cannot be read gives one sentence, not a guess", () => {
    for (const bad of ["", "tomorrow", "every day", "every day at 24:00", "every day at 8:60", "every 7 hours", "every 45 minutes", "every blueday at 08:00", "every month on day 32 at 09:00", "61 * * * *", "0 8 * * MON", "0 0 31 2 *"]) {
      const r = parseWhen(bad);
      expect([bad, "error" in r && r.error.length > 10]).toEqual([bad, true]);
    }
  });
  // the editor prints the text as it is: it says the fault and the limit
  const WRONG: [string, string][] = [
    ["0 25 * * *", "The hour is 25. It must be 0 to 23."],
    ["every day at 25:00", "The hour is 25. It must be 0 to 23."],
    ["every day at 8:60", "The minute is 60. It must be 0 to 59."],
    ["every month on day 32 at 09:00", "The day is 32. It must be 1 to 31."],
    ["0 8 * 1-13 *", "The month is 13. It must be 1 to 12."],
    ["0 8 * *", "Cron text has 5 fields: minute, hour, day, month, weekday. This one has 4."],
    ["0 8 * * MON", 'The weekday "mon" is not clear. Use numbers from 0 to 7, such as 3 or 1-5.'],
    ["0 8-5 * * *", 'The hour "8-5" is not clear. Use numbers from 0 to 23, such as 3 or 1-5.'],
    ["*/0 * * * *", 'The minute "*/0" is not clear. Use numbers from 0 to 59, such as 3 or 1-5.'],
    ["every 7 hours", '"Every 7 hours" does not fit the clock. Use 2, 3, 4, 6, 8 or 12 hours.'],
    ["tomorrow", "agentnet does not know this time. Start from an example, or write cron text."],
    ["8:00", "agentnet does not know this time. Start from an example, or write cron text."],
  ];
  for (const [when, error] of WRONG) test(`"${when}" says what is wrong`, () => expect(parseWhen(when)).toEqual({ error }));
});

describe("next time in a zone", () => {
  test("strictly after `from`, by the clock of the zone, not of the machine", () => {
    expect(times("0 8 * * *", AMS, "2026-12-12T06:59:59Z", 2)).toEqual(["2026-12-12T07:00", "2026-12-13T07:00"]);
    expect(times("0 8 * * *", AMS, "2026-12-12T07:00:00Z", 1)).toEqual(["2026-12-13T07:00"]);
    expect(times("0 8 * * *", "America/New_York", "2026-12-12T06:59:59Z", 1)).toEqual(["2026-12-12T13:00"]);
    expect(times("30 23 * * 1", "Asia/Tokyo", "2026-12-12T00:00:00Z", 1)).toEqual(["2026-12-14T14:30"]);
  });
  test("every day at 08:00 stays 08:00 across both clock changes", () => {
    expect(times("0 8 * * *", AMS, "2027-03-26T12:00:00Z", 3)).toEqual(["2027-03-27T07:00", "2027-03-28T06:00", "2027-03-29T06:00"]);
    expect(times("0 8 * * *", AMS, "2027-10-29T12:00:00Z", 3)).toEqual(["2027-10-30T06:00", "2027-10-31T07:00", "2027-11-01T07:00"]);
  });
  test("a time that does not exist in March runs one hour later on the clock, once", () => {
    expect(times("30 2 * * *", AMS, "2027-03-27T12:00:00Z", 2)).toEqual(["2027-03-28T01:30", "2027-03-29T00:30"]); // 03:30, then 02:30 summer time
    expect(times("0 2,3 * * *", AMS, "2027-03-27T12:00:00Z", 2)).toEqual(["2027-03-28T01:00", "2027-03-29T00:00"]); // both are 03:00 that day: one run
  });
  test("a time that comes twice in October runs the first time only", () => {
    expect(times("30 2 * * *", AMS, "2027-10-30T12:00:00Z", 2)).toEqual(["2027-10-31T00:30", "2027-11-01T01:30"]);
    expect(times("30 2 * * *", AMS, "2027-10-31T00:45:00Z", 1)).toEqual(["2027-11-01T01:30"]);
  });
  test("every hour and every 30 minutes follow real time through both changes", () => {
    expect(times("0 * * * *", AMS, "2027-10-30T23:30:00Z", 4)).toEqual(["2027-10-31T00:00", "2027-10-31T01:00", "2027-10-31T02:00", "2027-10-31T03:00"]);
    expect(times("0 * * * *", AMS, "2027-03-27T23:30:00Z", 3)).toEqual(["2027-03-28T00:00", "2027-03-28T01:00", "2027-03-28T02:00"]);
    expect(times("*/30 * * * *", AMS, "2027-10-31T00:15:00Z", 4)).toEqual(["2027-10-31T00:30", "2027-10-31T01:00", "2027-10-31T01:30", "2027-10-31T02:00"]);
  });
  test("day 31 skips the short months; a step in the day field counts", () => {
    expect(times("0 9 31 * *", "UTC", "2027-01-31T10:00:00Z", 2)).toEqual(["2027-03-31T09:00", "2027-05-31T09:00"]);
    expect(times("0 9 */10 * *", "UTC", "2027-01-01T10:00:00Z", 3)).toEqual(["2027-01-11T09:00", "2027-01-21T09:00", "2027-01-31T09:00"]);
  });
  test("a time that never comes is null; a zone that does not exist is refused", () => {
    expect(nextTime("0 0 31 2 *", "UTC", at("2027-01-01T00:00:00Z"))).toBeNull();
    expect(nextTime("nope", "UTC", 0)).toBeNull();
    expect([zoneOk(AMS), zoneOk("UTC"), zoneOk("Mars/Base"), zoneOk(""), zoneOk(7)]).toEqual([true, true, false, false, false]);
  });
});
