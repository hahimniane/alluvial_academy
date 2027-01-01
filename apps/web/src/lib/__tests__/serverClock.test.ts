import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CLOCK_TOLERANCE_MS,
  deviceClockOffsetMs,
  offsetFromResponse,
  resetServerClockForTests,
  settleOffset,
  trueNow,
} from "../serverClock.ts";

const MIN = 60_000;
// The server says 18:00:00; the request took 200 ms around it.
const HEADER = "Fri, 01 Jan 2027 18:00:00 GMT";
const SERVER = Date.parse(HEADER);

const response = (deviceMsAtMiddle: number, over: Partial<Parameters<typeof offsetFromResponse>[0]> = {}) =>
  offsetFromResponse({
    sentAtMs: deviceMsAtMiddle - 100,
    receivedAtMs: deviceMsAtMiddle + 100,
    dateHeader: HEADER,
    ageHeader: null,
    ...over,
  });

test("a computer five minutes slow is measured as five minutes behind", () => {
  const offset = response(SERVER - 5 * MIN);
  assert.equal(offset, 5 * MIN + 500);
});

test("a computer that is fast is measured as ahead", () => {
  assert.equal(response(SERVER + 3 * MIN), -3 * MIN + 500);
});

test("a computer that is right reads as within a second", () => {
  const offset = response(SERVER + 400);
  assert.ok(offset !== null && Math.abs(offset) < 1000);
});

test("a response that says nothing reliable about the time is not used", () => {
  assert.equal(response(SERVER, { dateHeader: null }), null);
  assert.equal(response(SERVER, { dateHeader: "not a date" }), null);
  // A copy stored on the way: its date may be when it was stored.
  assert.equal(response(SERVER, { ageHeader: "120" }), null);
  assert.equal(response(SERVER, { ageHeader: "0" }), response(SERVER));
  // Too slow to say when the server answered.
  assert.equal(offsetFromResponse({ sentAtMs: SERVER, receivedAtMs: SERVER + 9_000, dateHeader: HEADER, ageHeader: null }), null);
  // The computer's clock was changed while the request was out.
  assert.equal(offsetFromResponse({ sentAtMs: SERVER, receivedAtMs: SERVER - 50, dateHeader: HEADER, ageHeader: null }), null);
});

test("a computer that is close enough is never corrected", () => {
  assert.equal(settleOffset(800, null, 0), 0);
  assert.equal(settleOffset(-CLOCK_TOLERANCE_MS, null, 0), 0);
  // It was off before and has been put right: the old correction is dropped.
  assert.equal(settleOffset(1200, null, 5 * MIN), 0);
});

test("a computer that is off is corrected only when a second look agrees", () => {
  assert.equal(settleOffset(5 * MIN, 5 * MIN + 800, 0), 5 * MIN + 400);
  assert.equal(settleOffset(-3 * MIN, -3 * MIN - 600, 0), -3 * MIN - 300);
  // No second answer, or one that disagrees: nothing changes.
  assert.equal(settleOffset(5 * MIN, null, 0), 0);
  assert.equal(settleOffset(5 * MIN, 2 * MIN, 0), 0);
  assert.equal(settleOffset(5 * MIN, 2 * MIN, 4 * MIN), 4 * MIN);
});

test("no answer at all keeps the correction already in use", () => {
  assert.equal(settleOffset(null, null, 0), 0);
  assert.equal(settleOffset(null, null, 5 * MIN), 5 * MIN);
});

test("the corrected time is the computer's time plus what it is behind", () => {
  resetServerClockForTests(5 * MIN);
  assert.equal(deviceClockOffsetMs(), 5 * MIN);
  const before = Date.now();
  const corrected = trueNow().getTime();
  const after = Date.now();
  assert.ok(corrected >= before + 5 * MIN && corrected <= after + 5 * MIN);
  resetServerClockForTests();
  assert.ok(Math.abs(trueNow().getTime() - Date.now()) < 50);
});
