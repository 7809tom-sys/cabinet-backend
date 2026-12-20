// Database side of the three-email sequence. Preview only reads. Sends happen
// in runSequenceTick, and only when the existing outreach switches are on
// automatic. A slot is claimed queued → sending before the mailer is called,
// so a second tick cannot send it again.

import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  crmDeals,
  outreachCadenceLog,
  outreachEnrollments,
  outreachEvents,
  outreachMessages,
  outreachSequenceContacts,
  outreachSequenceSettings,
  outreachSequenceSlots,
  outreachSuppressions,
} from "../../../drizzle/schema";
import { isValidContactEmail, normalizeContactEmail } from "@shared/crmContactImport";
import {
  CABINETDEALZ_FROM_NAME,
  CADENCE_CAP,
  EMPTY_SEQUENCE_CONFIG,
  SEQUENCE_SLOTS,
  addBusinessDays,
  automatedSequenceMaySend,
  cabinetdealzFromHeader,
  calendarDay,
  followUpDates,
  isIsoDate,
  nextSendDay,
  normalizeCadenceCap,
  normalizeSpacing,
  isWeekday,
  planSequenceDay,
  publicSlotStatus,
  renderSequenceSlots,
  selectSequenceSegment,
  sequenceMergeValues,
  sequenceProgress,
  slotKey,
  type PlanSlot,
  type SequenceConfig,
  type SequenceSegment,
  type SequenceStep,
  type SegmentDayLock,
} from "@shared/crmSequence";
import { effectiveMode } from "./config";
import type { OutreachDeps } from "./engine";
import { unsubscribeUrl } from "./render";
import { newUnsubscribeToken } from "./contacts";
import { isMissingSchemaError } from "../orderSchemaGuard";
import type { OutreachDb } from "./store";

export const SEQUENCE_SCHEMA_MESSAGE = "The sequence tables are not in the database yet. Run docs/sql/0319_crm_sequence_slots.tidb.sql first. Nothing was sent.";

const SETTINGS_ID = 1;

type DealRow = {
  id: number;
  contactName: string | null;
  contactEmail: string | null;
  company: string | null;
  title: string | null;
  location: string | null;
  notes: string | null;
  affiliateId: number | null;
};

function affected(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  return Number((header as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
}

function flag(value: boolean | number | null | undefined): boolean {
  return value === true || value === 1;
}

function dealSource(deal: DealRow, contact?: typeof outreachSequenceContacts.$inferSelect | null) {
  return {
    company: deal.company,
    notes: deal.notes,
    title: deal.title,
    contactName: deal.contactName,
    location: deal.location,
    contactFirstName: contact?.contactFirstName ?? null,
    shopName: contact?.shopName ?? null,
    contactCity: contact?.contactCity ?? null,
    contactWebsite: contact?.contactWebsite ?? null,
    contactBrands: contact?.contactBrands ?? null,
    contactRating: contact?.contactRating ?? null,
  };
}

async function loadSettings(db: OutreachDb): Promise<{
  config: SequenceConfig;
  cadenceEnabled: boolean;
  cadenceDailyCap: number;
  lock: SegmentDayLock;
}> {
  const [row] = await db.select().from(outreachSequenceSettings).where(eq(outreachSequenceSettings.id, SETTINGS_ID)).limit(1);
  if (!row) {
    return { config: EMPTY_SEQUENCE_CONFIG, cadenceEnabled: false, cadenceDailyCap: CADENCE_CAP.default, lock: null };
  }
  const segment = row.lockSegment === "A" || row.lockSegment === "B" || row.lockSegment === "C" ? row.lockSegment : null;
  return {
    config: { cabinetdealzLine: row.cabinetdealzLine, demoLink: row.demoLink },
    cadenceEnabled: flag(row.cadenceEnabled),
    cadenceDailyCap: normalizeCadenceCap(row.cadenceDailyCap),
    lock: row.lockDay && segment ? { day: row.lockDay, segment } : null,
  };
}

async function loadDeal(db: OutreachDb, dealId: number): Promise<DealRow | null> {
  const [deal] = await db.select({
    id: crmDeals.id,
    contactName: crmDeals.contactName,
    contactEmail: crmDeals.contactEmail,
    company: crmDeals.company,
    title: crmDeals.title,
    location: crmDeals.location,
    notes: crmDeals.notes,
    affiliateId: crmDeals.affiliateId,
  }).from(crmDeals).where(eq(crmDeals.id, dealId)).limit(1);
  return deal ?? null;
}

const populationWhere = and(
  isNull(crmDeals.affiliateId),
  or(
    sql`${crmDeals.company} LIKE 'Fabricator prospect%'`,
    eq(crmDeals.company, "Cabinet shop prospect"),
    sql`${crmDeals.notes} LIKE '%fabricator_list_%'`,
    sql`${crmDeals.notes} LIKE '%cabinet_shop_list_%'`,
  ),
);

function viewStatus(status: PlanSlot["status"], contactPaused: boolean): ReturnType<typeof publicSlotStatus> {
  if (contactPaused && status !== "sent" && status !== "stopped_reply") return "paused";
  return publicSlotStatus(status);
}

export async function previewSequence(db: OutreachDb, dealId: number) {
  const deal = await loadDeal(db, dealId);
  if (!deal) return null;
  let contact: typeof outreachSequenceContacts.$inferSelect | null = null;
  let slotRows: Array<typeof outreachSequenceSlots.$inferSelect> = [];
  let config = EMPTY_SEQUENCE_CONFIG;
  let spacing = 5;
  try {
    const settings = await loadSettings(db);
    config = settings.config;
    const [row] = await db.select().from(outreachSequenceContacts).where(eq(outreachSequenceContacts.dealId, dealId)).limit(1);
    contact = row ?? null;
    spacing = normalizeSpacing(contact?.spacingBusinessDays);
    slotRows = await db.select().from(outreachSequenceSlots).where(eq(outreachSequenceSlots.dealId, dealId));
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
  }
  const source = dealSource(deal, contact);
  const segment = selectSequenceSegment(source);
  const values = sequenceMergeValues(source, config);
  const rendered = renderSequenceSlots(segment, values);
  const paused = flag(contact?.contactPaused);
  const slots = rendered.map((slot) => {
    const row = slotRows.find((item) => item.stepIndex === slot.step);
    const status = (row?.status ?? "unscheduled") as PlanSlot["status"];
    return {
      step: slot.step,
      label: slot.label,
      status: viewStatus(status, paused),
      stopReason: row?.stopReason ?? null,
      scheduledOn: row?.scheduledOn ?? null,
      sentAt: row?.sentAt ? new Date(row.sentAt).toISOString() : null,
      subject: slot.subject,
      text: slot.text,
      html: slot.html,
      missingTokens: slot.missingTokens,
    };
  });
  return {
    dealId,
    segment,
    segmentLabel: segment === "A" ? "Shops with no website" : segment === "B" ? "Shops with a website" : "Fabricators",
    spacingBusinessDays: spacing,
    fromDisplayName: CABINETDEALZ_FROM_NAME,
    sendsEmail: false as const,
    fields: values,
    slots,
  };
}

export async function saveSequenceConfig(db: OutreachDb, input: { cabinetdealzLine: string | null; demoLink: string | null; cadenceEnabled: boolean; cadenceDailyCap: number }) {
  const values = {
    cabinetdealzLine: input.cabinetdealzLine?.trim() || null,
    demoLink: input.demoLink?.trim() || null,
    cadenceEnabled: input.cadenceEnabled,
    cadenceDailyCap: normalizeCadenceCap(input.cadenceDailyCap),
  };
  await db.insert(outreachSequenceSettings).values({ id: SETTINGS_ID, ...values }).onDuplicateKeyUpdate({ set: values });
  return { ...values, fromDisplayName: CABINETDEALZ_FROM_NAME, capBounds: CADENCE_CAP };
}

export async function readSequenceConfig(db: OutreachDb) {
  const settings = await loadSettings(db);
  return {
    cabinetdealzLine: settings.config.cabinetdealzLine ?? "",
    demoLink: settings.config.demoLink ?? "",
    cadenceEnabled: settings.cadenceEnabled,
    cadenceDailyCap: settings.cadenceDailyCap,
    fromDisplayName: CABINETDEALZ_FROM_NAME,
    capBounds: CADENCE_CAP,
  };
}

export async function saveSequenceFields(db: OutreachDb, dealId: number, fields: {
  contactFirstName?: string | null;
  shopName?: string | null;
  contactCity?: string | null;
  contactWebsite?: string | null;
  contactBrands?: string | null;
  contactRating?: string | null;
}) {
  const blank = (value: string | null | undefined) => {
    const text = value?.trim() ?? "";
    return text ? text : null;
  };
  const values = {
    contactFirstName: blank(fields.contactFirstName),
    shopName: blank(fields.shopName),
    contactCity: blank(fields.contactCity),
    contactWebsite: blank(fields.contactWebsite),
    contactBrands: blank(fields.contactBrands),
    contactRating: blank(fields.contactRating),
  };
  await db.insert(outreachSequenceContacts).values({ dealId, ...values }).onDuplicateKeyUpdate({ set: values });
  return previewSequence(db, dealId);
}

function datesFor(email1On: string, spacing: number, email2On?: string | null, email3On?: string | null) {
  const auto = followUpDates(email1On, spacing);
  const second = email2On ?? auto.email2On;
  const third = email3On ?? addBusinessDays(second, spacing);
  return { email2On: second, email3On: third };
}

async function writeSlot(db: OutreachDb, dealId: number, step: SequenceStep, patch: { status: PlanSlot["status"]; scheduledOn: string | null; sortOn: string | null; dateManual: boolean }) {
  const [existing] = await db.select().from(outreachSequenceSlots)
    .where(and(eq(outreachSequenceSlots.dealId, dealId), eq(outreachSequenceSlots.stepIndex, step))).limit(1);
  if (existing && (existing.status === "sent" || existing.status === "stopped_reply")) return;
  if (!existing) {
    await db.insert(outreachSequenceSlots).values({ dealId, stepIndex: step, ...patch });
    return;
  }
  if (existing.dateManual && step !== 1 && patch.dateManual === false) {
    await db.update(outreachSequenceSlots).set({ status: existing.status === "paused" ? "paused" : "queued" })
      .where(eq(outreachSequenceSlots.id, existing.id));
    return;
  }
  await db.update(outreachSequenceSlots).set(patch).where(eq(outreachSequenceSlots.id, existing.id));
}

export async function scheduleSequence(db: OutreachDb, input: {
  dealId: number;
  email1On: string;
  spacingBusinessDays?: number;
  email2On?: string | null;
  email3On?: string | null;
}) {
  if (!isIsoDate(input.email1On)) throw new Error("Email 1 date must be YYYY-MM-DD.");
  for (const date of [input.email2On, input.email3On]) {
    if (date && !isIsoDate(date)) throw new Error("Follow-up dates must be YYYY-MM-DD.");
  }
  const deal = await loadDeal(db, input.dealId);
  if (!deal) return null;
  const spacing = normalizeSpacing(input.spacingBusinessDays);
  await db.insert(outreachSequenceContacts).values({ dealId: input.dealId, spacingBusinessDays: spacing })
    .onDuplicateKeyUpdate({ set: { spacingBusinessDays: spacing } });
  const [secondExisting] = await db.select().from(outreachSequenceSlots)
    .where(and(eq(outreachSequenceSlots.dealId, input.dealId), eq(outreachSequenceSlots.stepIndex, 2))).limit(1);
  const [thirdExisting] = await db.select().from(outreachSequenceSlots)
    .where(and(eq(outreachSequenceSlots.dealId, input.dealId), eq(outreachSequenceSlots.stepIndex, 3))).limit(1);
  const email2On = input.email2On ?? (secondExisting?.dateManual ? secondExisting.scheduledOn : null);
  const email3On = input.email3On ?? (thirdExisting?.dateManual ? thirdExisting.scheduledOn : null);
  const dates = datesFor(input.email1On, spacing, email2On, email3On);
  const [firstExisting] = await db.select().from(outreachSequenceSlots)
    .where(and(eq(outreachSequenceSlots.dealId, input.dealId), eq(outreachSequenceSlots.stepIndex, 1))).limit(1);
  if (!firstExisting || (firstExisting.status !== "sent" && firstExisting.status !== "stopped_reply")) {
    await writeSlot(db, input.dealId, 1, { status: "queued", scheduledOn: input.email1On, sortOn: input.email1On, dateManual: false });
  }
  await writeSlot(db, input.dealId, 2, {
    status: "queued",
    scheduledOn: dates.email2On,
    sortOn: secondExisting?.dateManual ? secondExisting.sortOn : dates.email2On,
    dateManual: Boolean(input.email2On) || flag(secondExisting?.dateManual),
  });
  await writeSlot(db, input.dealId, 3, {
    status: "queued",
    scheduledOn: dates.email3On,
    sortOn: thirdExisting?.dateManual ? thirdExisting.sortOn : dates.email3On,
    dateManual: Boolean(input.email3On) || flag(thirdExisting?.dateManual),
  });
  return previewSequence(db, input.dealId);
}

export async function rescheduleSlot(db: OutreachDb, input: { dealId: number; step: SequenceStep; scheduledOn?: string | null; paused?: boolean }) {
  if (input.scheduledOn && !isIsoDate(input.scheduledOn)) throw new Error("Date must be YYYY-MM-DD.");
  const deal = await loadDeal(db, input.dealId);
  if (!deal) return null;
  const [row] = await db.select().from(outreachSequenceSlots)
    .where(and(eq(outreachSequenceSlots.dealId, input.dealId), eq(outreachSequenceSlots.stepIndex, input.step))).limit(1);
  if (row?.status === "sent") throw new Error("That email was already sent.");
  if (row?.status === "stopped_reply") throw new Error("A reply stopped this sequence.");
  if (input.paused === true) {
    if (!row) await db.insert(outreachSequenceSlots).values({ dealId: input.dealId, stepIndex: input.step, status: "paused", scheduledOn: input.scheduledOn ?? null, sortOn: input.scheduledOn ?? null });
    else await db.update(outreachSequenceSlots).set({ status: "paused", ...(input.scheduledOn ? { scheduledOn: input.scheduledOn, sortOn: input.scheduledOn, dateManual: input.step !== 1 } : {}) }).where(eq(outreachSequenceSlots.id, row.id));
    return previewSequence(db, input.dealId);
  }
  if (input.step === 1 && input.scheduledOn) {
    return scheduleSequence(db, { dealId: input.dealId, email1On: input.scheduledOn });
  }
  const status = input.paused === false || input.scheduledOn ? "queued" : (row?.status ?? "unscheduled");
  const scheduledOn = input.scheduledOn === undefined ? row?.scheduledOn ?? null : input.scheduledOn;
  if (!row) {
    await db.insert(outreachSequenceSlots).values({
      dealId: input.dealId,
      stepIndex: input.step,
      status: scheduledOn ? "queued" : "unscheduled",
      scheduledOn,
      sortOn: scheduledOn,
      dateManual: input.step !== 1 && Boolean(scheduledOn),
    });
  } else {
    await db.update(outreachSequenceSlots).set({
      status: scheduledOn ? status === "paused" ? "queued" : status : "unscheduled",
      scheduledOn,
      ...(input.scheduledOn ? { sortOn: input.scheduledOn, dateManual: input.step !== 1 } : {}),
    }).where(eq(outreachSequenceSlots.id, row.id));
  }
  if (input.step === 2 && scheduledOn) {
    const [contact] = await db.select().from(outreachSequenceContacts).where(eq(outreachSequenceContacts.dealId, input.dealId)).limit(1);
    const [third] = await db.select().from(outreachSequenceSlots)
      .where(and(eq(outreachSequenceSlots.dealId, input.dealId), eq(outreachSequenceSlots.stepIndex, 3))).limit(1);
    if (!third?.dateManual && third?.status !== "sent" && third?.status !== "stopped_reply") {
      const email3On = addBusinessDays(scheduledOn, normalizeSpacing(contact?.spacingBusinessDays));
      await writeSlot(db, input.dealId, 3, { status: "queued", scheduledOn: email3On, sortOn: email3On, dateManual: false });
    }
  }
  return previewSequence(db, input.dealId);
}

async function loadPopulation(db: OutreachDb): Promise<DealRow[]> {
  return db.select({
    id: crmDeals.id,
    contactName: crmDeals.contactName,
    contactEmail: crmDeals.contactEmail,
    company: crmDeals.company,
    title: crmDeals.title,
    location: crmDeals.location,
    notes: crmDeals.notes,
    affiliateId: crmDeals.affiliateId,
  }).from(crmDeals).where(populationWhere);
}

function toPlanSlots(
  deals: DealRow[],
  contacts: Map<number, typeof outreachSequenceContacts.$inferSelect>,
  slotRows: Array<typeof outreachSequenceSlots.$inferSelect>,
  today: string,
): { slots: PlanSlot[]; sentToday: Record<SequenceSegment, number> } {
  const byDeal = new Map<number, Array<typeof outreachSequenceSlots.$inferSelect>>();
  for (const row of slotRows) {
    const list = byDeal.get(row.dealId) ?? [];
    list.push(row);
    byDeal.set(row.dealId, list);
  }
  const sentToday: Record<SequenceSegment, number> = { A: 0, B: 0, C: 0 };
  const slots: PlanSlot[] = [];
  for (const deal of deals) {
    const contact = contacts.get(deal.id) ?? null;
    const segment = selectSequenceSegment(dealSource(deal, contact));
    const email = normalizeContactEmail(deal.contactEmail);
    const rows = byDeal.get(deal.id) ?? [];
    const first = rows.find((row) => row.stepIndex === 1);
    const stopped = first?.status === "stopped_reply";
    const eligible = deal.affiliateId == null && isValidContactEmail(email) && !stopped;
    const contactPaused = flag(contact?.contactPaused);
    for (const step of SEQUENCE_SLOTS) {
      const row = rows.find((item) => item.stepIndex === step);
      const status = (row?.status ?? "unscheduled") as PlanSlot["status"];
      if (row?.status === "sent" && row.sentAt && calendarDay(new Date(row.sentAt)) === today) sentToday[segment] += 1;
      slots.push({
        key: slotKey(deal.id, step),
        dealId: deal.id,
        segment,
        step,
        status,
        scheduledOn: row?.scheduledOn ?? null,
        sortOn: row?.sortOn ?? row?.scheduledOn ?? null,
        contactPaused,
        eligible,
      });
    }
  }
  return { slots, sentToday };
}

export async function cadenceStatus(db: OutreachDb, now = new Date()) {
  const settings = await loadSettings(db);
  const today = calendarDay(now);
  const deals = await loadPopulation(db);
  const contacts = new Map((await db.select().from(outreachSequenceContacts)).map((row) => [row.dealId, row]));
  const slotRows = await db.select().from(outreachSequenceSlots);
  const { slots, sentToday } = toPlanSlots(deals, contacts, slotRows, today);
  const progress = sequenceProgress(slots);
  const log = await db.select().from(outreachCadenceLog).orderBy(sql`${outreachCadenceLog.day} DESC`).limit(30);
  const held = settings.lock?.day === today && settings.lock.segment !== progress.activeSegment;
  return {
    experimentEnabled: settings.cadenceEnabled,
    dailyCap: settings.cadenceEnabled ? settings.cadenceDailyCap : null,
    capBounds: CADENCE_CAP,
    today,
    weekday: isWeekday(today),
    sendsOnWeekends: !settings.cadenceEnabled,
    activeSegment: progress.activeSegment,
    activeSegmentRemaining: progress.activeSegment ? progress.segments[progress.activeSegment].remaining : 0,
    email1sHeldUntil: held ? (settings.cadenceEnabled && today ? nextSendDay(today) : null) : null,
    overallRemaining: progress.overall.remaining,
    overall: progress.overall,
    fromDisplayName: CABINETDEALZ_FROM_NAME,
    segments: (["A", "B", "C"] as const).map((segment) => ({
      segment,
      label: segment === "A" ? "Shops with no website" : segment === "B" ? "Shops with a website" : "Fabricators",
      ...progress.segments[segment],
      sentToday: sentToday[segment],
    })),
    log,
  };
}

export async function hasActiveSequence(db: OutreachDb, dealId: number): Promise<boolean> {
  try {
    const [row] = await db.select({ id: outreachSequenceSlots.id }).from(outreachSequenceSlots)
      .where(and(eq(outreachSequenceSlots.dealId, dealId), inArray(outreachSequenceSlots.status, ["unscheduled", "queued", "sending", "paused", "sent"])))
      .limit(1);
    return Boolean(row);
  } catch (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
}

export async function stopSequenceForEmail(db: OutreachDb, email: string, reason: string): Promise<void> {
  try {
    const normalized = normalizeContactEmail(email);
    if (!normalized) return;
    const deals = await db.select({ id: crmDeals.id }).from(crmDeals)
      .where(sql`LOWER(TRIM(${crmDeals.contactEmail})) = ${normalized}`);
    if (!deals.length) return;
    await db.update(outreachSequenceSlots).set({ status: "stopped_reply", stopReason: reason.slice(0, 32) })
      .where(and(
        inArray(outreachSequenceSlots.dealId, deals.map((deal) => deal.id)),
        inArray(outreachSequenceSlots.status, ["unscheduled", "queued", "paused", "sending"]),
      ));
  } catch (error) {
    if (isMissingSchemaError(error)) return;
    throw error;
  }
}

async function claimSlot(db: OutreachDb, dealId: number, step: SequenceStep, today: string, unscheduled: boolean): Promise<boolean> {
  if (unscheduled) {
    await db.insert(outreachSequenceSlots).values({ dealId, stepIndex: step, status: "unscheduled" })
      .onDuplicateKeyUpdate({ set: { dealId: sql`${outreachSequenceSlots.dealId}` } });
    await db.update(outreachSequenceSlots).set({ status: "queued", scheduledOn: today, sortOn: today })
      .where(and(eq(outreachSequenceSlots.dealId, dealId), eq(outreachSequenceSlots.stepIndex, step), eq(outreachSequenceSlots.status, "unscheduled")));
  }
  const result = await db.update(outreachSequenceSlots).set({ status: "sending" })
    .where(and(eq(outreachSequenceSlots.dealId, dealId), eq(outreachSequenceSlots.stepIndex, step), eq(outreachSequenceSlots.status, "queued")));
  return affected(result) === 1;
}

async function ensureEnrollment(db: OutreachDb, deal: DealRow): Promise<{ id: number; token: string; status: string } | null> {
  const email = normalizeContactEmail(deal.contactEmail);
  if (!isValidContactEmail(email)) return null;
  const [existing] = await db.select().from(outreachEnrollments).where(eq(outreachEnrollments.dealId, deal.id)).limit(1);
  if (existing) return { id: existing.id, token: existing.unsubscribeToken, status: existing.status };
  const token = newUnsubscribeToken();
  const result = await db.insert(outreachEnrollments).values({
    dealId: deal.id,
    email,
    status: "paused",
    currentStep: 0,
    nextSendAt: null,
    sentCount: 0,
    unsubscribeToken: token,
    stopReason: "sequence slots send on their own dates",
  });
  const header = Array.isArray(result) ? result[0] : result;
  return { id: Number((header as { insertId?: number }).insertId), token, status: "paused" };
}

function compliance(env: OutreachDeps["env"], token: string) {
  const unsub = unsubscribeUrl(env, token);
  const why = "You're receiving this because Old Guys Cabinetry is writing to shops and fabricators about its online kitchen designer.";
  const text = ["—", why, `${CABINETDEALZ_FROM_NAME} · ${env.mailingAddress}`, `Unsubscribe: ${unsub}`].join("\n\n");
  const html = [
    `<hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0 12px">`,
    `<p style="margin:0 0 6px;font-size:12px;color:#6b7280">${why}</p>`,
    `<p style="margin:0 0 6px;font-size:12px;color:#6b7280">${CABINETDEALZ_FROM_NAME} · ${env.mailingAddress}</p>`,
    `<p style="margin:0;font-size:12px;color:#6b7280"><a href="${unsub}" style="color:#6b7280">Unsubscribe</a></p>`,
  ].join("");
  return {
    text,
    html,
    headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

async function queueFollowUps(db: OutreachDb, dealId: number, email1On: string) {
  const [contact] = await db.select().from(outreachSequenceContacts).where(eq(outreachSequenceContacts.dealId, dealId)).limit(1);
  const dates = followUpDates(email1On, normalizeSpacing(contact?.spacingBusinessDays));
  for (const [step, scheduledOn] of [[2, dates.email2On], [3, dates.email3On]] as const) {
    const [row] = await db.select().from(outreachSequenceSlots)
      .where(and(eq(outreachSequenceSlots.dealId, dealId), eq(outreachSequenceSlots.stepIndex, step))).limit(1);
    if (row && (row.status === "sent" || row.status === "stopped_reply" || row.dateManual || (row.status === "queued" && row.scheduledOn))) continue;
    await writeSlot(db, dealId, step, { status: "queued", scheduledOn, sortOn: scheduledOn, dateManual: false });
  }
}

export async function runSequenceTick(db: OutreachDb, deps: OutreachDeps, now = new Date()): Promise<{ ran: boolean; reason?: string; sent: number; failed: number }> {
  const settings = await deps.store.getSettings();
  const mode = effectiveMode(deps.env, settings.mode);
  const gate = automatedSequenceMaySend({ envEnabled: deps.env.envEnabled, adminEnabled: settings.enabled, mode });
  if (!gate.ok) return { ran: false, reason: gate.reason, sent: 0, failed: 0 };
  if (!deps.env.mailingAddress) return { ran: false, reason: "no mailing address", sent: 0, failed: 0 };
  const sequence = await loadSettings(db);
  const today = calendarDay(now);
  const deals = await loadPopulation(db);
  const contacts = new Map((await db.select().from(outreachSequenceContacts)).map((row) => [row.dealId, row]));
  const slotRows = await db.select().from(outreachSequenceSlots);
  const { slots, sentToday } = toPlanSlots(deals, contacts, slotRows, today);
  const alreadySentToday = sentToday.A + sentToday.B + sentToday.C;
  const cap = sequence.cadenceEnabled ? sequence.cadenceDailyCap : settings.dailyCap;
  const plan = planSequenceDay({
    today,
    cap,
    alreadySentToday,
    experiment: sequence.cadenceEnabled,
    slots,
    lock: sequence.lock,
  });
  if (sequence.cadenceEnabled) {
    await db.insert(outreachSequenceSettings).values({
      id: SETTINGS_ID,
      cadenceEnabled: true,
      cadenceDailyCap: sequence.cadenceDailyCap,
      lockDay: plan.lock?.day ?? null,
      lockSegment: plan.lock?.segment ?? null,
    }).onDuplicateKeyUpdate({ set: { lockDay: plan.lock?.day ?? null, lockSegment: plan.lock?.segment ?? null } });
  }
  for (const item of plan.defer) {
    const [dealId, step] = item.key.split(":").map(Number);
    await db.update(outreachSequenceSlots).set({ scheduledOn: item.scheduledOn })
      .where(and(eq(outreachSequenceSlots.dealId, dealId), eq(outreachSequenceSlots.stepIndex, step), eq(outreachSequenceSlots.status, "queued")));
  }
  const dealById = new Map(deals.map((deal) => [deal.id, deal]));
  let sent = 0;
  let failed = 0;
  for (const slot of plan.send) {
    const deal = dealById.get(slot.dealId);
    if (!deal) continue;
    const claimed = await claimSlot(db, slot.dealId, slot.step, today, slot.status === "unscheduled");
    if (!claimed) continue;
    const release = async (status: "queued" | "stopped_reply", stopReason?: string) => {
      await db.update(outreachSequenceSlots).set({ status, ...(stopReason ? { stopReason } : {}) })
        .where(and(eq(outreachSequenceSlots.dealId, slot.dealId), eq(outreachSequenceSlots.stepIndex, slot.step), eq(outreachSequenceSlots.status, "sending")));
    };
    const email = normalizeContactEmail(deal.contactEmail);
    const [suppressed] = await db.select({ id: outreachSuppressions.id }).from(outreachSuppressions).where(eq(outreachSuppressions.email, email)).limit(1);
    if (suppressed) {
      await release("stopped_reply", "suppressed");
      continue;
    }
    const enrollment = await ensureEnrollment(db, deal);
    if (!enrollment || ["replied", "unsubscribed", "bounced", "stopped"].includes(enrollment.status)) {
      await release("stopped_reply", enrollment?.status ?? "no-email");
      continue;
    }
    const contact = contacts.get(deal.id) ?? null;
    const segment = selectSequenceSegment(dealSource(deal, contact));
    const rendered = renderSequenceSlots(segment, sequenceMergeValues(dealSource(deal, contact), sequence.config))[slot.step - 1];
    const foot = compliance(deps.env, enrollment.token);
    const from = cabinetdealzFromHeader(process.env.ORDER_EMAIL_FROM);
    let result: { success: boolean; error?: string; messageId?: string; transport?: string; from?: string };
    try {
      result = await deps.sendEmail({
        to: email,
        subject: rendered.subject,
        text: `${rendered.text}\n\n${foot.text}`,
        html: `${rendered.html}${foot.html}`,
        replyTo: deps.env.replyTo || deps.env.ownerEmail || undefined,
        headers: foot.headers,
        ...(from ? { from } : {}),
      });
    } catch (error) {
      result = { success: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (!result.success) {
      await release("queued");
      failed += 1;
      await db.insert(outreachEvents).values({ eventType: "sequence_send_failed", dealId: deal.id, email, detail: { step: slot.step, error: (result.error ?? "send failed").slice(0, 300) } });
      continue;
    }
    const marked = await db.update(outreachSequenceSlots).set({ status: "sent", sentAt: now, stopReason: null })
      .where(and(eq(outreachSequenceSlots.dealId, slot.dealId), eq(outreachSequenceSlots.stepIndex, slot.step), eq(outreachSequenceSlots.status, "sending")));
    if (affected(marked) !== 1) continue;
    await db.insert(outreachMessages).values({
      enrollmentId: enrollment.id,
      dealId: deal.id,
      stepIndex: slot.step - 1,
      toEmail: email,
      subject: rendered.subject.slice(0, 256),
      bodyText: rendered.text,
      draftSource: "fallback",
      status: "sent",
      providerMessageId: result.messageId ?? null,
      transport: result.transport ?? null,
      fromAddress: result.from ?? from ?? null,
      sentAt: now,
    });
    await db.insert(outreachCadenceLog).values({ day: today, segment, sentCount: 1 })
      .onDuplicateKeyUpdate({ set: { sentCount: sql`${outreachCadenceLog.sentCount} + 1` } });
    await db.insert(outreachEvents).values({
      eventType: "sequence_sent",
      enrollmentId: enrollment.id,
      dealId: deal.id,
      email,
      detail: { step: slot.step, segment, missing: rendered.missingTokens, from: CABINETDEALZ_FROM_NAME },
    });
    if (slot.step === 1) await queueFollowUps(db, deal.id, today);
    sent += 1;
  }
  return { ran: true, sent, failed };
}
