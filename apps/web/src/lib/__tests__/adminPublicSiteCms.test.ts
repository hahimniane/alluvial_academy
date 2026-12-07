import test from "node:test";
import assert from "node:assert/strict";
import {
  CMS,
  DirectoryCollector,
  bySortOrder,
  cmsStoragePath,
  colorToHex6,
  dartDoubleText,
  dartDoubleTryParse,
  dartIntTryParse,
  defaultTestimonialsToImport,
  digitsOnly,
  directoryQueryReady,
  directoryRowFromUserDoc,
  directorySubtitle,
  directoryTriesUid,
  heroBackgroundCss,
  heroBackgroundInputValue,
  landingContentType,
  landingDraftFromData,
  landingSavePayload,
  leaderPoolEmployee,
  linkedUserSummary,
  nextTestimonialSort,
  photoAssetUrl,
  planFromMap,
  poolRows,
  pricingDraftFromPlans,
  pricingPlansFromData,
  pricingSavePayload,
  safeFileName,
  shouldThrottleClaimSync,
  sniffImageContentType,
  socialDraftFromData,
  socialSavePayload,
  staffImportRow,
  teacherPoolEmployee,
  teamFormFrom,
  teamFormProblem,
  teamInitial,
  teamMemberFromDoc,
  teamSavePayload,
  teamSubtitle,
  testimonialFormFrom,
  testimonialFormReady,
  testimonialFromDoc,
  testimonialSavePayload,
  testimonialSubtitle,
} from "../adminPublicSiteCms.ts";

test("collections and doc ids match the Flutter service", () => {
  assert.deepEqual(CMS, {
    pricingCollection: "public_site_cms_pricing",
    pricingDocId: "main",
    teamCollection: "public_site_cms_team",
    socialCollection: "public_site_cms_social",
    socialDocId: "main",
    landingCollection: "public_site_cms_landing",
    landingDocId: "main",
    testimonialsCollection: "public_site_cms_testimonials",
  });
});

test("claim sync throttle: 50 minutes unless forced", () => {
  assert.equal(shouldThrottleClaimSync(null, 1000, false), false);
  assert.equal(shouldThrottleClaimSync(0, 49 * 60_000, false), true);
  assert.equal(shouldThrottleClaimSync(0, 50 * 60_000, false), false);
  assert.equal(shouldThrottleClaimSync(0, 1, true), false);
});

test("Dart number parsing and printing", () => {
  assert.equal(dartDoubleTryParse(" 12 "), 12);
  assert.equal(dartDoubleTryParse("12.50"), 12.5);
  assert.equal(dartDoubleTryParse(".5"), 0.5);
  assert.equal(dartDoubleTryParse("1e2"), 100);
  assert.equal(dartDoubleTryParse(""), null);
  assert.equal(dartDoubleTryParse("12$"), null);
  assert.equal(dartDoubleTryParse("1,5"), null);
  assert.equal(dartIntTryParse(" 7 "), 7);
  assert.equal(dartIntTryParse("7.0"), null);
  assert.equal(dartIntTryParse(""), null);
  assert.equal(dartDoubleText(18), "18.0");
  assert.equal(dartDoubleText(17.5), "17.5");
  assert.equal(dartDoubleText(null), "");
  assert.equal(digitsOnly("1a2-3"), "123");
});

test("plan reads fall back to the legacy fields", () => {
  const p = planFromMap({ islamicHrUnder5Usd: 20, islamicHr5PlusUsd: "18", tutoringHrUnder4Usd: 25, hourlyUsd: 10, bullets: ["a", "", 3] });
  assert.equal(p.islamicBaseUsd, 20);
  assert.equal(p.islamicDiscountUsd, 18);
  assert.equal(p.tutoringBaseUsd, 25);
  assert.equal(p.groupHourlyUsd, 10);
  assert.deepEqual(p.bullets, ["a", "3"]);
  assert.equal(planFromMap({ islamicBaseUsd: 22, islamicHrUnder5Usd: 20 }).islamicBaseUsd, 22);
  assert.equal(planFromMap({ islamicDiscountThreshold: 5.7 }).islamicDiscountThreshold, 5);
});

test("pricing draft: Dart-style numbers, threshold defaults to 4", () => {
  const plans = pricingPlansFromData({ plans: { islamic: { islamicBaseUsd: 20, islamicDiscountUsd: 17.5, bullets: ["x", "y"] }, group: { groupHourlyUsd: 9 }, junk: 3 } });
  assert.deepEqual(Object.keys(plans).sort(), ["group", "islamic"]);
  const draft = pricingDraftFromPlans(plans);
  assert.deepEqual(draft.islamic, { base: "20.0", discount: "17.5", threshold: "4", hourly: "", bullets: "x\ny" });
  assert.deepEqual(draft.tutoring, { base: "", discount: "", threshold: "4", hourly: "", bullets: "" });
  assert.deepEqual(draft.group, { base: "", discount: "", threshold: "", hourly: "9.0", bullets: "" });
});

test("pricing save writes all three tracks, numbers only when they parse", () => {
  const draft = pricingDraftFromPlans({});
  draft.islamic = { base: "20", discount: "abc", threshold: "5", hourly: "", bullets: " one \n\n two " };
  draft.tutoring = { base: "", discount: "15.5", threshold: "", hourly: "", bullets: "" };
  draft.group = { base: "", discount: "", threshold: "", hourly: "12", bullets: "g" };
  assert.deepEqual(pricingSavePayload(draft), {
    plans: {
      islamic: { islamicBaseUsd: 20, islamicDiscountThreshold: 5, bullets: ["one", "two"] },
      tutoring: { tutoringDiscountUsd: 15.5, bullets: [] },
      group: { groupHourlyUsd: 12, bullets: ["g"] },
    },
  });
});

const member = teamMemberFromDoc("m1", {
  name: "Zed Test",
  role: "Teacher",
  city: "Nowhere",
  languages: ["English", 2],
  linkedUserUid: "  ",
  photoAsset: " assets/images/staff/x.jpeg ",
  sortOrder: "3",
  active: false,
});

test("team member parsing", () => {
  assert.equal(member.linkedUserUid, null);
  assert.equal(member.photoAsset, "assets/images/staff/x.jpeg");
  assert.equal(member.category, "teacher");
  assert.equal(member.sortOrder, 3);
  assert.equal(member.active, false);
  assert.deepEqual(member.languages, ["English", "2"]);
  assert.equal(teamMemberFromDoc("a", { sortOrder: "x" }).sortOrder, 0);
  assert.equal(teamMemberFromDoc("a", {}).active, true);
  assert.deepEqual(bySortOrder([{ sortOrder: 2 }, { sortOrder: -1 }, { sortOrder: 0 }]).map((r) => r.sortOrder), [-1, 0, 2]);
});

test("team list row text", () => {
  assert.equal(teamSubtitle(member, "inactive"), "Teacher · teacher · #3 · inactive");
  assert.equal(teamSubtitle({ ...member, active: true }, "inactive"), "Teacher · teacher · #3");
  assert.equal(teamInitial("  zed"), "Z");
  assert.equal(teamInitial(""), "?");
  assert.equal(photoAssetUrl("assets/images/staff/x.jpeg"), "/assets/images/staff/x.jpeg");
  assert.equal(photoAssetUrl("https://x/y.png"), "https://x/y.png");
  assert.equal(photoAssetUrl(" "), null);
});

test("team sheet: validation order is linked user, city, name", () => {
  const blank = teamFormFrom(null);
  assert.equal(blank.category, "teacher");
  assert.equal(blank.sortOrder, "0");
  assert.equal(teamFormProblem(blank), "linked_user_required");
  assert.equal(teamFormProblem({ ...blank, linkedUid: "u" }), "city_required");
  assert.equal(teamFormProblem({ ...blank, linkedUid: "u", city: "c" }), "name_required");
  assert.equal(teamFormProblem({ ...blank, linkedUid: "u", city: "c", name: "n" }), null);
  assert.equal(teamFormFrom({ ...member, category: "Leadership" }).category, "teacher");
  assert.equal(teamFormFrom({ ...member, category: "leadership" }).category, "leadership");
});

test("team save payload: always active, keeps the bundled photo, flags a cleared URL", () => {
  const form = { ...teamFormFrom(member), name: " Zed ", languages: "English, , Pular ", sortOrder: "x", linkedUid: " uid1 ", imageUrl: " " };
  const { data, clearImageUrl } = teamSavePayload(form, member.photoAsset);
  assert.deepEqual(data, {
    name: "Zed",
    role: "Teacher",
    city: "Nowhere",
    education: "",
    bio: "",
    languages: ["English", "Pular"],
    whyAlluwal: "",
    photoAsset: "assets/images/staff/x.jpeg",
    linkedUserUid: "uid1",
    category: "teacher",
    sortOrder: 0,
    active: true,
  });
  assert.equal(clearImageUrl, true);
  const withUrl = teamSavePayload({ ...form, imageUrl: " https://img " }, null);
  assert.equal(withUrl.data.imageUrl, "https://img");
  assert.equal("photoAsset" in withUrl.data, false);
  assert.equal(withUrl.clearImageUrl, false);
});

test("staff.json import rows start inactive and unlinked", () => {
  assert.equal(staffImportRow({ name: "x" }), null);
  assert.equal(staffImportRow("x"), null);
  assert.deepEqual(staffImportRow({ id: "s1", name: "A", languages: ["en"], photoAsset: "assets/a.jpg", sortOrder: 4, category: "leadership" }), {
    id: "s1",
    data: { name: "A", role: "", city: "", education: "", bio: "", languages: ["en"], whyAlluwal: "", photoAsset: "assets/a.jpg", linkedUserUid: "", category: "leadership", sortOrder: 4, active: false },
  });
});

test("linked user summary", () => {
  assert.equal(linkedUserSummary("u1", null), "u1");
  assert.equal(linkedUserSummary("u1", { first_name: "A", last_name: "B", "e-mail": "a@test.alluwal.invalid" }), "A B · a@test.alluwal.invalid");
  assert.equal(linkedUserSummary("u1", { email: "a@test.alluwal.invalid" }), "a@test.alluwal.invalid");
  assert.equal(linkedUserSummary("u1", {}), "u1");
});

test("storage paths and content types", () => {
  assert.equal(safeFileName("my photo (1).PNG"), "my_photo__1_.PNG");
  assert.equal(cmsStoragePath("U", "team", "m1", 99, "a b.jpg"), "public_site_assets/cms/U/team/m1_99_a_b.jpg");
  assert.equal(cmsStoragePath("U", "landing", "main", 1, "x.png"), "public_site_assets/cms/U/landing/main_1_x.png");
  const pad = (head: number[]) => new Uint8Array([...head, ...new Array(12).fill(0)]);
  assert.equal(sniffImageContentType(pad([0xff, 0xd8, 0xff]), "x.png"), "image/jpeg");
  assert.equal(sniffImageContentType(pad([0x89, 0x50, 0x4e, 0x47]), "x.jpg"), "image/png");
  assert.equal(sniffImageContentType(pad([0x47, 0x49, 0x46, 0x38]), "x"), "image/gif");
  const webp = new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP")]);
  assert.equal(sniffImageContentType(webp, "x"), "image/webp");
  assert.equal(sniffImageContentType(new Uint8Array([1, 2]), "x.BMP"), "image/bmp");
  assert.equal(sniffImageContentType(new Uint8Array(20), "x.heic"), "image/jpeg");
  assert.equal(landingContentType("a.WEBP"), "image/webp");
  assert.equal(landingContentType("a.bmp"), "image/jpeg");
});

test("directory rows from user docs", () => {
  assert.equal(directoryRowFromUserDoc("d", { is_active: false }), null);
  assert.deepEqual(directoryRowFromUserDoc("d1", { uid: " u1 ", first_name: "Amy", last_name: "Bee", "e-mail": "amy@test.alluwal.invalid", mobile_phone: "555", user_type: "teacher" }), {
    uid: "u1",
    docId: "d1",
    email: "amy@test.alluwal.invalid",
    phone: "555",
    displayName: "Amy Bee",
    userType: "teacher",
  });
  assert.equal(directoryRowFromUserDoc("d2", { email: "x@test.alluwal.invalid" })?.displayName, "x@test.alluwal.invalid");
  assert.equal(directoryRowFromUserDoc("d3", {})?.displayName, "d3");
  assert.equal(directoryQueryReady(" a "), false);
  assert.equal(directoryQueryReady("ab"), true);
  assert.equal(directoryTriesUid("x".repeat(19)), false);
  assert.equal(directoryTriesUid("x".repeat(20)), true);
});

test("directory pools: teachers first, inactive skipped, AppSearch match, de-dup, cap 25", () => {
  const t1 = teacherPoolEmployee("t1", { first_name: "Amy", last_name: "Bee", "e-mail": "amy@test.alluwal.invalid", email: "ignored", country_code: "+1", phone_number: "5550100" });
  const t2 = teacherPoolEmployee("t2", { first_name: "Amy", last_name: "Old", is_active: false });
  const l1 = leaderPoolEmployee("t1", { first_name: "Dup", email: "dup@test.alluwal.invalid" });
  const l2 = leaderPoolEmployee("l2", { first_name: "Amy", last_name: "Lead", email: "lead@test.alluwal.invalid", mobile_phone: "777" });
  assert.equal(t1.email, "amy@test.alluwal.invalid");
  assert.equal(teacherPoolEmployee("x", { email: "only" }).email, "");
  assert.equal(l2.mobilePhone, "777");
  const rows = poolRows("amy", [t1, t2], [l1, l2]);
  assert.deepEqual(rows.map((r) => r.uid), ["t1", "l2"]);
  assert.equal(rows[0].phone, "+15550100");
  assert.equal(directorySubtitle(rows[0]), "amy@test.alluwal.invalid\n+15550100\nt1");
  assert.equal(directorySubtitle({ ...rows[0], phone: "" }), "amy@test.alluwal.invalid\nt1");

  const c = new DirectoryCollector();
  c.add(null);
  c.add(rows[0]);
  c.add({ ...rows[0], displayName: "again" });
  for (let i = 0; i < 40; i += 1) c.add({ ...rows[0], uid: `u${i}` });
  assert.equal(c.out.length, 25);
  assert.equal(c.full, true);
  assert.equal(c.out[0].displayName, "Amy Bee");
});

test("testimonials: parse, row text, next sort order", () => {
  const t = testimonialFromDoc("t1", { quote: " Hi ", name: " Zed ", category: "PARENT", imageUrl: " ", sortOrder: 2, active: false });
  assert.deepEqual(t, { id: "t1", quote: "Hi", name: "Zed", role: "", category: "parent", imageUrl: null, sortOrder: 2, active: false });
  assert.equal(testimonialFromDoc("t2", { category: "alumni" }).category, "other");
  assert.equal(testimonialSubtitle("Parent", t, "Draft"), "Parent · #2 · Draft");
  assert.equal(testimonialSubtitle("Parent", { ...t, role: "Mom", active: true }, "Draft"), "Parent · Mom · #2");
  assert.equal(nextTestimonialSort([]), 1);
  assert.equal(nextTestimonialSort([{ sortOrder: 3 }, { sortOrder: 9 }]), 10);
});

test("testimonial editor: defaults, required fields, payload", () => {
  const f = testimonialFormFrom(null, 4);
  assert.deepEqual(f, { quote: "", name: "", role: "", category: "parent", imageUrl: null, sortOrder: "4", active: true });
  assert.equal(testimonialFormReady({ ...f, quote: "q" }), false);
  assert.equal(testimonialFormReady({ ...f, quote: "q", name: "n" }), true);
  assert.deepEqual(testimonialSavePayload({ ...f, quote: " q ", name: " n ", role: " r ", imageUrl: " ", sortOrder: "x", active: false }, 4), {
    quote: "q",
    name: "n",
    role: "r",
    category: "parent",
    imageUrl: null,
    sortOrder: 4,
    active: false,
  });
  assert.equal(testimonialSavePayload({ ...f, quote: "q", name: "n", imageUrl: "https://i", sortOrder: "7" }, 4).imageUrl, "https://i");
});

test("built-in quotes import only the missing ids", () => {
  const all = defaultTestimonialsToImport([]);
  assert.deepEqual(all.map((r) => r.id), ["default-abdulai-diallo", "default-mamadou-saidou-diallo", "default-zainab-sall"]);
  assert.equal(all[0].data.imageUrl, null);
  assert.equal(all[0].data.active, true);
  assert.deepEqual(defaultTestimonialsToImport(["default-zainab-sall"]).map((r) => r.id), ["default-abdulai-diallo", "default-mamadou-saidou-diallo"]);
});

test("social read and save", () => {
  const d = socialDraftFromData({ instagram: { enabled: true, url: " https://i " }, facebook: "bad", tiktok: { enabled: "yes" } });
  assert.deepEqual(d, { instagram: { enabled: true, url: " https://i " }, facebook: { enabled: false, url: "" }, tiktok: { enabled: false, url: "" } });
  assert.deepEqual(socialSavePayload(d), { instagram: { enabled: true, url: "https://i" }, facebook: { enabled: false, url: "" }, tiktok: { enabled: false, url: "" } });
});

test("landing read, save and colours", () => {
  assert.deepEqual(landingDraftFromData(null), { heroBackgroundColorHex: "#00484E", main: "", left: "", right: "" });
  assert.equal(landingDraftFromData({ heroBackgroundColorHex: "  " }).heroBackgroundColorHex, "#00484E");
  assert.deepEqual(landingSavePayload({ heroBackgroundColorHex: " ", main: " a ", left: "", right: "b" }), {
    heroBackgroundColorHex: "#00484E",
    heroMainImageUrl: "a",
    heroLeftImageUrl: "",
    heroRightImageUrl: "b",
  });
  assert.equal(heroBackgroundCss("#112233"), "rgba(17, 34, 51, 1)");
  assert.equal(heroBackgroundCss("80112233"), "rgba(17, 34, 51, 0.502)");
  assert.equal(heroBackgroundCss("nope"), "rgba(0, 72, 78, 1)");
  assert.equal(heroBackgroundInputValue("#ABCDEF"), "#abcdef");
  assert.equal(colorToHex6("#a1b2c3"), "#A1B2C3");
});
