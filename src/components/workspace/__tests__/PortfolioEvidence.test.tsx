import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import { PortfolioEvidence } from "../PortfolioEvidence";
import type { WorkspaceEntry } from "@/lib/project-workspace";
import type { ImpactUnit } from "@/lib/supabase/types";

it("keeps latest scoped funding, partner roles, and uncertain units separate from issued units", () => {
  vi.stubGlobal("React", React);
  try {
    const row: WorkspaceEntry = {
      id: "fund2",
      entry_id: "grant",
      project_id: "a",
      organization_id: "org",
      created_at: "2026-10-12",
      created_by: "lead",
      version: 2,
      kind: "funding",
      title: "Tilskud",
      payload: { organization: "Nordfond", status: "Ansøgt", amount: "0", notes: "Internt vilkår" },
    };
    const unit: ImpactUnit = {
      id: "u",
      project_id: "a",
      unit_type: "CO2",
      quantity: 25,
      status: "issued",
      verification_status: "verified",
      issued_at: null,
      metadata: null,
      created_at: "2026-10-12",
    };
    const render = (entries: WorkspaceEntry[], units: ImpactUnit[]) =>
      renderToStaticMarkup(
        <PortfolioEvidence
          scope={{ projectId: "a", organizationId: "org" }}
          entries={entries}
          units={units}
        />,
      );
    const html = render(
      [
        row,
        { ...row, version: 1, id: "old", payload: { organization: "Gammel" } },
        { ...row, id: "B", version: 4, project_id: "b", payload: { organization: "Anden sag" } },
        {
          ...row,
          id: "C",
          version: 5,
          organization_id: "other",
          payload: { organization: "Anden kunde" },
        },
        {
          ...row,
          id: "partner",
          entry_id: "partner",
          title: "Vest",
          kind: "partner",
          payload: { role: "Rådgiver", contact: "Privat kontakt" },
        },
        {
          ...row,
          id: "public",
          entry_id: "public",
          kind: "public_page",
          title: "Udkast",
          payload: { results: "Frit resultat" },
        },
      ],
      [
        unit,
        { ...unit, id: "v", unit_type: "areal", issued_at: "2026-10-31" },
        { ...unit, id: "w", project_id: "b", unit_type: "Fremmed" },
      ],
    );
    for (const s of [
      "Nordfond",
      "0 DKK",
      "Ansøgt",
      "Dokumentation mangler",
      "Rådgiver",
      "Uafklaret",
      "CO2",
      "areal",
    ])
      expect(html).toContain(s);
    expect(html).not.toMatch(
      /Gammel|Anden sag|Anden kunde|Privat kontakt|Internt vilkår|Fremmed|Frit resultat/,
    );
    expect(html.match(/Registreret som udstedt/g)).toHaveLength(1);
    expect(render([], [])).toContain("Ingen effektenheder");
  } finally {
    vi.unstubAllGlobals();
  }
});
