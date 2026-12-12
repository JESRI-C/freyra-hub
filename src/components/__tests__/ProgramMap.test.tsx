// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    search,
    children,
    ...props
  }: {
    to: string;
    search?: Record<string, string>;
    children: React.ReactNode;
  }) => (
    <a
      {...props}
      href={to + (Object.keys(search ?? {}).length ? "?" + new URLSearchParams(search) : "")}
    >
      {children}
    </a>
  ),
}));
import { ProgramMap } from "../ProgramMap";
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
async function render(projectId?: string) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<ProgramMap projectId={projectId} />));
  return host;
}
async function choose(host: HTMLElement, label: string, value: string) {
  const el = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
describe("program overview", () => {
  it("finds the weekly schedule through the default search and keeps administration restricted", async () => {
    const host = await render();
    expect(host.querySelector('a[href="/app/development"]')).toBeNull();
    const input = host.querySelector("input[type=search]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "UGEPLAN",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.querySelector("details[open] article a")?.getAttribute("href")).toBe(
      "/app/work-orders?view=planning",
    );
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "Nulstil søgning og filtre")!
        .click(),
    );
    expect(host.querySelector('article a[href="/app/work-orders?view=customers"]')).not.toBeNull();
    expect(host.querySelector('a[href="/app/development"]')).toBeNull();
    expect(host.textContent).not.toContain("Dronebehandling og afledte produkter");
  });
  it("shows planned work without active action controls and can recover from an empty selection", async () => {
    const host = await render("project-a");
    await choose(host, "Vis funktioner", "planned");
    expect(host.querySelectorAll("article").length).toBeGreaterThan(10);
    expect(host.querySelectorAll("article a").length).toBe(0);
    await choose(host, "Arbejdsområde", "overview");
    expect(host.textContent).toContain("Ingen funktioner matcher");
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "Vis alle funktioner igen")!
        .click(),
    );
    expect(host.querySelectorAll("article").length).toBeGreaterThan(80);
  });
  it("offers a real project selection when no project is chosen", async () => {
    const host = await render();
    await choose(host, "Arbejdsområde", "tasks");
    const link = [...host.querySelectorAll("a")].find(
      (a) => a.textContent === "Vælg projekt til Aflevering",
    )!;
    expect(link.getAttribute("href")).toBe("/app/projects?tool=work%3Asubmission");
  });
  it("explains the watercourse panel and separates the review and geodata links for the current case", async () => {
    const host = await render("project-a");
    const articles = [...host.querySelectorAll("article")];
    for (const title of [
      "Vandløbets centerlinje og delstrækninger",
      "Stedbundne vandløbsobservationer",
    ]) {
      const card = articles.find((item) => item.querySelector("h2")?.textContent === title)!;
      expect(card.textContent).toContain("Faglig gennemgang");
      expect(card.textContent).toContain("Åbn “Vandløbsstrækninger og fotoobservationer”");
      expect(
        [...card.querySelectorAll("a")].map((link) => [
          link.textContent,
          link.getAttribute("href"),
        ]),
      ).toEqual([
        [`Åbn ${title}`, "/app/projects/project-a?step=gennemgang"],
        ["Åbn projektets geodatakort", "/app/projects/map/project-a"],
      ]);
    }
    expect(host.querySelectorAll('article a[href="/app/projects/map/project-a"]')).toHaveLength(3);
  });
  it("shows all ten Skyhost areas and links the implemented time registration", async () => {
    const host = await render("project-a");
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "Skyhosts ti jobområder")!
        .click(),
    );
    const list = host.querySelector('section[aria-label="Skyhost-jobkortets funktioner"]')!;
    expect(list.querySelectorAll("li").length).toBe(10);
    const time = [...list.querySelectorAll("li")].find(
      (li) => li.querySelector("h2")?.textContent === "Timer",
    )!;
    expect(time.textContent).toContain("Delvist samlet");
    expect(time.querySelector('a[href="/opgaver"]')?.textContent).toBe("Åbn Registrér arbejdstid");
    const booking = [...list.querySelectorAll("li")].find(
      (li) => li.querySelector("h2")?.textContent === "Booking",
    )!;
    expect(booking.textContent).toContain("Delvist samlet");
    expect(
      booking.querySelector('a[href="/app/projects/project-a?tab=handlinger&taskList=bookings"]'),
    ).not.toBeNull();
    const materials = [...list.querySelectorAll("li")].find(
      (li) => li.querySelector("h2")?.textContent === "Materialer",
    )!;
    expect(materials.textContent).toContain("Delvist samlet");
    expect(materials.querySelector('a[href="/opgaver"]')).not.toBeNull();
    expect(
      materials.querySelector('a[href="/app/projects/project-a?tab=handlinger&work=execution"]'),
    ).not.toBeNull();
    const routes = [...list.querySelectorAll("li")].find(
      (li) => li.querySelector("h2")?.textContent === "Ruter",
    )!;
    expect(routes.textContent).toContain("Planlagt");
    expect(routes.querySelector("a")).toBeNull();
    expect(
      list.querySelector('a[href="/app/projects/project-a?tab=handlinger&work=evidence"]'),
    ).not.toBeNull();
  });
});
