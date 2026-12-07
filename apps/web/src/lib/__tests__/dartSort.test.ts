import test from "node:test";
import assert from "node:assert/strict";
import { dartSort } from "../dartSort.ts";

test("sorts like any sort", () => {
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  for (const n of [0, 1, 5, 33, 34, 200, 1000]) {
    const xs = Array.from({ length: n }, () => rand() % 50);
    assert.deepEqual(dartSort([...xs], (a, b) => a - b), [...xs].sort((a, b) => a - b));
  }
});

test("equal keys land where Dart's List.sort puts them (35 ties, checked against the Dart VM)", () => {
  const items = Array.from({ length: 35 }, (_, i) => ({ key: "9:01 PM", tag: i }));
  const tags = dartSort(items, (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((x) => x.tag);
  const expected = Array.from({ length: 35 }, (_, i) => i);
  [expected[0], expected[12]] = [expected[12], expected[0]];
  [expected[22], expected[34]] = [expected[34], expected[22]];
  assert.deepEqual(tags, expected);
});

test("up to 33 elements it is an insertion sort, so ties keep their order", () => {
  const items = Array.from({ length: 33 }, (_, i) => ({ key: i % 3, tag: i }));
  const out = dartSort(items, (a, b) => a.key - b.key);
  for (let i = 1; i < out.length; i++) if (out[i].key === out[i - 1].key) assert.ok(out[i].tag > out[i - 1].tag);
});
