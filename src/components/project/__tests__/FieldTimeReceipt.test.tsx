// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { it, expect, vi } from "vitest";
import { WorkOrderTimeReview } from "../WorkOrderTimeReview";
const client = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/client", () => ({ createActorBoundSupabaseClient: client }));
vi.mock("../useWorkOrderPeople", () => ({ useWorkOrderPeople: () => ({ data: [] }) }));
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
it.each(["own", "other", "lost", "changed"])(
  "separate 25 minute approval for A (%s)",
  async (mode) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const actor = id(50),
      scope = { organizationId: id(12), projectId: id(11) },
      actionId = id(3);
    const row = {
      time_id: id(90),
      actor_id: mode === "own" ? actor : id(10),
      minutes: 25,
      break_minutes: 5,
      rejection: null,
      correction: "Rettet efter gennemgang",
      version: 2,
      approved: false,
    };
    const insert = vi.fn((x: { time_id: string }) => {
      expect(x).toEqual({ time_id: id(90) });
      return {
        select: () => ({
          single: async () => {
            if (mode === "changed") {
              row.version = 3;
              row.time_id = id(91);
              return { error: { code: "PT409" } };
            }
            row.approved = true;
            return mode === "lost" ? { error: { code: "unavailable" } } : { data: x };
          },
        }),
      };
    });
    const rpc = vi.fn(() => ({ abortSignal: async () => ({ data: [{ ...row }] }) }));
    const from = vi.fn((_name: string) => ({
      insert,
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: row.approved ? { time_id: row.time_id } : null }),
        }),
      }),
    }));
    client.mockReturnValue({ rpc, from });
    const host = document.createElement("div"),
      root = createRoot(host),
      cache = new QueryClient();
    async function see(text: string) {
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(host.textContent).toContain(text);
      });
    }
    try {
      await act(async () =>
        root.render(
          <QueryClientProvider client={cache}>
            <WorkOrderTimeReview
              scope={scope}
              actorId={actor}
              actionId={actionId}
              initialDate="2026-12-15"
            />
          </QueryClientProvider>,
        ),
      );
      await see("25 min. · Pause 5 min. · Version 2");
      await see("Rettelse · Rettet efter gennemgang");
      expect(rpc).toHaveBeenCalledWith(
        "list_work_order_time_decisions",
        expect.objectContaining({
          p_project_id: scope.projectId,
          p_organization_id: scope.organizationId,
          p_action_id: actionId,
          p_work_date: "2026-12-15",
          p_after_actor_id: null,
        }),
      );
      expect(insert).not.toHaveBeenCalled();
      if (mode === "own") {
        expect(host.querySelector("button")).toBeNull();
        await see("anden projektleder");
        return;
      }
      const approve = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Godkend version 2",
      )!;
      expect(approve).toBeDefined();
      await act(async () => {
        approve.click();
        approve.click();
      });
      if (mode === "changed") {
        await see("Tidsregistreringen er ændret. Gennemgå den aktuelle version.");
        await see("Godkend version 3");
        expect(row.approved).toBe(false);
      } else await see("Godkendt");
      expect(insert).toHaveBeenCalledOnce();
      expect(from.mock.calls.every((args) => args[0] === "work_order_time_approvals")).toBe(true);
    } finally {
      await act(async () => root.unmount());
      cache.clear();
      vi.unstubAllGlobals();
    }
  },
);
