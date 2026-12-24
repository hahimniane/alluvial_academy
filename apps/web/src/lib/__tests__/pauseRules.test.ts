import test from "node:test";
import assert from "node:assert/strict";
import { coveredByPausedSeries, isMissingClassError } from "../pauseRules.ts";

const paused = new Set(["cEM81Kfan6L5Sh4vlO7c", "PZaS1MrYwS6V3p2Y8xtU"]);

test("a copy of a paused series is left to the series", () => {
  assert.equal(coveredByPausedSeries("cEM81Kfan6L5Sh4vlO7c", paused), true);
  assert.equal(coveredByPausedSeries(" PZaS1MrYwS6V3p2Y8xtU ", paused), true);
});

test("hand-booked classes and other series are still cancelled by hand", () => {
  assert.equal(coveredByPausedSeries("", paused), false);
  assert.equal(coveredByPausedSeries(undefined, paused), false);
  assert.equal(coveredByPausedSeries(null, paused), false);
  assert.equal(coveredByPausedSeries("someOtherSeries", paused), false);
});

test("a class deleted since the preview is recognised", () => {
  assert.equal(isMissingClassError({ code: "not-found", message: "x" }), true);
  assert.equal(
    isMissingClassError(new Error("No document to update: projects/p/databases/(default)/documents/teaching_shifts/tpl_x_1")),
    true,
  );
});

test("other failures still stop the pause", () => {
  assert.equal(isMissingClassError({ code: "permission-denied", message: "Missing or insufficient permissions." }), false);
  assert.equal(isMissingClassError(new Error("network down")), false);
  assert.equal(isMissingClassError(null), false);
  assert.equal(isMissingClassError("not-found"), false);
});
