// Only bundled for the isolated Playwright test. No network or app credentials.
import React from "react";
export const useServerFn = (fn) => fn;
export const useAuth = () => ({ user: { id: window.demo.manager }, orgId: window.demo.org });
export const useBlocker = () => {};
export const Link = ({ params, children, className, search }) => (
  <a
    href={"#" + params.slug}
    className={className}
    onClick={(e) => {
      e.preventDefault();
      if (search.tab !== "handlinger") throw new Error("Forkert fane");
      window.openCase(params.slug);
    }}
  >
    {children}
  </a>
);
export const getWorkCustomers = ({ data }) => window.request({ kind: "customer", data });
export const listProjectWorkOrderPeople = async () => ({
  items: [{ user_id: window.demo.field, display_name: "Testmedarbejder Nord" }],
});
export const saveWorkCustomerCommand = () => {
  throw new Error("Unexpected customer command");
};
export const ZONE_TYPE_LABELS = {};
export const SEED_AUDIT_EVENTS = [];
export const isSupabaseConfigured = true;
export const isDemoDataEnabled = false;
export const requireCustomerDatabase = () => {};
const unused = () => {
  throw new Error("Unexpected access");
};
export {
  unused as getIndicatorsByProject,
  unused as fetchAuditEventsByProject,
  unused as fetchAllAuditEvents,
  unused as insertAuditEvent,
};
export function createActorBoundSupabaseClient(actor) {
  function request(data) {
    const chain = {
      eq(field, value) {
        data.filters[field] = value;
        return this;
      },
      order() {
        return this;
      },
      limit() {
        return this;
      },
      ilike() {
        return this;
      },
      select() {
        return this;
      },
      abortSignal() {
        return this;
      },
      insert(payload) {
        data.insert = payload;
        return this;
      },
      single() {
        return this;
      },
      maybeSingle() {
        return this;
      },
      then(resolve, reject) {
        return window.request({ ...data, actor }).then(resolve, reject);
      },
    };
    return chain;
  }
  return {
    from: (table) => request({ kind: "table", table, filters: {} }),
    rpc: (name, args) => request({ kind: "rpc", name, args }),
  };
}
export const supabase = {};
