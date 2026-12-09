// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { WorkOrderTimer } from "../WorkOrderTimer";

const fake = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createActorBoundSupabaseClient: () => fake }));

it("restores an ongoing visit and retries the original stop instant after loss of connectivity", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  const task = {
    scope: { organizationId: "org", projectId: "project" },
    actorId: "worker",
    actionId: "inspection",
  };
  const visit = {
    id: crypto.randomUUID(),
    started_at: "2020-03-10T09:00:00Z",
    stopped_at: null as string | null,
  };
  const stopValues: string[] = [];
  let online = false;
  fake.from.mockImplementation(() => {
    let update: string | undefined;
    const builder = {
      select: () => builder,
      match: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: async () => ({ data: [{ ...visit }], error: null }),
      update: (payload: { stopped_at: string }) => {
        update = payload.stopped_at;
        stopValues.push(update);
        return builder;
      },
      maybeSingle: async () => {
        if (!online) return { data: null, error: { code: "offline" } };
        if (update) visit.stopped_at ??= update;
        return { data: { ...visit }, error: null };
      },
    };
    return builder;
  });
  const host = document.createElement("div");
  document.body.append(host);
  let root = createRoot(host);
  let cache = new QueryClient();
  const render = async () => {
    await act(async () =>
      root.render(
        <QueryClientProvider client={cache}>
          <WorkOrderTimer {...task} disabled={false} />
        </QueryClientProvider>,
      ),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  };
  const click = async (label: string) => {
    const target = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === label);
    expect(target).toBeTruthy();
    await act(async () => target!.click());
  };
  try {
    await render();
    await click("Stop timer");
    expect(host.textContent).toContain("Bekræft stop");
    await act(async () => root.unmount());
    cache.clear();
    root = createRoot(host);
    cache = new QueryClient();
    await render();
    online = true;
    await click("Bekræft stop");
    expect(stopValues).toHaveLength(2);
    expect(stopValues[1]).toBe(stopValues[0]);
    expect(visit.stopped_at).toBe(stopValues[0]);
    expect(host.textContent).toContain("Start timer");
    expect(host.textContent).toContain("Seneste registrerede besøg");
    expect(localStorage.length).toBe(0);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
  }
});
