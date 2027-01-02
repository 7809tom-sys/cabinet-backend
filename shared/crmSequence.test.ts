import { describe, expect, it } from "vitest";
import {
  CABINETDEALZ_FROM_NAME,
  CADENCE_CAP,
  SEQUENCE_TEMPLATES,
  addBusinessDays,
  automatedSequenceMaySend,
  cabinetdealzFromHeader,
  calendarDay,
  claimSlot,
  finishSlot,
  followUpDates,
  mergeSequenceText,
  normalizeCadenceCap,
  planSequenceDay,
  renderSequenceSlots,
  selectSequenceSegment,
  sequenceMergeValues,
  sequenceProgress,
  type PlanSlot,
  type SequenceSegment,
  type SequenceStep,
} from "./crmSequence";

const PHONE = "phone";
const DEMO = "demo link";

function shop(notes: string, extra: Record<string, string | null> = {}) {
  return { company: "Cabinet shop prospect", contactName: "Rivera Cabinets", title: "Cabinet shop prospect — Rivera Cabinets (Tampa, FL)", location: "Tampa, FL", notes, ...extra };
}

function slotsFor(segment: SequenceSegment, dealId: number, email1: PlanSlot["status"] = "unscheduled", scheduledOn: string | null = null): PlanSlot[] {
  return ([1, 2, 3] as SequenceStep[]).map((step) => ({
    key: `${dealId}:${step}`,
    dealId,
    segment,
    step,
    status: step === 1 ? email1 : "unscheduled",
    scheduledOn: step === 1 ? scheduledOn : null,
    sortOn: step === 1 ? scheduledOn : null,
    contactPaused: false,
    eligible: true,
  }));
}

function queuedFollowUp(segment: SequenceSegment, dealId: number, step: 2 | 3, scheduledOn: string): PlanSlot {
  return {
    key: `${dealId}:${step}`,
    dealId,
    segment,
    step,
    status: "queued",
    scheduledOn,
    sortOn: scheduledOn,
    contactPaused: false,
    eligible: true,
  };
}

describe("segment selection", () => {
  it("puts a shop with no website in A, a shop with a website in B, and a fabricator in C", () => {
    expect(selectSequenceSegment(shop("cabinet_shop_list_2026-11-25\nLocation: Tampa, FL | State: FL"))).toBe("A");
    expect(selectSequenceSegment(shop("cabinet_shop_list_2026-11-25\nWebsite: https://www.riveracabinets.com/"))).toBe("B");
    expect(selectSequenceSegment({
      company: "Fabricator prospect - Coastal Stone",
      notes: "fabricator_list_2026-11-26 | State: FL | https://coastal.example",
      contactName: "Coastal Stone",
    })).toBe("C");
    expect(selectSequenceSegment({
      company: "Fabricator prospect - Coastal Stone",
      contactWebsite: "https://coastal.example",
      notes: "",
    })).toBe("C");
  });

  it("treats a blank or n/a website as no website", () => {
    expect(selectSequenceSegment(shop("Website: n/a"))).toBe("A");
    expect(selectSequenceSegment({ ...shop("cabinet_shop_list_2026-11-25"), contactWebsite: "  " })).toBe("A");
  });
});

describe("token merge", () => {
  const values = sequenceMergeValues({
    ...shop("cabinet_shop_list_2026-11-25\nGoogle rating: 4.8 (120 reviews)\nBrands carried: Fabuwood"),
    contactFirstName: "Maria",
    contactWebsite: "https://www.riveracabinets.com/kitchens",
  }, { cabinetdealzLine: null, demoLink: null });

  it("fills CRM fields and leaves a visible marker when a token has no value", () => {
    const merged = mergeSequenceText("Hi [First name] at [Shop Name] in [City] ([shopdomain], [Brand], [rating]). Call [phone]. See [demo link].", values);
    expect(merged.text).toBe("Hi Maria at Rivera Cabinets in Tampa (riveracabinets.com, Fabuwood, 4.8). Call ⚠ [phone]. See ⚠ [demo link].");
    expect(merged.text).not.toContain("[]");
    expect(merged.html).toContain("<mark");
    expect(merged.html).toContain(">[phone]</mark>");
    expect(merged.missingTokens).toEqual([PHONE, DEMO]);
    expect(merged.text).not.toMatch(/\bTom\b/);
  });

  it("reads city, brand and rating out of notes when the columns are empty", () => {
    const fromNotes = sequenceMergeValues(shop("Location: Orlando, FL | State: FL\nGoogle rating: 4.9 (49 reviews)\nBrands carried: Fabuwood; KraftMaid"));
    expect(fromNotes.City).toBe("Orlando");
    expect(fromNotes.Brand).toBe("Fabuwood; KraftMaid");
    expect(fromNotes.rating).toBe("4.9");
    expect(fromNotes["Shop Name"]).toBe("Rivera Cabinets");
    expect(fromNotes["First name"]).toBeNull();
  });

  it("uses a real first name when the contact name is not the shop", () => {
    const named = sequenceMergeValues({ ...shop("cabinet_shop_list_2026-11-25"), contactName: "Maria Rivera" });
    expect(named["First name"]).toBe("Maria");
    expect(named["Shop Name"]).toBe("Rivera Cabinets");
  });

  it("does not invent a phone number or a demo link", () => {
    const merged = mergeSequenceText("[phone] [demo link]", sequenceMergeValues(shop("cabinet_shop_list_2026-11-25")));
    expect(merged.text).toBe("⚠ [phone] ⚠ [demo link]");
    expect(merged.text).not.toMatch(/\d{3}/);
    expect(merged.text).not.toMatch(/https?:/);
  });
});

describe("approved templates", () => {
  it("keeps the nine subjects and has no personal name in the from block or body", () => {
    expect(SEQUENCE_TEMPLATES.A[1].subject).toBe("[Shop Name], priced online under your name");
    expect(SEQUENCE_TEMPLATES.A[2].subject).toBe("Re: [Shop Name], priced online under your name");
    expect(SEQUENCE_TEMPLATES.A[3].subject).toBe("Close the loop, [Shop Name]?");
    expect(SEQUENCE_TEMPLATES.B[1].subject).toBe("A price at the end of [shopdomain]");
    expect(SEQUENCE_TEMPLATES.B[2].subject).toBe("Re: A price at the end of [shopdomain]");
    expect(SEQUENCE_TEMPLATES.B[3].subject).toBe("Last note on [shopdomain]");
    expect(SEQUENCE_TEMPLATES.C[1].subject).toBe("Countertop jobs around [City]. What's your radius?");
    expect(SEQUENCE_TEMPLATES.C[2].subject).toBe("Re: Countertop jobs around [City]");
    expect(SEQUENCE_TEMPLATES.C[3].subject).toBe("[City] countertops, last note");
    for (const segment of ["A", "B", "C"] as const) {
      for (const step of [1, 2, 3] as const) {
        const body = SEQUENCE_TEMPLATES[segment][step].body;
        expect(body).not.toMatch(/\bTom\b/);
        expect(body.endsWith("Old Guys Cabinetry\nOld Guys Cabinetry line: [phone]\noldguyscabinetry.com")).toBe(true);
        if (step === 1) {
          expect(body).not.toContain("[demo link]");
          expect(body).not.toMatch(/https?:/);
        }
      }
    }
    expect(SEQUENCE_TEMPLATES.A[1].body).toContain("couldn't find a website for [Shop Name]");
    expect(SEQUENCE_TEMPLATES.B[1].body).toContain("I looked at [shopdomain]");
    expect(SEQUENCE_TEMPLATES.C[1].body).toContain("how far around [City] do you go");
  });

  it("renders one sample contact of each segment", () => {
    const config = { cabinetdealzLine: null, demoLink: "https://cabinetdealz.com/sample" };
    const a = renderSequenceSlots("A", sequenceMergeValues({
      ...shop("cabinet_shop_list_2026-11-25\nGoogle rating: 4.8 (120 reviews)"),
      contactFirstName: "Maria",
    }, config));
    expect(a[0].subject).toBe("Rivera Cabinets, priced online under your name");
    expect(a[0].text.startsWith("Hi Maria,\n\nI was going through Tampa cabinet shops")).toBe(true);
    expect(a[1].subject).toBe("Re: Rivera Cabinets, priced online under your name");
    expect(a[1].text).toContain("https://cabinetdealz.com/sample");
    expect(a[2].subject).toBe("Close the loop, Rivera Cabinets?");
    expect(a.map((slot) => slot.text).join("\n")).not.toMatch(/\bTom\b/);

    const b = renderSequenceSlots("B", sequenceMergeValues({
      ...shop("Website: https://www.riveracabinets.com/\nBrands carried: Fabuwood\nGoogle rating: 4.8"),
      contactFirstName: "Maria",
    }, config));
    expect(b[0].subject).toBe("A price at the end of riveracabinets.com");
    expect(b[0].text.startsWith("Hi Maria,\n\nI looked at riveracabinets.com. You carry Fabuwood")).toBe(true);
    expect(b[2].subject).toBe("Last note on riveracabinets.com");

    const c = renderSequenceSlots("C", sequenceMergeValues({
      company: "Fabricator prospect - Coastal Stone",
      contactName: "Coastal Stone",
      contactFirstName: "Luis",
      location: "Orlando, FL 32801",
      notes: "fabricator_list_2026-11-26 | State: FL",
    }, config));
    expect(c[0].subject).toBe("Countertop jobs around Orlando. What's your radius?");
    expect(c[0].text.startsWith("Hi Luis,\n\nOld Guys Cabinetry homeowners design kitchens in 3D and get a countertop estimate in Orlando.")).toBe(true);
    expect(c[2].subject).toBe("Orlando countertops, last note");
    expect(c[0].text).toContain("Old Guys Cabinetry line: ⚠ [phone]");
  });
});

describe("business-day spacing", () => {
  it("counts Monday through Friday and skips the weekend", () => {
    expect(addBusinessDays("2026-12-04", 1)).toBe("2026-12-07");
    expect(addBusinessDays("2026-12-03", 1)).toBe("2026-12-04");
    expect(addBusinessDays("2026-12-04", 5)).toBe("2026-12-11");
    expect(addBusinessDays("2026-12-05", 1)).toBe("2026-12-07");
    expect(addBusinessDays("2026-12-05", 5)).toBe("2026-12-11");
    expect(addBusinessDays("2026-12-06", 5)).toBe("2026-12-11");
  });

  it("schedules Email 2 five business days after Email 1 and Email 3 five after Email 2", () => {
    expect(followUpDates("2026-12-04", 5)).toEqual({ email2On: "2026-12-11", email3On: "2026-12-18" });
    expect(followUpDates("2026-12-02", 3)).toEqual({ email2On: "2026-12-07", email3On: "2026-12-10" });
  });

  it("labels the New York calendar day", () => {
    expect(calendarDay(new Date("2026-12-03T03:30:00Z"))).toBe("2026-12-02");
    expect(calendarDay(new Date("2026-12-02T15:00:00Z"))).toBe("2026-12-02");
  });
});

describe("from display name", () => {
  it("uses Old Guys Cabinetry and drops a personal name from the configured From header", () => {
    expect(cabinetdealzFromHeader("Tom at CabinetDealz <orders@cabinetdealz.com>")).toBe("Old Guys Cabinetry <orders@cabinetdealz.com>");
    expect(cabinetdealzFromHeader("orders@cabinetdealz.com")).toBe("Old Guys Cabinetry <orders@cabinetdealz.com>");
    expect(cabinetdealzFromHeader("")).toBeUndefined();
    expect(CABINETDEALZ_FROM_NAME).toBe("Old Guys Cabinetry");
  });
});

describe("send cadence experiment", () => {
  const friday = "2026-12-04";
  const saturday = "2026-12-05";
  const monday = "2026-12-07";

  it("clamps the daily cap to 20–50 and defaults to 30", () => {
    expect(CADENCE_CAP).toEqual({ min: 20, max: 50, default: 30 });
    expect(normalizeCadenceCap(undefined)).toBe(30);
    expect(normalizeCadenceCap(5)).toBe(20);
    expect(normalizeCadenceCap(80)).toBe(50);
    expect(normalizeCadenceCap(30)).toBe(30);
  });

  it("sends nothing on the weekend and rolls due mail to Monday in order", () => {
    const slots = [
      queuedFollowUp("A", 1, 2, saturday),
      queuedFollowUp("A", 2, 2, "2026-12-06"),
      ...slotsFor("A", 1, "sent"),
      ...slotsFor("A", 2, "sent"),
    ];
    const weekend = planSequenceDay({ today: saturday, cap: 30, alreadySentToday: 0, experiment: true, slots });
    expect(weekend.send).toEqual([]);
    expect(weekend.defer.map((row) => row.key)).toEqual(["1:2", "2:2"]);
    expect(weekend.defer.every((row) => row.scheduledOn === monday)).toBe(true);
    const rolled = slots.map((slot) => {
      const next = weekend.defer.find((row) => row.key === slot.key);
      return next ? { ...slot, scheduledOn: next.scheduledOn } : slot;
    });
    const mondayPlan = planSequenceDay({ today: monday, cap: 30, alreadySentToday: 0, experiment: true, slots: rolled });
    expect(mondayPlan.send.map((slot) => slot.key)).toEqual(["1:2", "2:2"]);
  });

  it("keeps follow-ups ahead of new Email 1s and rolls the overflow to the next weekday", () => {
    const slots = [
      ...slotsFor("A", 11, "sent"),
      ...slotsFor("B", 12, "sent"),
      ...slotsFor("C", 13, "sent"),
      queuedFollowUp("A", 11, 2, friday),
      queuedFollowUp("B", 12, 3, friday),
      queuedFollowUp("C", 13, 2, friday),
      ...slotsFor("A", 4),
      ...slotsFor("A", 5),
      ...slotsFor("B", 9),
    ];
    const plan = planSequenceDay({ today: friday, cap: 20, alreadySentToday: 16, experiment: true, slots });
    expect(plan.send.map((slot) => slot.key)).toEqual(["11:2", "12:3", "13:2", "4:1"]);
    expect(plan.send.some((slot) => slot.segment === "B" && slot.step === 1)).toBe(false);
    const overflow = planSequenceDay({
      today: friday,
      cap: 20,
      alreadySentToday: 18,
      experiment: true,
      slots: [
        queuedFollowUp("A", 1, 2, friday),
        queuedFollowUp("A", 2, 2, friday),
        queuedFollowUp("A", 3, 2, friday),
        ...slotsFor("A", 1, "sent"),
        ...slotsFor("A", 2, "sent"),
        ...slotsFor("A", 3, "sent"),
      ],
    });
    expect(overflow.send.map((slot) => slot.key)).toEqual(["1:2", "2:2"]);
    expect(overflow.defer).toEqual([{ key: "3:2", scheduledOn: monday }]);
  });

  it("does not pull a follow-up that is already scheduled for a later day", () => {
    const slots = [
      ...slotsFor("A", 1, "sent"),
      queuedFollowUp("A", 1, 2, monday),
      ...slotsFor("A", 2),
    ];
    const plan = planSequenceDay({ today: friday, cap: 30, alreadySentToday: 0, experiment: true, slots });
    expect(plan.send.map((slot) => slot.key)).toEqual(["2:1"]);
  });

  it("finishes segment A before any segment B Email 1, then C, and does not start the next segment the same day", () => {
    let slots = [
      ...slotsFor("A", 1),
      ...slotsFor("A", 2),
      ...slotsFor("A", 3),
      ...slotsFor("B", 10),
      ...slotsFor("B", 11),
      ...slotsFor("C", 20),
    ];
    const day1 = planSequenceDay({ today: "2026-12-02", cap: 2, alreadySentToday: 0, experiment: true, slots });
    expect(day1.activeSegment).toBe("A");
    expect(day1.send.map((slot) => slot.key)).toEqual(["1:1", "2:1"]);
    slots = applyPlan(slots, day1);
    const sameDay = planSequenceDay({ today: "2026-12-02", cap: 2, alreadySentToday: 0, experiment: true, slots, lock: day1.lock });
    expect(sameDay.send.map((slot) => slot.key)).toEqual(["3:1"]);
    expect(sameDay.send.some((slot) => slot.segment === "B")).toBe(false);
    slots = applyPlan(slots, sameDay);
    const day2 = planSequenceDay({ today: "2026-12-03", cap: 2, alreadySentToday: 0, experiment: true, slots });
    expect(day2.activeSegment).toBe("B");
    expect(day2.send.map((slot) => slot.key)).toEqual(["10:1", "11:1"]);
    slots = applyPlan(slots, day2);
    const day3 = planSequenceDay({ today: "2026-12-04", cap: 2, alreadySentToday: 0, experiment: true, slots });
    expect(day3.activeSegment).toBe("C");
    expect(day3.send.map((slot) => slot.key)).toEqual(["20:1"]);
    expect(sequenceProgress(slots).overall.remaining).toBe(1);
    expect(sequenceProgress(applyPlan(slots, day3)).overall.remaining).toBe(0);
  });

  it("counts remaining contacts from the live list, including a paused contact that still blocks the segment", () => {
    const slots = [
      ...slotsFor("A", 1),
      ...slotsFor("A", 2).map((slot) => ({ ...slot, contactPaused: true, status: slot.step === 1 ? "paused" as const : slot.status })),
      ...slotsFor("B", 3),
    ];
    const progress = sequenceProgress(slots);
    expect(progress.segments.A).toMatchObject({ total: 2, started: 0, remaining: 2, paused: 1 });
    expect(progress.segments.B.remaining).toBe(1);
    expect(progress.activeSegment).toBe("A");
    expect(progress.overall.remaining).toBe(3);
    const plan = planSequenceDay({ today: friday, cap: 30, alreadySentToday: 0, experiment: true, slots });
    expect(plan.send.map((slot) => slot.dealId)).toEqual([1]);
  });

  it("with the experiment off, sends on Saturday and ignores the segment order", () => {
    const slots = [
      ...slotsFor("C", 5, "queued", saturday),
      ...slotsFor("A", 1, "queued", saturday),
      ...slotsFor("B", 3),
    ];
    const plan = planSequenceDay({ today: saturday, cap: 25, alreadySentToday: 0, experiment: false, slots });
    expect(plan.send.map((slot) => slot.key)).toEqual(["1:1", "5:1"]);
    expect(plan.defer).toEqual([]);
  });

  it("never claims a slot twice", () => {
    const slot = { status: "queued" as const };
    expect(claimSlot(slot)).toBe(true);
    expect(slot.status).toBe("sending");
    expect(claimSlot(slot)).toBe(false);
    finishSlot(slot, true);
    expect(slot.status).toBe("sent");
    expect(claimSlot(slot)).toBe(false);
    finishSlot(slot, false);
    expect(slot.status).toBe("sent");
  });

  it("puts a failed claim back to queued and does not send while preview or approval is on", () => {
    const slot = { status: "sending" as const };
    finishSlot(slot, false);
    expect(slot.status).toBe("queued");
    expect(automatedSequenceMaySend({ envEnabled: true, adminEnabled: true, mode: "preview" }).ok).toBe(false);
    expect(automatedSequenceMaySend({ envEnabled: true, adminEnabled: true, mode: "approval" }).ok).toBe(false);
    expect(automatedSequenceMaySend({ envEnabled: true, adminEnabled: true, mode: "auto" }).ok).toBe(true);
    expect(automatedSequenceMaySend({ envEnabled: false, adminEnabled: true, mode: "auto" }).ok).toBe(false);
  });

  it("skips a slot stopped by a reply", () => {
    const slots = [
      ...slotsFor("A", 1, "stopped_reply", friday),
      queuedFollowUp("A", 1, 2, friday),
      ...slotsFor("A", 2),
    ];
    const plan = planSequenceDay({ today: friday, cap: 30, alreadySentToday: 0, experiment: true, slots });
    expect(plan.send.map((slot) => slot.key)).toEqual(["2:1"]);
    expect(plan.progress.segments.A.remaining).toBe(1);
  });
});

function applyPlan(slots: PlanSlot[], plan: ReturnType<typeof planSequenceDay>): PlanSlot[] {
  return slots.map((slot) => {
    if (plan.send.some((row) => row.key === slot.key)) return { ...slot, status: "sent", scheduledOn: slot.scheduledOn };
    const deferred = plan.defer.find((row) => row.key === slot.key);
    return deferred ? { ...slot, scheduledOn: deferred.scheduledOn } : slot;
  });
}
