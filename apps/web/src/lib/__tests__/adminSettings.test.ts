import test from "node:test";
import assert from "node:assert/strict";
import {
  adminOptions,
  adminSettingsFromDoc,
  flutterBuildVersion,
  mobileClassesAllowAll,
  mobileClassesWrite,
  noShowWrite,
  notificationEmailError,
  notificationEmailWrite,
  toggleRecipient,
} from "../adminSettings.ts";

const TS = { sentinel: "serverTimestamp" };

test("settings/admin reads with the screen's defaults", () => {
  assert.deepEqual(adminSettingsFromDoc(null), { notificationEmail: "", noShowNotifyAll: true, noShowRecipientIds: [] });
  assert.deepEqual(adminSettingsFromDoc({}), { notificationEmail: "", noShowNotifyAll: true, noShowRecipientIds: [] });
  assert.deepEqual(adminSettingsFromDoc({ notification_email: "ops@test.invalid", no_show_notify_all_admins: false, no_show_recipient_admin_ids: ["a2", "a1", "a2"] }), {
    notificationEmail: "ops@test.invalid",
    noShowNotifyAll: false,
    noShowRecipientIds: ["a2", "a1"],
  });
  // Only a literal false turns "notify all" off.
  assert.equal(adminSettingsFromDoc({ no_show_notify_all_admins: null }).noShowNotifyAll, true);
  assert.equal(adminSettingsFromDoc({ no_show_notify_all_admins: "false" }).noShowNotifyAll, true);
});

test("email check: empty allowed, Flutter's pattern otherwise", () => {
  assert.equal(notificationEmailError(""), null);
  assert.equal(notificationEmailError("ops@test.org"), null);
  assert.equal(notificationEmailError("first.last-x@mail.example.co"), null);
  assert.equal(notificationEmailError("nope"), "Please enter a valid email address");
  assert.equal(notificationEmailError("a@b.toolong"), "Please enter a valid email address");
  // The check runs on the raw text; the save trims it.
  assert.equal(notificationEmailError(" ops@test.org"), "Please enter a valid email address");
});

test("writes are field-for-field the Flutter ones", () => {
  assert.deepEqual(notificationEmailWrite("  ops@test.org ", TS), { notification_email: "ops@test.org", updated_at: TS });
  assert.deepEqual(noShowWrite(false, ["a1", "a2"], TS), { no_show_notify_all_admins: false, no_show_recipient_admin_ids: ["a1", "a2"], updated_at: TS });
  assert.deepEqual(mobileClassesWrite(true, TS), { mobile_classes_allow_all_teachers: true, updated_at: TS });
  assert.equal(mobileClassesAllowAll({ mobile_classes_allow_all_teachers: true }), true);
  assert.equal(mobileClassesAllowAll({ mobile_classes_allow_all_teachers: "true" }), false);
  assert.equal(mobileClassesAllowAll(null), false);
});

test("recipient list: merged by id, inactive skipped, name fallbacks, sorted case-insensitively", () => {
  const list = adminOptions([
    [
      { id: "a1", data: { first_name: "zed", last_name: "Admin" } },
      { id: "a2", data: { first_name: "", last_name: "", "e-mail": "mail@test.invalid" } },
      { id: "a3", data: { is_active: false, first_name: "Off" } },
    ],
    [{ id: "a1", data: { first_name: "Zed", last_name: "Admin" } }, { id: "a4", data: {} }],
    [{ id: "a5", data: { first_name: "Amy" } }],
  ]);
  assert.deepEqual(list, [
    { id: "a4", name: "a4" },
    { id: "a5", name: "Amy" },
    { id: "a2", name: "mail@test.invalid" },
    { id: "a1", name: "Zed Admin" },
  ]);
});

test("ticking recipients keeps insertion order", () => {
  assert.deepEqual(toggleRecipient(["a2"], "a1", true), ["a2", "a1"]);
  assert.deepEqual(toggleRecipient(["a2", "a1"], "a2", false), ["a1"]);
  assert.deepEqual(toggleRecipient(["a1"], "a1", true), ["a1"]);
});

test("the Flutter build number comes from flutter_bootstrap.js?v=", () => {
  assert.equal(flutterBuildVersion(["https://x.test/app/main.js", "https://x.test/app/flutter_bootstrap.js?v=344"]), "344");
  assert.equal(flutterBuildVersion(["https://x.test/app/flutter_bootstrap.js"]), "");
  assert.equal(flutterBuildVersion([]), "");
});
