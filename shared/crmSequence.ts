// Shop and fabricator outreach: three fixed emails per contact, merged from
// the approved copy. Nothing in this file sends mail. The server renders a
// preview from these functions and, only when the existing outreach switches
// allow it, sends a slot that is already queued for that date.

export const SEQUENCE_SEGMENTS = ["A", "B", "C"] as const;
export type SequenceSegment = (typeof SEQUENCE_SEGMENTS)[number];

export const SEQUENCE_SEGMENT_LABELS: Record<SequenceSegment, string> = {
  A: "Shops with no website",
  B: "Shops with a website",
  C: "Fabricators",
};

/** From display name on every sequence email and every automated outreach send. */
export const CABINETDEALZ_FROM_NAME = "Old Guys Cabinetry";

export const SEQUENCE_SIGNATURE = `Old Guys Cabinetry
Old Guys Cabinetry line: [phone]
oldguyscabinetry.com`;

export const SEQUENCE_SLOTS = [1, 2, 3] as const;
export type SequenceStep = (typeof SEQUENCE_SLOTS)[number];

export const SEQUENCE_SLOT_LABELS: Record<SequenceStep, string> = {
  1: "Email 1",
  2: "Email 2",
  3: "Email 3",
};

/** Default gap between Email 1 and Email 2, and between Email 2 and Email 3. */
export const DEFAULT_SPACING_BUSINESS_DAYS = 5;
export const MIN_SPACING_BUSINESS_DAYS = 1;
export const MAX_SPACING_BUSINESS_DAYS = 30;

export const CADENCE_CAP = { min: 20, max: 50, default: 30 } as const;

export const SEQUENCE_TOKENS = [
  "First name",
  "Shop Name",
  "City",
  "shopdomain",
  "Brand",
  "rating",
  "phone",
  "demo link",
] as const;
export type SequenceToken = (typeof SEQUENCE_TOKENS)[number];

export type SequenceSlotStatus = "unscheduled" | "queued" | "sending" | "sent" | "paused" | "stopped_reply";

/** Statuses the CRM shows. `sending` is the in-flight claim and is reported as queued. */
export type SequenceSlotViewStatus = "unscheduled" | "queued" | "sent" | "paused" | "stopped_reply";

export function publicSlotStatus(status: SequenceSlotStatus): SequenceSlotViewStatus {
  return status === "sending" ? "queued" : status;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function signatureBlock(): string {
  return SEQUENCE_SIGNATURE;
}

function email(subject: string, body: string): { subject: string; body: string } {
  return { subject, body: `${body.trim()}\n\n${signatureBlock()}` };
}

/**
 * Approved copy (Tom, Dec 2 2026). Subjects and bodies are verbatim except the
 * personal sign-off, which is the shared Old Guys Cabinetry block. Email 1 has no
 * demo link.
 */
export const SEQUENCE_TEMPLATES: Record<SequenceSegment, Record<SequenceStep, { subject: string; body: string }>> = {
  A: {
    1: email(
      "[Shop Name], priced online under your name",
      `Hi [First name],

I was going through [City] cabinet shops and couldn't find a website for [Shop Name]. Your [rating]-star reviews say the work is good, so the gap is the homeowner searching at 9pm who never finds you.

Old Guys Cabinetry gives you a branded page with a 3D kitchen designer and live cabinet and countertop pricing. The homeowner draws the room, sees a real number, and the lead comes to you with the layout attached.

Can I show you a 10-minute demo with [Shop Name] on it?`,
    ),
    2: email(
      "Re: [Shop Name], priced online under your name",
      `Hi [First name],

Following up on my note about a page for [Shop Name]. A different angle: most [City] homeowners start on their phone, and a shop with no page simply isn't in that search.

Here's a sample shop page with the designer working: [demo link]. Yours would carry your name and your lines, and you wouldn't need to build or maintain anything.

Worth a 10-minute look this week?`,
    ),
    3: email(
      "Close the loop, [Shop Name]?",
      `Hi [First name],

Last note from me. If the timing's wrong, just say so and I'll stop.

If it's right, the setup is simple. You send your door samples and logo, and we build the branded page and pricing for you. Most of the work is on our side.

Reply "yes" and I'll send two times for a 10-minute call.`,
    ),
  },
  B: {
    1: email(
      "A price at the end of [shopdomain]",
      `Hi [First name],

I looked at [shopdomain]. You carry [Brand] and the showroom photos are strong, but a homeowner browsing at night hits a dead end with no price.

Old Guys Cabinetry adds a 3D kitchen designer with live cabinet and countertop pricing to the site you already have. The homeowner designs, sees a real number, and reaches you with the layout and measurements done, so your first call is about the job, not the tape measure.

Open to a 10-minute walkthrough this week?`,
    ),
    2: email(
      "Re: A price at the end of [shopdomain]",
      `Hi [First name],

One more angle on my last note. Your site already brings in the traffic. The designer turns those visitors into leads with a layout and a number attached, instead of a "call us for a quote" form.

Here's a 60-second look on a sample shop site: [demo link]. It sits on your existing site, so nothing gets rebuilt.

Want a 10-minute walkthrough?`,
    ),
    3: email(
      "Last note on [shopdomain]",
      `Hi [First name],

Closing the loop. If it's not a fit, tell me and I'll stop.

If you'd rather not touch your site at all, we can also host a branded designer page that links from it, carrying [Brand] and your other lines.

Reply "yes" and I'll send two times.`,
    ),
  },
  C: {
    1: email(
      "Countertop jobs around [City]. What's your radius?",
      `Hi [First name],

Old Guys Cabinetry homeowners design kitchens in 3D and get a countertop estimate in [City]. We're picking local fabricators to quote those jobs.

Each job reaches you with the layout, square footage and edge profile. You set your service radius and job size, and you decide whether you template or the installer does.

Before I send anything, two questions: how far around [City] do you go, and do you template in-house?`,
    ),
    2: email(
      "Re: Countertop jobs around [City]",
      `Hi [First name],

Answering the two things fabricators ask next. You get paid on delivery, and there's no exclusivity, so keep every customer and channel you already have.

Jobs come in with the measurements and edge profile from the homeowner's design, so you can quote without a first site visit.

What's your service radius around [City]?`,
    ),
    3: email(
      "[City] countertops, last note",
      `Hi [First name],

Last one from me. If countertop jobs from [City] homeowners aren't a fit, say so and I'll take you off the list.

If they are, send me your radius and smallest job size you'll take, and I'll set you up to receive estimates. Payout is on delivery and there's no exclusivity.

Reply with your radius to get started.`,
    ),
  },
};

export type SequenceContactSource = {
  company?: string | null;
  notes?: string | null;
  title?: string | null;
  contactName?: string | null;
  location?: string | null;
  contactFirstName?: string | null;
  shopName?: string | null;
  contactCity?: string | null;
  contactWebsite?: string | null;
  contactBrands?: string | null;
  contactRating?: string | null;
};

export type SequenceConfig = {
  /** Old Guys Cabinetry's line. Empty until someone sets it. Never invented. */
  cabinetdealzLine: string | null;
  /** Sample page used for [demo link]. Empty until someone sets it. */
  demoLink: string | null;
};

export const EMPTY_SEQUENCE_CONFIG: SequenceConfig = { cabinetdealzLine: null, demoLink: null };

const FABRICATOR_COMPANY = /^fabricator prospect\b/i;
const FABRICATOR_MARKER = "fabricator_list_";
const SHOP_COMPANY = /^cabinet shop prospect$/i;

export function isFabricatorContact(source: Pick<SequenceContactSource, "company" | "notes">): boolean {
  if (FABRICATOR_COMPANY.test((source.company ?? "").trim())) return true;
  return (source.notes ?? "").includes(FABRICATOR_MARKER);
}

const EMPTY_WEBSITE = /^(n\/a|na|none|no|no website|-+|unknown)$/i;

export function cleanWebsite(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw || EMPTY_WEBSITE.test(raw)) return null;
  return raw;
}

/** Hostname without www, for the [shopdomain] token. */
export function shopDomain(website: string | null | undefined): string | null {
  const raw = cleanWebsite(website);
  if (!raw) return null;
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const host = new URL(withProto).hostname.replace(/^www\./i, "").toLowerCase();
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

function notesLine(notes: string | null | undefined, label: string): string | null {
  const match = new RegExp(`(?:^|\\n)\\s*${label}\\s*:\\s*(.+)$`, "im").exec(notes ?? "");
  const value = match?.[1]?.split("|")[0]?.trim() ?? "";
  return value || null;
}

function firstUrl(notes: string | null | undefined): string | null {
  const match = /https?:\/\/[^\s|<>"']+/i.exec(notes ?? "");
  return match ? match[0].replace(/[),.;]+$/, "") : null;
}

export function resolveWebsite(source: SequenceContactSource): string | null {
  return cleanWebsite(source.contactWebsite) ?? cleanWebsite(notesLine(source.notes, "Website")) ?? cleanWebsite(firstUrl(source.notes));
}

export function resolveShopName(source: SequenceContactSource): string | null {
  const override = source.shopName?.trim();
  if (override) return override;
  const company = (source.company ?? "").trim();
  const fabricator = /^fabricator prospect\s*-\s*(.+)$/i.exec(company);
  if (fabricator?.[1]?.trim()) return fabricator[1].trim();
  const titled = /^cabinet shop prospect\s+[—-]\s*(.+?)\s*\([^)]*\)\s*$/i.exec((source.title ?? "").trim());
  if (titled?.[1]?.trim()) return titled[1].trim();
  if (SHOP_COMPANY.test(company)) return source.contactName?.trim() || null;
  return source.contactName?.trim() || source.title?.trim() || null;
}

export function resolveFirstName(source: SequenceContactSource, shopName: string | null): string | null {
  const override = source.contactFirstName?.trim();
  if (override) return override;
  const name = (source.contactName ?? "").trim();
  if (!name) return null;
  if (shopName && name.toLowerCase() === shopName.toLowerCase()) return null;
  if (/cabinet|llc|inc\b|shop|stone|granite|countertop/i.test(name)) return null;
  const first = name.split(/\s+/)[0] ?? "";
  return /^[A-Za-z][A-Za-z'.-]*$/.test(first) ? first : null;
}

export function resolveCity(source: SequenceContactSource): string | null {
  const override = source.contactCity?.trim();
  if (override) return override;
  const fromNotes = notesLine(source.notes, "Location") ?? notesLine(source.notes, "City");
  const fromLocation = (source.location ?? "").trim();
  const raw = fromNotes || fromLocation;
  if (!raw) {
    const titled = /\(([^)]+)\)\s*$/.exec((source.title ?? "").trim());
    if (!titled) return null;
    const city = titled[1].split(",")[0]?.trim() ?? "";
    return city || null;
  }
  const city = raw.split(",")[0]?.trim() ?? "";
  return city || null;
}

export function resolveBrands(source: SequenceContactSource): string | null {
  const override = source.contactBrands?.trim();
  if (override) return override;
  const line = notesLine(source.notes, "Brands carried") ?? notesLine(source.notes, "Brands");
  return line?.trim() || null;
}

export function resolveRating(source: SequenceContactSource): string | null {
  const override = source.contactRating?.trim();
  if (override) return override.replace(/\s*star(s)?$/i, "");
  const line = notesLine(source.notes, "Google rating") ?? notesLine(source.notes, "Rating");
  if (!line) return null;
  const match = /(\d(?:\.\d)?)/.exec(line);
  return match?.[1] ?? null;
}

/** Fabricators are C. A listed website is B. Otherwise A. */
export function selectSequenceSegment(source: SequenceContactSource): SequenceSegment {
  if (isFabricatorContact(source)) return "C";
  return resolveWebsite(source) ? "B" : "A";
}

export type SequenceMergeValues = Record<SequenceToken, string | null>;

export function sequenceMergeValues(source: SequenceContactSource, config: SequenceConfig = EMPTY_SEQUENCE_CONFIG): SequenceMergeValues {
  const shopName = resolveShopName(source);
  const website = resolveWebsite(source);
  return {
    "First name": resolveFirstName(source, shopName),
    "Shop Name": shopName,
    City: resolveCity(source),
    shopdomain: shopDomain(website),
    Brand: resolveBrands(source),
    rating: resolveRating(source),
    phone: cleanConfig(config.cabinetdealzLine),
    "demo link": cleanConfig(config.demoLink),
  };
}

function cleanConfig(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  return raw || null;
}

export function normalizeSpacing(value: unknown): number {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_SPACING_BUSINESS_DAYS;
  return Math.min(MAX_SPACING_BUSINESS_DAYS, Math.max(MIN_SPACING_BUSINESS_DAYS, n));
}

export function normalizeCadenceCap(value: unknown): number {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return CADENCE_CAP.default;
  return Math.min(CADENCE_CAP.max, Math.max(CADENCE_CAP.min, n));
}

const TOKEN_PATTERN = /\[(First name|Shop Name|City|shopdomain|Brand|rating|phone|demo link)\]/g;

export type MergedSequenceText = {
  text: string;
  html: string;
  missingTokens: SequenceToken[];
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Missing tokens stay visible. Text gets a marker; HTML gets a highlight. */
export function mergeSequenceText(template: string, values: Partial<SequenceMergeValues>): MergedSequenceText {
  const missing = new Set<SequenceToken>();
  const replace = (token: string) => {
    const key = token as SequenceToken;
    const value = values[key];
    if (value == null || value.trim() === "") {
      missing.add(key);
      return { text: `⚠ [${key}]`, html: `<mark data-missing-token="${escapeHtml(key)}" style="background:#fde68a;color:#78350f;padding:0 2px">[${escapeHtml(key)}]</mark>` };
    }
    return { text: value.trim(), html: escapeHtml(value.trim()) };
  };
  let text = "";
  let html = "";
  let last = 0;
  const pattern = new RegExp(TOKEN_PATTERN.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(template))) {
    const index = match.index;
    text += template.slice(last, index);
    html += escapeHtml(template.slice(last, index));
    const filled = replace(match[1] ?? "");
    text += filled.text;
    html += filled.html;
    last = index + match[0].length;
  }
  text += template.slice(last);
  html += escapeHtml(template.slice(last));
  return { text, html, missingTokens: SEQUENCE_TOKENS.filter((token) => missing.has(token)) };
}

function paragraphHtml(textHtml: string): string {
  const parts = textHtml.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  return parts.map((part) => `<p style="margin:0 0 14px">${part.replace(/\n/g, "<br>")}</p>`).join("");
}

export type RenderedSequenceSlot = {
  step: SequenceStep;
  label: string;
  subject: string;
  text: string;
  html: string;
  missingTokens: SequenceToken[];
};

export function renderSequenceSlot(segment: SequenceSegment, step: SequenceStep, values: Partial<SequenceMergeValues>): RenderedSequenceSlot {
  const template = SEQUENCE_TEMPLATES[segment][step];
  const subject = mergeSequenceText(template.subject, values);
  const body = mergeSequenceText(template.body, values);
  const missing = SEQUENCE_TOKENS.filter((token) => subject.missingTokens.includes(token) || body.missingTokens.includes(token));
  return {
    step,
    label: SEQUENCE_SLOT_LABELS[step],
    subject: subject.text,
    text: body.text,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:600px">${paragraphHtml(body.html)}</div>`,
    missingTokens: missing,
  };
}

export function renderSequenceSlots(segment: SequenceSegment, values: Partial<SequenceMergeValues>): RenderedSequenceSlot[] {
  return SEQUENCE_SLOTS.map((step) => renderSequenceSlot(segment, step, values));
}

/** "Old Guys Cabinetry <address>" from a configured From header. No personal name. */
export function cabinetdealzFromHeader(configuredFrom: string | null | undefined): string | undefined {
  const raw = (configuredFrom ?? "").trim();
  if (!raw) return undefined;
  const angled = /<([^<>\s]+@[^<>\s]+)>/.exec(raw);
  const bare = angled?.[1] ?? (/^[^\s<>]+@[^\s<>]+$/.exec(raw)?.[0] ?? null);
  if (!bare) return CABINETDEALZ_FROM_NAME;
  return `${CABINETDEALZ_FROM_NAME} <${bare}>`;
}

// ── Dates (business days, America/New_York calendar day) ─────────────────────

export function calendarDay(now: Date, timeZone = "America/New_York"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseIso(iso: string): Date {
  if (!isIsoDate(iso)) throw new Error(`Not a calendar date: ${iso}`);
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12));
}

function formatIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addCalendarDays(iso: string, days: number): string {
  const date = parseIso(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return formatIso(date);
}

/** 0 Sunday … 6 Saturday, from the calendar date itself. */
export function weekdayIndex(iso: string): number {
  return parseIso(iso).getUTCDay();
}

export function isWeekday(iso: string): boolean {
  const day = weekdayIndex(iso);
  return day !== 0 && day !== 6;
}

/** The same date when it is Mon–Fri, otherwise the following Monday. */
export function firstSendDay(iso: string): string {
  let day = iso;
  while (!isWeekday(day)) day = addCalendarDays(day, 1);
  return day;
}

/** The next Mon–Fri strictly after this date. */
export function nextSendDay(iso: string): string {
  return firstSendDay(addCalendarDays(iso, 1));
}

/**
 * Move forward `days` business days, not counting the start date.
 * Saturday + 1 = Monday. Friday + 5 = the next Friday.
 */
export function addBusinessDays(iso: string, days: number): string {
  const steps = Math.max(0, Math.trunc(days));
  let day = iso;
  let left = steps;
  while (left > 0) {
    day = addCalendarDays(day, 1);
    if (isWeekday(day)) left -= 1;
  }
  return day;
}

export function followUpDates(email1On: string, spacingBusinessDays: number): { email2On: string; email3On: string } {
  const spacing = normalizeSpacing(spacingBusinessDays);
  const email2On = addBusinessDays(email1On, spacing);
  return { email2On, email3On: addBusinessDays(email2On, spacing) };
}

// ── Send-cadence experiment ───────────────────────────────────────────────────

export type PlanSlot = {
  key: string;
  dealId: number;
  segment: SequenceSegment;
  step: SequenceStep;
  status: SequenceSlotStatus;
  /** Effective send date. Null until someone sets Email 1 or the experiment queues it. */
  scheduledOn: string | null;
  /** Original date, kept when a weekend or cap rolls scheduledOn forward. */
  sortOn: string | null;
  contactPaused: boolean;
  /** Has a usable email and is still in the sequence population. */
  eligible: boolean;
};

export type SegmentDayLock = { day: string; segment: SequenceSegment } | null;

export type SegmentProgress = {
  total: number;
  started: number;
  remaining: number;
  paused: number;
  queued: number;
};

export type SequenceProgress = {
  activeSegment: SequenceSegment | null;
  segments: Record<SequenceSegment, SegmentProgress>;
  overall: { total: number; started: number; remaining: number };
};

const SEGMENT_RANK: Record<SequenceSegment, number> = { A: 0, B: 1, C: 2 };

function emptyProgress(): SegmentProgress {
  return { total: 0, started: 0, remaining: 0, paused: 0, queued: 0 };
}

/** A contact has started once Email 1 is sent. Remaining contacts block the next segment. */
export function sequenceProgress(slots: readonly PlanSlot[]): SequenceProgress {
  const contacts = new Map<number, { segment: SequenceSegment; eligible: boolean; started: boolean; paused: boolean; stopped: boolean }>();
  for (const slot of slots) {
    let row = contacts.get(slot.dealId);
    if (!row) {
      row = { segment: slot.segment, eligible: slot.eligible, started: false, paused: slot.contactPaused, stopped: false };
      contacts.set(slot.dealId, row);
    }
    if (!slot.eligible) row.eligible = false;
    if (slot.contactPaused || slot.status === "paused") row.paused = true;
    if (slot.step === 1 && slot.status === "sent") row.started = true;
    if (slot.step === 1 && slot.status === "stopped_reply") row.stopped = true;
  }
  const segments: Record<SequenceSegment, SegmentProgress> = { A: emptyProgress(), B: emptyProgress(), C: emptyProgress() };
  contacts.forEach((row) => {
    if (!row.eligible || row.stopped) return;
    const bucket = segments[row.segment];
    bucket.total += 1;
    if (row.started) bucket.started += 1;
    else {
      bucket.remaining += 1;
      if (row.paused) bucket.paused += 1;
    }
  });
  for (const slot of slots) {
    if (!slot.eligible || slot.status !== "queued") continue;
    segments[slot.segment].queued += 1;
  }
  const activeSegment = SEQUENCE_SEGMENTS.find((segment) => segments[segment].remaining > 0) ?? null;
  const overall = {
    total: segments.A.total + segments.B.total + segments.C.total,
    started: segments.A.started + segments.B.started + segments.C.started,
    remaining: segments.A.remaining + segments.B.remaining + segments.C.remaining,
  };
  return { activeSegment, segments, overall };
}

function sortKey(slot: PlanSlot): string {
  return slot.sortOn ?? slot.scheduledOn ?? "9999-99-99";
}

function compareSendOrder(a: PlanSlot, b: PlanSlot): number {
  const followUp = (slot: PlanSlot) => (slot.step === 1 ? 1 : 0);
  const byFollowUp = followUp(a) - followUp(b);
  if (byFollowUp !== 0) return byFollowUp;
  const byDate = sortKey(a).localeCompare(sortKey(b));
  if (byDate !== 0) return byDate;
  const bySegment = SEGMENT_RANK[a.segment] - SEGMENT_RANK[b.segment];
  if (bySegment !== 0) return bySegment;
  if (a.step !== b.step) return a.step - b.step;
  return a.dealId - b.dealId;
}

function isOpen(slot: PlanSlot): boolean {
  return slot.eligible && !slot.contactPaused && slot.status !== "paused" && slot.status !== "stopped_reply" && slot.status !== "sent" && slot.status !== "sending";
}

export type SequenceDayPlan = {
  send: PlanSlot[];
  defer: Array<{ key: string; scheduledOn: string }>;
  activeSegment: SequenceSegment | null;
  /** Segment whose Email 1s may start today. Holds through the calendar day so the next segment waits until tomorrow. */
  lock: SegmentDayLock;
  progress: SequenceProgress;
  remainingCap: number;
};

/**
 * Who may send on `today`.
 * Experiment off: anything queued for today or earlier, any day, up to `cap`,
 * overflow to the next calendar day. No segment gate and no new Email 1s.
 * Experiment on: Monday–Friday only. Follow-ups already dated keep that order
 * and go first. New Email 1s come only from the active segment (A, then B,
 * then C). A segment finishes when every eligible contact has Email 1 sent.
 * The next segment's Email 1s wait until the next allowed day. Weekend items
 * and anything over the cap move to the next allowed day without changing
 * their relative order (`sortOn`).
 */
export function planSequenceDay(input: {
  today: string;
  cap: number;
  alreadySentToday: number;
  experiment: boolean;
  slots: readonly PlanSlot[];
  lock?: SegmentDayLock;
}): SequenceDayPlan {
  const progress = sequenceProgress(input.slots);
  const cap = Math.max(0, Math.trunc(Number.isFinite(input.cap) ? input.cap : 0));
  const room = Math.max(0, cap - Math.max(0, Math.trunc(input.alreadySentToday)));
  let activeSegment = progress.activeSegment;
  let lock = input.lock ?? null;
  if (input.experiment) {
    if (lock && lock.day === input.today) activeSegment = lock.segment;
    else if (activeSegment) lock = { day: input.today, segment: activeSegment };
    else lock = null;
  }

  const followUps = input.slots.filter((slot) => {
    if (!isOpen(slot) || slot.step === 1) return false;
    if (slot.status !== "queued" || !slot.scheduledOn) return false;
    if (slot.scheduledOn > input.today) return false;
    const email1 = input.slots.find((other) => other.dealId === slot.dealId && other.step === 1);
    return email1?.status === "sent";
  });

  const email1s = input.experiment
    ? input.slots.filter((slot) => {
      if (!isOpen(slot) || slot.step !== 1 || slot.segment !== activeSegment) return false;
      if (slot.status !== "queued" && slot.status !== "unscheduled") return false;
      if (slot.scheduledOn && slot.scheduledOn > input.today) return false;
      return true;
    })
    : input.slots.filter((slot) => isOpen(slot) && slot.step === 1 && slot.status === "queued" && slot.scheduledOn != null && slot.scheduledOn <= input.today);

  const weekendHold = input.experiment && !isWeekday(input.today);
  if (weekendHold) {
    const monday = firstSendDay(input.today);
    const rolling = input.slots.filter((slot) => {
      if (!isOpen(slot) || slot.status !== "queued" || !slot.scheduledOn || slot.scheduledOn >= monday) return false;
      if (slot.step === 1) return true;
      const email1 = input.slots.find((other) => other.dealId === slot.dealId && other.step === 1);
      return email1?.status === "sent";
    }).sort(compareSendOrder);
    return {
      send: [],
      defer: rolling.map((slot) => ({ key: slot.key, scheduledOn: monday })),
      activeSegment,
      lock,
      progress,
      remainingCap: room,
    };
  }
  const ordered = [...followUps, ...email1s].sort(compareSendOrder);
  const send: PlanSlot[] = [];
  const held: PlanSlot[] = [];
  const seenDeal = new Set<number>();
  for (const slot of ordered) {
    if (send.length >= room || seenDeal.has(slot.dealId)) held.push(slot);
    else {
      seenDeal.add(slot.dealId);
      send.push(slot);
    }
  }
  const overflowDay = input.experiment ? nextSendDay(input.today) : addCalendarDays(input.today, 1);
  const defer = held
    .filter((slot) => slot.scheduledOn != null && slot.scheduledOn <= input.today)
    .map((slot) => ({ key: slot.key, scheduledOn: overflowDay }));
  return { send, defer, activeSegment, lock, progress, remainingCap: room - send.length };
}

/** Claim a queued slot. A second claim, or a sent slot, does not send again. */
export function claimSlot(slot: { status: SequenceSlotStatus }): boolean {
  if (slot.status !== "queued") return false;
  slot.status = "sending";
  return true;
}

export function finishSlot(slot: { status: SequenceSlotStatus }, ok: boolean): void {
  if (slot.status !== "sending") return;
  slot.status = ok ? "sent" : "queued";
}

export function automatedSequenceMaySend(input: { envEnabled: boolean; adminEnabled: boolean; mode: "preview" | "approval" | "auto" }): { ok: true } | { ok: false; reason: string } {
  if (!input.envEnabled) return { ok: false, reason: "OUTREACH_ENABLED is off" };
  if (!input.adminEnabled) return { ok: false, reason: "outreach switch is off" };
  if (input.mode === "preview") return { ok: false, reason: "preview mode does not send" };
  if (input.mode === "approval") return { ok: false, reason: "approval mode waits for the existing approve control" };
  return { ok: true };
}

export function slotKey(dealId: number, step: SequenceStep): string {
  return `${dealId}:${step}`;
}
