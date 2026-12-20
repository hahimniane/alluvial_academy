import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ADMIN_ITEMS,
  ADMIN_MENU,
  adminInitials,
  adminRoleOf,
  adminShellAllows,
  frameSrc,
  parsePageRequest,
  parsePaneEvent,
  screenFromSearch,
  screenHref,
} from "../adminShell.ts";

const dart = (path: string) => readFileSync(new URL(`../../../../../${path}`, import.meta.url), "utf8");

test("the menu has the same sections, items, order, numbers and colours as the app's", () => {
  const source = dart("lib/features/dashboard/config/sidebar_config.dart");
  const admin = source.slice(source.indexOf("_getAdminStructure() {"), source.indexOf("_getTeacherStructure() {"));
  // Circles is off and the debug items never ship.
  const shipped = admin.replace(/if \(showCircles\)[\s\S]*?\],\s*\),/, "").replace(/if \(kDebugMode\)[\s\S]*?\),/g, "");
  const items = [...shipped.matchAll(/id: '(\w+)',\s*label: ["'](.+?)["'],[\s\S]*?screenIndex: (\d+),[\s\S]*?colorValue: 0xff(\w{6})/g)].map((m) => [m[1], Number(m[3]), `#${m[4].toUpperCase()}`]);
  assert.deepEqual(ADMIN_ITEMS.map((i) => [i.id, i.index, i.color]), items);
  const sections = [...shipped.matchAll(/SidebarSection\(\s*id: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(ADMIN_MENU.map((s) => s.id), sections);
});

test("the switch fails closed", () => {
  assert.equal(adminShellAllows(null, "a"), false);
  assert.equal(adminShellAllows({ mode: "maybe" }, "a"), false);
  assert.equal(adminShellAllows({ mode: "allowlist", adminIds: ["b"] }, "a"), false);
  assert.equal(adminShellAllows({ mode: "allowlist", adminIds: ["a"] }, "a"), true);
  assert.equal(adminShellAllows({ mode: "all" }, "a"), true);
});

test("an account opens the console as the admin role it holds", () => {
  assert.equal(adminRoleOf(["super_admin", "teacher"], "teacher"), "super_admin");
  assert.equal(adminRoleOf(["teacher", "admin"], "teacher"), "admin");
  assert.equal(adminRoleOf(["teacher", "parent"], "parent"), null);
});

test("the address names the screen and falls back to the dashboard", () => {
  assert.equal(screenFromSearch("?screen=users"), "users");
  assert.equal(screenFromSearch("?screen=nope"), "dashboard");
  assert.equal(screenFromSearch(""), "dashboard");
  assert.equal(screenFromSearch(screenHref("zoom").split("/admin/")[1]), "zoom");
  assert.equal(frameSrc("/admin/users/", "f1"), "/admin/users/?embed=1&frame=f1");
});

test("requests from framed pages", () => {
  const read = (data: object) => parsePageRequest({ frame: "f", ...data })?.request ?? null;
  assert.deepEqual(read({ source: "alluwal-admin-home", type: "navigate", screenIndex: 7 }), { kind: "go", screen: "timesheets" });
  assert.deepEqual(read({ source: "alluwal-admin-forms", type: "openTeacherAudit", teacherId: "t", yearMonth: "2026-11" }), { kind: "teacherAudit", teacherId: "t", yearMonth: "2026-11" });
  assert.deepEqual(read({ source: "alluwal-admin-forms", type: "close", toast: "Saved" }), { kind: "close", toast: "Saved" });
  assert.deepEqual(read({ source: "alluwal-admin-page", type: "open", screen: "bayanahEvent", params: { eventId: "e" } }), {
    kind: "overlay",
    path: "/admin/bayanah/",
    query: { view: "event", eventId: "e" },
  });
  assert.equal(read({ source: "alluwal-admin-home", type: "navigate", screenIndex: 999 }), null);
  assert.equal(read({ source: "elsewhere", type: "close" }), null);
  assert.equal(parsePageRequest({ source: "alluwal-admin-forms", type: "close" }), null);
});

test("messages from the Flutter frame", () => {
  assert.deepEqual(parsePaneEvent({ source: "alluwal-admin-pane", type: "closed", token: "3" }), { type: "closed", token: "3" });
  assert.equal(parsePaneEvent({ source: "alluwal-admin-shell", type: "ready" }), null);
  const commands = dart("lib/core/web_cutover/admin_pane.dart");
  for (const type of ["show", "openTeacherAudit", "openProfile", "openSettings"]) assert.ok(commands.includes(`case '${type}'`), type);
});

test("initials need both names", () => {
  assert.equal(adminInitials({ first_name: "Ada", last_name: "Bah" }), "AB");
  assert.equal(adminInitials({ first_name: "Ada" }), "U");
});
