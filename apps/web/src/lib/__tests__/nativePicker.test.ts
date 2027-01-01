import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { openNativePicker } from "../nativePicker.ts";

test("opens the input's own picker", () => {
  let opened = 0;
  openNativePicker({ showPicker: () => void (opened += 1) });
  assert.equal(opened, 1);
});

test("a browser that refuses leaves the click to the browser", () => {
  assert.doesNotThrow(() =>
    openNativePicker({
      showPicker: () => {
        throw new Error("NotAllowedError");
      },
    }),
  );
});

test("a browser without showPicker is left alone too", () => {
  assert.doesNotThrow(() => openNativePicker({} as unknown as HTMLInputElement));
});

// A date or time input laid invisibly over a label is a box the user clicks
// anywhere. Chrome opens the calendar only from the input's own small icon,
// which the box hides, so every such input has to open the picker itself.
const srcRoot = fileURLToPath(new URL("../../", import.meta.url));

function componentFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "__tests__" || name === "node_modules") return [];
    if (statSync(path).isDirectory()) return componentFiles(path);
    return name.endsWith(".tsx") ? [path] : [];
  });
}

function invisiblePickerInputs(source: string): string[] {
  return (source.match(/<input\b[\s\S]*?\/>/g) ?? []).filter(
    (tag) =>
      /type="(date|time|month|week|datetime-local)"/.test(tag) &&
      /\bopacity-0\b/.test(tag) &&
      // An input a button opens through a ref is not clicked itself.
      !/\bpointer-events-none\b/.test(tag),
  );
}

test("the scan recognises an invisible date box", () => {
  const box = `<label><input type="date" value={v} onChange={(e) => pick(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" /></label>`;
  assert.equal(invisiblePickerInputs(box).length, 1);
  assert.equal(invisiblePickerInputs(`<input type="date" className="rounded border" />`).length, 0);
  assert.equal(invisiblePickerInputs(`<input ref={r} type="date" className="pointer-events-none absolute h-px w-px opacity-0" />`).length, 0);
  assert.equal(invisiblePickerInputs(`<input type="file" className="absolute inset-0 opacity-0" />`).length, 0);
});

test("every invisible date or time box opens its picker when clicked", () => {
  const found: string[] = [];
  const dead: string[] = [];
  for (const path of componentFiles(srcRoot)) {
    for (const tag of invisiblePickerInputs(readFileSync(path, "utf8"))) {
      const name = relative(srcRoot, path);
      found.push(name);
      if (!/onClick=\{\(e\) => openNativePicker\(e\.currentTarget\)\}/.test(tag)) dead.push(name);
    }
  }
  assert.deepEqual(dead, []);
  // The task dialogs are where this was reported; the scan must still see them.
  for (const name of [
    "components/admin-tasks/TaskEditDialog.tsx",
    "components/admin-tasks/MultiTaskDialog.tsx",
    "components/admin-tasks/RecurrencePicker.tsx",
  ]) {
    assert.ok(found.includes(name), `${name} has no invisible date box any more; update this list`);
  }
});
