import { describe, expect, it } from "vitest";
import { SubmissionSnapshotSchema } from "../work-order-submission";
import { emptyWorkOrderWatercourse } from "../work-order-plan";
import { id, submission, scope } from "@/services/__tests__/work-order-submission-fixture";
import {
  parseWorkOrderUsage,
  usageRows,
  usageMinutes,
  usageQuantity,
  equipmentStatus,
} from "../work-order-usage";

function packet(second = false) {
  const s = submission().snapshot;
  s.caseCustomer = {
    id: id(701),
    version: 1,
    number: "S-12",
    customerId: id(702),
    customerRevisionId: id(703),
    customerNumber: "K-1",
    customerName: "Prøvepark Nord",
    contactId: id(704),
    contactRevisionId: id(705),
    customerReference: "NORD-2026",
    contact: {
      name: "Testkontakt Nord",
      title: "Koordinator",
      phone: "",
      email: "test@example.invalid",
      archived: false,
    },
  };
  s.actionId = second ? id(32) : scope.actionId;
  s.plan.plan.title = second ? "Efterse brodækket" : "Kontrollér udløbet";
  s.plan.plan.profile = second ? "construction" : "watercourse";
  if (!second) s.plan.plan.watercourse = { ...emptyWorkOrderWatercourse(), name: "Prøvebækken" };
  else s.plan.id = s.execution.binding.plan_version_id = id(812);
  s.execution.binding.action_id = s.execution.values.actionId = s.actionId;
  const e = s.evidence[0];
  e.action_id = s.actionId;
  if (second) {
    e.id = id(801);
    e.evidence_id = id(802);
    e.observation_snapshot.id = e.observation_version_id = id(803);
    e.original_snapshot.uploadId = e.upload_id = id(804);
    e.original_snapshot.storagePath = s.projectId + "/field-uploads/" + e.upload_id + "/original";
    e.original_snapshot.objectId = id(805);
    e.original_snapshot.sha256 = "b".repeat(64);
  }
  e.original_snapshot.workOrder = {
    schema: "freyra.field-photo-work-order/v1",
    actionId: s.actionId,
    organizationId: s.organizationId,
    planVersionId: s.plan.id,
  };
  e.observation_snapshot.template.title = second ? "Brodæk" : "Udløb";
  e.observation_snapshot.templateVersionId = second ? id(806) : id(807);
  s.ruleSet = "freyra.submission-requirements/v1";
  s.plan.plan.requiredJobCards = [
    {
      templateId: second ? id(808) : id(809),
      templateVersionId: e.observation_snapshot.templateVersionId,
      version: 1,
      definition: structuredClone(e.observation_snapshot.template),
    },
  ];
  return s;
}
describe("P05 · to job på samme sag", () => {
  it("fastholder kontakt, profil, bilag og tjekliste pr. job", () => {
    const a = SubmissionSnapshotSchema.parse(packet()),
      b = SubmissionSnapshotSchema.parse(packet(true));
    expect(a.caseCustomer).toEqual(b.caseCustomer);
    expect(a.caseCustomer?.contact?.name).toBe("Testkontakt Nord");
    expect(a.plan.plan.profile).toBe("watercourse");
    expect(b.plan.plan.profile).toBe("construction");
    expect(a.evidence[0].upload_id).not.toEqual(b.evidence[0].upload_id);
    expect(a.evidence[0].observation_snapshot.template.title).toBe("Udløb");
    expect(b.evidence[0].observation_snapshot.template.title).toBe("Brodæk");
    expect(SubmissionSnapshotSchema.safeParse({ ...a, evidence: b.evidence }).success).toBe(false);
    expect(SubmissionSnapshotSchema.safeParse({ ...b, plan: a.plan }).success).toBe(false);
  });
  it.each(["instruktion", "ansvarlig", "profil", "tjekliste", "bilag", "status", "svar"] as const)(
    "afviser aflevering uden %s",
    (kind) => {
      const s = packet();
      if (kind === "instruktion") s.plan.plan.instructions = "  ";
      if (kind === "ansvarlig") s.plan.plan.responsibleId = null;
      if (kind === "profil") {
        s.plan.plan.profile = null;
        s.plan.plan.watercourse = null;
      }
      if (kind === "tjekliste") s.evidence[0].observation_snapshot.templateVersionId = id(910);
      if (kind === "bilag") s.evidence = [];
      if (kind === "status") Object.assign(s.lifecycle, { status: "planned" });
      if (kind === "svar") s.evidence[0].observation_snapshot.values = {};
      expect(SubmissionSnapshotSchema.safeParse(s).success).toBe(false);
    },
  );
});
const usage = {
  ...scope,
  title: "Kontrollér udløbet",
  estimatedHours: 1.33,
  time: { approved: 61, pending: 19, rejected: 80, breaks: 20 },
  materials: [
    { material: "Grus", unit: "kg", milli: 1375 },
    { material: "Grus", unit: "l", milli: 10 },
  ],
  equipment: [
    {
      id: id(999),
      name: "Målestok",
      start: "2026-12-11",
      end: "2026-12-12",
      cancelled: false,
      status: "reserved",
      out: null,
      returned: null,
    },
  ],
};
describe("P06 · plan og forbrug", () => {
  it("holder netto, pause og afvisninger adskilt og afrunder først den samlede forskel", () => {
    const checked = parseWorkOrderUsage(usage, scope);
    expect(usageMinutes(checked)).toEqual({ actual: 80, planned: 79.8, difference: 0.2 });
    expect(checked.materials.map(usageQuantity)).toEqual(["1,375 kg", "0,01 l"]);
    const rows = usageRows(checked);
    expect(rows.every((row) => row.Job === scope.actionId && row.Sag === scope.projectId)).toBe(
      true,
    );
    expect(rows[0]).toMatchObject({ Planlagt: "79,8", Faktisk: 80, Afvigelse: "0,2" });
    expect(rows[0]).toMatchObject({
      Status: "Over estimat",
      Godkendt: 61,
      Afventer: 19,
      Afvist: 80,
      Pause: 20,
    });
    expect(rows.filter((row) => row.Enhed === "min")).toHaveLength(1);
    expect(usageRows({ ...checked, estimatedHours: 2 })[0]).toMatchObject({
      Afvigelse: "40",
      Status: "Under estimat",
    });
    expect(rows.at(-1)).toMatchObject({ Status: "Reserveret", Udleveret: null, Afleveret: null });
    expect(JSON.stringify(rows)).not.toMatch(/faktura|beløb|pris|dkk/i);
  });
  it("viser manglende estimat, aflysning og udleveret udstyr korrekt", () => {
    const base = parseWorkOrderUsage({ ...usage, estimatedHours: null }, scope);
    expect(usageMinutes(base)).toMatchObject({ planned: null, difference: null });
    expect(equipmentStatus({ ...base.equipment[0], cancelled: true })).toBe("Aflyst");
    expect(
      equipmentStatus({ ...base.equipment[0], status: "checked_out", out: "2026-12-11T09:00:00Z" }),
    ).toBe("Udleveret");
  });
  it.each(["actionId", "organizationId", "projectId"])("afviser svar med et andet %s", (key) => {
    expect(() => parseWorkOrderUsage({ ...usage, [key]: id(989) }, scope)).toThrow();
  });
  it("afviser ukendt enhed og umulig udlevering", () => {
    expect(() =>
      parseWorkOrderUsage(
        { ...usage, materials: [{ ...usage.materials[0], unit: "pose" }] },
        scope,
      ),
    ).toThrow();
    expect(() =>
      parseWorkOrderUsage(
        { ...usage, equipment: [{ ...usage.equipment[0], status: "returned" }] },
        scope,
      ),
    ).toThrow();
  });
});
