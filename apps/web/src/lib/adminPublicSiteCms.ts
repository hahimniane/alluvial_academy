/**
 * Public Site CMS (lib/features/website_management/public_site_cms/**,
 * lib/core/services/public_site_cms_service.dart and
 * lib/core/models/public_site_cms_models.dart) as pure logic, so the Next page
 * reads and writes exactly what the Flutter screen does. No Firebase here: the
 * page adds `updatedAt: serverTimestamp()` and does the I/O.
 */
import { appSearchMatches } from "./appSearch.ts";
import { DEFAULT_TESTIMONIALS, initialsOf, type TestimonialCategory } from "./testimonials.ts";

type Data = Record<string, unknown>;

export const CMS = {
  pricingCollection: "public_site_cms_pricing",
  pricingDocId: "main",
  teamCollection: "public_site_cms_team",
  socialCollection: "public_site_cms_social",
  socialDocId: "main",
  landingCollection: "public_site_cms_landing",
  landingDocId: "main",
  testimonialsCollection: "public_site_cms_testimonials",
} as const;

/** syncPublicSiteAdminClaim is skipped when it ran less than 50 minutes ago (unless forced). */
export const CLAIM_SYNC_THROTTLE_MS = 50 * 60 * 1000;
/** Flutter web polls the team and testimonial lists every 30 s. */
export const LIST_POLL_MS = 30_000;
export const DIRECTORY_MAX_RESULTS = 25;
export const DIRECTORY_DEBOUNCE_MS = 400;
/** PublicSiteCmsTheme.useSideRail. */
export const SIDE_RAIL_MIN_WIDTH = 1024;
/** Landing tab lays the three image zones side by side above this width. */
export const LANDING_WIDE_MIN_WIDTH = 960;
export const BUNDLED_STAFF_URL = "/assets/data/staff.json";
export const DEFAULT_HERO_HEX = "#00484E";

export function shouldThrottleClaimSync(lastSyncMs: number | null, nowMs: number, force: boolean): boolean {
  return !force && lastSyncMs !== null && nowMs - lastSyncMs < CLAIM_SYNC_THROTTLE_MS;
}

// --- Dart number parsing / printing ----------------------------------------

const DOUBLE_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Dart double.tryParse (surrounding whitespace ignored). */
export function dartDoubleTryParse(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  if (text === "NaN") return NaN;
  if (text === "Infinity" || text === "+Infinity") return Infinity;
  if (text === "-Infinity") return -Infinity;
  return DOUBLE_RE.test(text) ? Number(text) : null;
}

/** Dart int.tryParse, base 10 (surrounding whitespace ignored). */
export function dartIntTryParse(raw: string): number | null {
  const text = raw.trim();
  return /^[+-]?\d+$/.test(text) ? Number.parseInt(text, 10) : null;
}

/** Dart double.toString for the values an admin types: 18 → "18.0", 17.5 → "17.5". */
export function dartDoubleText(value: number | null): string {
  if (value === null) return "";
  if (Number.isInteger(value)) return `${value}.0`;
  return String(value);
}

function readDouble(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  return dartDoubleTryParse(String(v));
}

function readInt(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Math.trunc(v);
  return dartIntTryParse(String(v));
}

/** `data['sortOrder'] is int ? … : int.tryParse('${…}') ?? 0`. */
function readSortOrder(v: unknown): number {
  if (typeof v === "number" && Number.isInteger(v)) return v;
  return dartIntTryParse(String(v ?? "null")) ?? 0;
}

const text = (v: unknown, fallback = ""): string => (v === null || v === undefined ? fallback : String(v));

// --- Pricing -----------------------------------------------------------------

export const PLAN_IDS = ["islamic", "tutoring", "group"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const PLAN_TEXT: Record<PlanId, { title: string; subtitle: string }> = {
  islamic: { title: "Islamic & AdLam", subtitle: "1-on-1 Islamic and AdLam classes" },
  tutoring: { title: "Tutoring & Literacy", subtitle: "1-on-1 tutoring and literacy support" },
  group: { title: "Group Classes", subtitle: "Weekend group learning sessions" },
};

export type PlanPricing = {
  islamicBaseUsd: number | null;
  islamicDiscountUsd: number | null;
  islamicDiscountThreshold: number | null;
  tutoringBaseUsd: number | null;
  tutoringDiscountUsd: number | null;
  tutoringDiscountThreshold: number | null;
  groupHourlyUsd: number | null;
  bullets: string[];
};

/** PublicSitePlanPricing.fromMap, including the legacy-field fallbacks. */
export function planFromMap(map: unknown): PlanPricing {
  const m = map && typeof map === "object" ? (map as Data) : {};
  const bullets = Array.isArray(m.bullets) ? m.bullets.map((b) => text(b)).filter((s) => s !== "") : [];
  return {
    islamicBaseUsd: readDouble(m.islamicBaseUsd) ?? readDouble(m.islamicHrUnder5Usd),
    islamicDiscountUsd: readDouble(m.islamicDiscountUsd) ?? readDouble(m.islamicHr5PlusUsd),
    islamicDiscountThreshold: readInt(m.islamicDiscountThreshold),
    tutoringBaseUsd: readDouble(m.tutoringBaseUsd) ?? readDouble(m.tutoringHrUnder4Usd),
    tutoringDiscountUsd: readDouble(m.tutoringDiscountUsd) ?? readDouble(m.tutoringHr4PlusUsd),
    tutoringDiscountThreshold: readInt(m.tutoringDiscountThreshold),
    groupHourlyUsd: readDouble(m.groupHourlyUsd) ?? readDouble(m.hourlyUsd),
    bullets,
  };
}

export function pricingPlansFromData(data: Data | null | undefined): Partial<Record<string, PlanPricing>> {
  const out: Partial<Record<string, PlanPricing>> = {};
  const raw = data?.plans;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Data)) {
      if (value && typeof value === "object" && !Array.isArray(value)) out[key] = planFromMap(value);
    }
  }
  return out;
}

/** The text in each field of one track card. */
export type PlanDraft = { base: string; discount: string; threshold: string; hourly: string; bullets: string };
export type PricingDraft = Record<PlanId, PlanDraft>;

export function pricingDraftFromPlans(plans: Partial<Record<string, PlanPricing>>): PricingDraft {
  const draft = {} as PricingDraft;
  for (const id of PLAN_IDS) {
    const p = plans[id] ?? planFromMap(null);
    const isIslamic = id === "islamic";
    draft[id] = {
      base: id === "group" ? "" : dartDoubleText(isIslamic ? p.islamicBaseUsd : p.tutoringBaseUsd),
      discount: id === "group" ? "" : dartDoubleText(isIslamic ? p.islamicDiscountUsd : p.tutoringDiscountUsd),
      threshold: id === "group" ? "" : String((isIslamic ? p.islamicDiscountThreshold : p.tutoringDiscountThreshold) ?? 4),
      hourly: id === "group" ? dartDoubleText(p.groupHourlyUsd) : "",
      bullets: p.bullets.join("\n"),
    };
  }
  return draft;
}

/** The threshold field only takes digits (FilteringTextInputFormatter.digitsOnly). */
export const digitsOnly = (value: string): string => value.replace(/[^0-9]/g, "");

/**
 * `_savePricing`: all three tracks every time (Save pricing and Save this track
 * write the same thing), numbers only when they parse, bullets trimmed with
 * blank lines dropped. Written with merge, so fields left out keep their
 * stored value.
 */
export function pricingSavePayload(draft: PricingDraft): { plans: Record<PlanId, Data> } {
  const plans = {} as Record<PlanId, Data>;
  for (const id of PLAN_IDS) {
    const d = draft[id];
    const bullets = d.bullets
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    const out: Data = {};
    const put = (key: string, value: number | null) => {
      if (value !== null) out[key] = value;
    };
    if (id === "islamic") {
      put("islamicBaseUsd", dartDoubleTryParse(d.base));
      put("islamicDiscountUsd", dartDoubleTryParse(d.discount));
      put("islamicDiscountThreshold", dartIntTryParse(d.threshold));
    } else if (id === "tutoring") {
      put("tutoringBaseUsd", dartDoubleTryParse(d.base));
      put("tutoringDiscountUsd", dartDoubleTryParse(d.discount));
      put("tutoringDiscountThreshold", dartIntTryParse(d.threshold));
    } else {
      put("groupHourlyUsd", dartDoubleTryParse(d.hourly));
    }
    out.bullets = bullets;
    plans[id] = out;
  }
  return { plans };
}

// --- Team ----------------------------------------------------------------------

export type TeamMember = {
  id: string;
  name: string;
  role: string;
  city: string;
  education: string;
  bio: string;
  languages: string[];
  whyAlluwal: string;
  imageUrl: string | null;
  photoAsset: string | null;
  linkedUserUid: string | null;
  category: string;
  sortOrder: number;
  active: boolean;
};

/** PublicSiteTeamMember.fromDoc. */
export function teamMemberFromDoc(id: string, data: Data): TeamMember {
  const lu = data.linkedUserUid === null || data.linkedUserUid === undefined ? null : String(data.linkedUserUid).trim();
  const pa = data.photoAsset === null || data.photoAsset === undefined ? null : String(data.photoAsset).trim();
  return {
    id,
    name: text(data.name),
    role: text(data.role),
    city: text(data.city),
    education: text(data.education),
    bio: text(data.bio),
    languages: Array.isArray(data.languages) ? data.languages.map((l) => text(l, "null")) : [],
    whyAlluwal: text(data.whyAlluwal),
    imageUrl: data.imageUrl === null || data.imageUrl === undefined ? null : String(data.imageUrl),
    photoAsset: pa ? pa : null,
    linkedUserUid: lu ? lu : null,
    category: text(data.category, "teacher"),
    sortOrder: readSortOrder(data.sortOrder),
    active: data.active !== false,
  };
}

/** Sort by sortOrder, lowest first. */
export function bySortOrder<T extends { sortOrder: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.sortOrder - b.sortOrder);
}

/** "role · category · #sort" plus " · inactive" for hidden rows. */
export function teamSubtitle(m: TeamMember, inactiveLabel: string): string {
  return `${m.role} · ${m.category} · #${m.sortOrder}${m.active ? "" : ` · ${inactiveLabel}`}`;
}

export const teamInitial = (name: string): string => (name.trim() ? name.trim()[0].toUpperCase() : "?");

/** Bundled photos live in the site's public folder at the same relative path. */
export function photoAssetUrl(asset: string | null): string | null {
  const a = asset?.trim();
  if (!a) return null;
  if (/^https?:\/\//.test(a)) return a;
  return `/${a.replace(/^\/+/, "")}`;
}

export type TeamForm = {
  name: string;
  role: string;
  category: string;
  city: string;
  education: string;
  bio: string;
  whyAlluwal: string;
  languages: string;
  sortOrder: string;
  imageUrl: string;
  linkedUid: string | null;
};

export function teamFormFrom(existing: TeamMember | null): TeamForm {
  return {
    name: existing?.name ?? "",
    role: existing?.role ?? "",
    category: existing ? (existing.category === "leadership" ? "leadership" : "teacher") : "teacher",
    city: existing?.city ?? "",
    education: existing?.education ?? "",
    bio: existing?.bio ?? "",
    whyAlluwal: existing?.whyAlluwal ?? "",
    languages: existing ? existing.languages.join(", ") : "",
    sortOrder: existing ? String(existing.sortOrder) : "0",
    imageUrl: existing?.imageUrl ?? "",
    linkedUid: existing?.linkedUserUid?.trim() || null,
  };
}

export type TeamValidation = "linked_user_required" | "city_required" | "name_required";

/** The side sheet's checks, in its order: linked user, then city, then name. */
export function teamFormProblem(form: TeamForm): TeamValidation | null {
  if (!form.linkedUid?.trim()) return "linked_user_required";
  if (!form.city.trim()) return "city_required";
  if (!form.name.trim()) return "name_required";
  return null;
}

/**
 * PublicSiteTeamMember.toFirestore for a sheet save (always active). Flutter
 * leaves `imageUrl` out when the field is empty, so under merge a cleared photo
 * URL came back; `clearImageUrl` tells the page to delete the field instead.
 */
export function teamSavePayload(form: TeamForm, existingPhotoAsset: string | null): { data: Data; clearImageUrl: boolean } {
  const imageUrl = form.imageUrl.trim();
  const photo = existingPhotoAsset?.trim() ?? "";
  const data: Data = {
    name: form.name.trim(),
    role: form.role.trim(),
    city: form.city.trim(),
    education: form.education.trim(),
    bio: form.bio.trim(),
    languages: form.languages
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s !== ""),
    whyAlluwal: form.whyAlluwal.trim(),
  };
  if (imageUrl) data.imageUrl = imageUrl;
  if (photo) data.photoAsset = photo;
  data.linkedUserUid = (form.linkedUid ?? "").trim();
  data.category = form.category;
  data.sortOrder = dartIntTryParse(form.sortOrder) ?? 0;
  data.active = true;
  return { data, clearImageUrl: !imageUrl };
}

/** importBundledStaffJsonToFirestore: one staff.json row → its doc id and payload (inactive, unlinked). */
export function staffImportRow(raw: unknown): { id: string; data: Data } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const map = raw as Data;
  const id = text(map.id);
  if (!id) return null;
  const photo = map.photoAsset === null || map.photoAsset === undefined ? "" : String(map.photoAsset).trim();
  const data: Data = {
    name: text(map.name),
    role: text(map.role),
    city: text(map.city),
    education: text(map.education),
    bio: text(map.bio),
    languages: Array.isArray(map.languages) ? map.languages.map((l) => text(l, "null")) : [],
    whyAlluwal: text(map.whyAlluwal),
  };
  if (photo) data.photoAsset = photo;
  data.linkedUserUid = "";
  data.category = text(map.category, "teacher");
  data.sortOrder = readSortOrder(map.sortOrder);
  data.active = false;
  return { id, data };
}

/** The linked-user line in the sheet: "First Last · email", else email, else uid. */
export function linkedUserSummary(uid: string, data: Data | null): string {
  if (!data) return uid;
  const email = text(data["e-mail"] ?? data.email);
  const fn = text(data.first_name ?? data["first-name"]);
  const ln = text(data.last_name ?? data["last-name"]);
  const name = `${fn} ${ln}`.trim();
  return name ? `${name} · ${email}` : email || uid;
}

// --- Storage -----------------------------------------------------------------

export const safeFileName = (fileName: string): string => fileName.replace(/[^\w.-]/g, "_");

export type UploadKind = "team" | "testimonials" | "landing";

/** `public_site_assets/cms/{uid}/{kind}/{key}_{ms}_{safeName}` (owner-scoped in storage.rules). */
export function cmsStoragePath(uid: string, kind: UploadKind, key: string, ms: number, fileName: string): string {
  return `public_site_assets/cms/${uid}/${kind}/${key}_${ms}_${safeFileName(fileName)}`;
}

/** _inferImageContentType: sniff the bytes, then the file name. Team and testimonial photos. */
export function sniffImageContentType(bytes: Uint8Array, fileName: string): string {
  if (bytes.length >= 12) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && (bytes[3] === 0x38 || bytes[3] === 0x39)) return "image/gif";
    const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
    if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return "image/jpeg";
}

/** Landing hero uploads use the file name only. */
export function landingContentType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

// --- Directory picker -----------------------------------------------------------

export type DirectoryUser = { uid: string; docId: string; email: string; phone: string; displayName: string; userType: string };

/** rowFromUserDoc: inactive users are left out. */
export function directoryRowFromUserDoc(docId: string, d: Data): DirectoryUser | null {
  if (d.is_active === false) return null;
  const uidRaw = d.uid === null || d.uid === undefined ? "" : String(d.uid).trim();
  const uid = uidRaw || docId;
  const email = text(d["e-mail"] ?? d.email);
  const phone = text(d.phone_number ?? d.phoneNumber ?? d.mobile_phone ?? d.mobilePhone ?? d.phone);
  const fn = text(d.first_name ?? d["first-name"]).trim();
  const ln = text(d.last_name ?? d["last-name"]).trim();
  const name = `${fn} ${ln}`.trim();
  return {
    uid,
    docId,
    email,
    phone,
    displayName: name || (email ? email : uid),
    userType: text(d.user_type ?? d.userType ?? d.role),
  };
}

/** The Employee fields the shift pools carry (teachers and leaders map them differently). */
export type PoolEmployee = { documentId: string; firstName: string; lastName: string; email: string; countryCode: string; mobilePhone: string; userType: string; isActive: boolean };

/** EmployeeDataSource.mapSnapshotToEmployeeList (teacher pool). */
export function teacherPoolEmployee(id: string, d: Data): PoolEmployee {
  return {
    documentId: id,
    firstName: text(d.first_name),
    lastName: text(d.last_name),
    email: text(d["e-mail"]),
    countryCode: text(d.country_code),
    mobilePhone: text(d.phone_number),
    userType: text(d.user_type),
    isActive: typeof d.is_active === "boolean" ? d.is_active : true,
  };
}

/** ShiftService.getAvailableLeaders mapping. */
export function leaderPoolEmployee(id: string, d: Data): PoolEmployee {
  return {
    documentId: id,
    firstName: text(d.first_name),
    lastName: text(d.last_name),
    email: text(d["e-mail"] ?? d.email),
    countryCode: text(d.country_code),
    mobilePhone: text(d.mobile_phone ?? d.phone_number),
    userType: text(d.user_type),
    isActive: d.is_active === null || d.is_active === undefined ? true : d.is_active !== false,
  };
}

export function directoryRowFromEmployee(e: PoolEmployee): DirectoryUser {
  const name = `${e.firstName} ${e.lastName}`.trim();
  return {
    uid: e.documentId,
    docId: e.documentId,
    email: e.email,
    phone: `${e.countryCode}${e.mobilePhone}`,
    displayName: name || (e.email ? e.email : e.documentId),
    userType: e.userType,
  };
}

export function directoryMatches(query: string, u: DirectoryUser): boolean {
  return appSearchMatches(query, { names: [u.displayName], emails: [u.email], phones: [u.phone], ids: [u.uid, u.docId] });
}

/** Collects results in arrival order, de-duplicated by uid (else doc id), at most 25. */
export class DirectoryCollector {
  readonly out: DirectoryUser[] = [];
  private readonly seen = new Set<string>();
  add(row: DirectoryUser | null) {
    if (!row || this.out.length >= DIRECTORY_MAX_RESULTS) return;
    const key = row.uid || row.docId;
    if (!key || this.seen.has(key)) return;
    this.seen.add(key);
    this.out.push(row);
  }
  get full() {
    return this.out.length >= DIRECTORY_MAX_RESULTS;
  }
}

/** Teachers first, then leaders; first copy of each doc id wins; inactive skipped; must match the query. */
export function poolRows(query: string, teachers: PoolEmployee[], leaders: PoolEmployee[]): DirectoryUser[] {
  const byId = new Map<string, PoolEmployee>();
  for (const e of [...teachers, ...leaders]) if (!byId.has(e.documentId)) byId.set(e.documentId, e);
  const rows: DirectoryUser[] = [];
  for (const e of byId.values()) {
    if (!e.isActive) continue;
    const row = directoryRowFromEmployee(e);
    if (directoryMatches(query, row)) rows.push(row);
  }
  return rows;
}

/** Picker row subtitle: email, phone (if any), uid — one per line. */
export function directorySubtitle(u: DirectoryUser): string {
  return [u.email, ...(u.phone ? [u.phone] : []), u.uid].join("\n");
}

/** Search needs two characters; a 20+ character query is also tried as a user doc id. */
export const directoryQueryReady = (raw: string): boolean => raw.trim().length >= 2;
export const directoryTriesUid = (raw: string): boolean => raw.trim().length >= 20;

// --- Testimonials -----------------------------------------------------------------

export type CmsTestimonial = {
  id: string;
  quote: string;
  name: string;
  role: string;
  category: TestimonialCategory;
  imageUrl: string | null;
  sortOrder: number;
  active: boolean;
};

export const TESTIMONIAL_CATEGORY_LABELS: Record<TestimonialCategory, string> = {
  parent: "Parent",
  student: "Student",
  teacher: "Teacher",
  other: "Community",
};

/** PublicSiteTestimonial.fromDoc. */
export function testimonialFromDoc(id: string, data: Data): CmsTestimonial {
  const raw = text(data.category).toLowerCase();
  const img = data.imageUrl === null || data.imageUrl === undefined ? "" : String(data.imageUrl).trim();
  return {
    id,
    quote: text(data.quote).trim(),
    name: text(data.name).trim(),
    role: text(data.role).trim(),
    category: raw === "parent" || raw === "student" || raw === "teacher" ? raw : "other",
    imageUrl: img ? img : null,
    sortOrder: readSortOrder(data.sortOrder),
    active: data.active !== false,
  };
}

/** "Category[ · role] · #sort[ · Draft]". */
export function testimonialSubtitle(categoryLabel: string, t: CmsTestimonial, draftLabel: string): string {
  return `${categoryLabel}${t.role ? ` · ${t.role}` : ""} · #${t.sortOrder}${t.active ? "" : ` · ${draftLabel}`}`;
}

/** Highest sort order + 1 (1 for an empty list). */
export const nextTestimonialSort = (rows: { sortOrder: number }[]): number => rows.reduce((m, t) => (t.sortOrder > m ? t.sortOrder : m), 0) + 1;

export const avatarInitials = (name: string): string => initialsOf(name);

export type TestimonialForm = { quote: string; name: string; role: string; category: TestimonialCategory; imageUrl: string | null; sortOrder: string; active: boolean };

export function testimonialFormFrom(existing: CmsTestimonial | null, nextSortOrder: number): TestimonialForm {
  return {
    quote: existing?.quote ?? "",
    name: existing?.name ?? "",
    role: existing?.role ?? "",
    category: existing?.category ?? "parent",
    imageUrl: existing?.imageUrl ?? null,
    sortOrder: String(existing?.sortOrder ?? nextSortOrder),
    active: existing?.active ?? true,
  };
}

export const testimonialFormReady = (f: TestimonialForm): boolean => f.quote.trim() !== "" && f.name.trim() !== "";

/** PublicSiteTestimonial.toFirestore for an editor submit; imageUrl is written as null when empty. */
export function testimonialSavePayload(f: TestimonialForm, nextSortOrder: number): Data {
  const img = (f.imageUrl ?? "").trim();
  return {
    quote: f.quote.trim(),
    name: f.name.trim(),
    role: f.role.trim(),
    category: f.category,
    imageUrl: img ? img : null,
    sortOrder: dartIntTryParse(f.sortOrder) ?? nextSortOrder,
    active: f.active,
  };
}

/** importDefaultTestimonials: built-in quotes whose ids are not in the collection yet. */
export function defaultTestimonialsToImport(existingIds: Iterable<string>): { id: string; data: Data }[] {
  const have = new Set(existingIds);
  return DEFAULT_TESTIMONIALS.filter((t) => !have.has(t.id)).map((t) => ({
    id: t.id,
    data: { quote: t.quote, name: t.name, role: t.role, category: t.category, imageUrl: null, sortOrder: t.sortOrder, active: true },
  }));
}

export const DEFAULT_TESTIMONIAL_COUNT = DEFAULT_TESTIMONIALS.length;

// --- Social --------------------------------------------------------------------------

export const SOCIAL_NETWORKS = ["instagram", "facebook", "tiktok"] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
export type SocialDraft = Record<SocialNetwork, { enabled: boolean; url: string }>;

export const SOCIAL_LABELS: Record<SocialNetwork, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok" };

export function socialDraftFromData(data: Data | null | undefined): SocialDraft {
  const one = (raw: unknown) => {
    if (!raw || typeof raw !== "object") return { enabled: false, url: "" };
    const m = raw as Data;
    return { enabled: m.enabled === true, url: text(m.url) };
  };
  return { instagram: one(data?.instagram), facebook: one(data?.facebook), tiktok: one(data?.tiktok) };
}

export function socialSavePayload(d: SocialDraft): Data {
  const out: Data = {};
  for (const n of SOCIAL_NETWORKS) out[n] = { enabled: d[n].enabled, url: d[n].url.trim() };
  return out;
}

// --- Landing -------------------------------------------------------------------------

export const LANDING_SLOTS = ["main", "left", "right"] as const;
export type LandingSlot = (typeof LANDING_SLOTS)[number];
export type LandingDraft = { heroBackgroundColorHex: string; main: string; left: string; right: string };

export function landingDraftFromData(data: Data | null | undefined): LandingDraft {
  const hex = text(data?.heroBackgroundColorHex ?? DEFAULT_HERO_HEX).trim();
  return {
    heroBackgroundColorHex: hex || DEFAULT_HERO_HEX,
    main: text(data?.heroMainImageUrl),
    left: text(data?.heroLeftImageUrl),
    right: text(data?.heroRightImageUrl),
  };
}

export function landingSavePayload(d: LandingDraft): Data {
  const hex = d.heroBackgroundColorHex.trim();
  return {
    heroBackgroundColorHex: hex || DEFAULT_HERO_HEX,
    heroMainImageUrl: d.main.trim(),
    heroLeftImageUrl: d.left.trim(),
    heroRightImageUrl: d.right.trim(),
  };
}

/** parseHeroBackgroundArgb as an {r,g,b,a} colour: 6 hex digits (opaque) or 8 (ARGB); anything else is the default teal. */
export function heroBackgroundRgba(raw: string): { r: number; g: number; b: number; a: number } {
  let s = raw.trim();
  const fallback = { r: 0x00, g: 0x48, b: 0x4e, a: 1 };
  if (!s) return fallback;
  if (s.startsWith("#")) s = s.slice(1);
  if ((s.length === 6 || s.length === 8) && /^[0-9a-fA-F]+$/.test(s)) {
    const v = Number.parseInt(s, 16);
    const a = s.length === 8 ? ((v >>> 24) & 0xff) / 255 : 1;
    return { r: (v >> 16) & 0xff, g: (v >> 8) & 0xff, b: v & 0xff, a };
  }
  return fallback;
}

export function heroBackgroundCss(raw: string): string {
  const { r, g, b, a } = heroBackgroundRgba(raw);
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}

/** The swatch's starting colour for <input type="color"> ("#rrggbb"). */
export function heroBackgroundInputValue(raw: string): string {
  const { r, g, b } = heroBackgroundRgba(raw);
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/** _colorToHex6: "#RRGGBB" in upper case. */
export const colorToHex6 = (inputValue: string): string => `#${inputValue.replace(/^#/, "").slice(0, 6).toUpperCase()}`;

// --- Shell ---------------------------------------------------------------------------

export const CMS_TABS = ["pricing", "team", "testimonials", "social", "landing"] as const;
export type CmsTab = (typeof CMS_TABS)[number];

export const CMS_TAB_TEXT: Record<CmsTab, { title: string; subtitle: string }> = {
  pricing: {
    title: "Pricing",
    subtitle:
      "Three public tracks: Islamic & AdLam, Tutoring & Literacy, and Group Classes. Amounts here power the home page pricing cards and new enrollment estimates (4 weeks per month for individual tracks; 4.33 for group).",
  },
  team: {
    title: "Team on website",
    subtitle:
      "Copies the default team list into Firestore with stable IDs. Imported rows start inactive until you link a real user and activate them for the public site.",
  },
  testimonials: {
    title: "Testimonials",
    subtitle:
      "Quotes from parents, students and teachers shown on the home page. Only published quotes with a name appear; until you publish any, the three built-in quotes show.",
  },
  social: {
    title: "Social links",
    subtitle:
      "Choose which icons appear in the blue header bar. Each network stays hidden until you turn it on and add a valid https link.",
  },
  landing: {
    title: "Home hero",
    subtitle:
      "Customize the landing page hero strip: background color (hex) and optional image URLs (https). Leave URLs empty to use the built-in photos. Prefer dark hero colors so headline text stays readable. On the web, some stock sites block hotlinking or CORS—use Upload to host images reliably on Firebase Storage.",
  },
};

export const CMS_TITLE = "Public website — pricing & team";
