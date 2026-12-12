// Local component fixture, with a test-only actor switch in place of application navigation.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CustomerWorkspace } from "@/components/project/CustomerWorkspace";
import { CaseCustomerPanel } from "@/components/project/CaseCustomerPanel";
import { WorkOrderTimePanel } from "@/components/project/WorkOrderTimePanel";
import { WorkOrderTimeSummary } from "@/components/project/WorkOrderTimeSummary";
import { WorkOrderMaterials } from "@/components/project/WorkOrderMaterials";
import { EquipmentCustodyActions } from "@/components/project/EquipmentCustodyActions";

const { org, project, manager, field, A, B, booking, day } = window.demo;
const scope = { organizationId: org, projectId: project };

function Screen() {
  const [job, setJob] = useState(null);
  const [actor, setActor] = useState(manager);
  window.openCase = (id) => {
    if (id !== project) throw new Error("Forkert sag");
    setJob(A);
  };
  const props = { actorId: actor, actionId: job, scope };
  const [locked, setLocked] = useState(false);
  const button =
    "min-h-11 rounded-xl border bg-card px-3 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground";
  return (
    <main className="mx-auto max-w-4xl space-y-4 p-3 sm:p-6">
      <p className="text-sm text-muted-foreground">
        GoFreyra · Lokal komponentprøve · Fiktive data
      </p>
      {!job ? (
        <CustomerWorkspace />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              className={button}
              disabled={locked}
              aria-pressed={job === A}
              onClick={() => setJob(A)}
            >
              Job A
            </button>
            <button
              className={button}
              disabled={locked}
              aria-pressed={job === B}
              onClick={() => setJob(B)}
            >
              Job B
            </button>
            <button
              className={button}
              disabled={locked}
              aria-pressed={actor === field}
              onClick={() => setActor(field)}
            >
              Medarbejder
            </button>
            <button
              className={button}
              disabled={locked}
              aria-pressed={actor === manager}
              onClick={() => setActor(manager)}
            >
              Leder
            </button>
          </div>
          <h1 className="text-xl font-semibold">
            {job === A ? "Kontrollér udløbet" : "Efterse brodækket"}
          </h1>
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" key={actor + job}>
            <div className="min-w-0">
              <CaseCustomerPanel {...scope} actorId={actor} actionId={job} />
            </div>
            <div className="min-w-0 space-y-3">
              {actor === manager ? (
                <WorkOrderTimeSummary {...props} reviewDate={day} />
              ) : (
                <>
                  <WorkOrderTimePanel {...props} canWrite onEditing={setLocked} />
                  <WorkOrderMaterials {...props} canWrite onEditing={setLocked} />
                  {job === A && (
                    <div className="rounded-xl border bg-card p-3 text-sm">
                      <EquipmentCustodyActions {...props} bookingId={booking} showReservation />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </main>
  );
}
createRoot(document.querySelector("#root")).render(
  <QueryClientProvider
    client={
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
      })
    }
  >
    <Screen />
  </QueryClientProvider>,
);
