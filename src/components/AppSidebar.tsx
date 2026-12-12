import { Link, useRouterState } from "@tanstack/react-router";
import React, { useEffect, useState, useSyncExternalStore } from "react";
import {
  LayoutDashboard,
  CalendarDays,
  FolderOpen,
  Search,
  FileText,
  Database,
  Coins,
  Globe,
  Settings,
  ChevronsUpDown,
  Map,
  Cable,
  Brain,
  BookCheck,
  Users,
  FlaskConical,
  Droplets,
  Menu,
  ChevronDown,
  Columns3,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { readDashboardProject } from "@/lib/dashboard-return";
import { workspaceStart } from "@/lib/workspace-start";
import { canViewDevelopment } from "@/lib/development-access";
import logoMark from "@/assets/pdf/gofreyra-logo-vandret.png";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { projectManagementLinks } from "@/lib/project-management-navigation";

type SidebarItem = {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  development?: boolean;
  search?: { visning: "skyhost" } | { view: "customers" | "planning" | "map" };
};
type SidebarGroup = { label: string; items: SidebarItem[] };

const isNatureProjects = (item: SidebarItem) => item.to === "/app/projects";

const GROUPS: SidebarGroup[] = [
  {
    label: "Arbejdsdag",
    items: [
      { to: "/app/overview", label: "I dag", icon: LayoutDashboard },
      { to: "/app/work-orders", search: { view: "customers" }, label: "Sager", icon: FolderOpen },
      {
        to: "/app/work-orders",
        search: { view: "planning" },
        label: "Ugeplan",
        icon: CalendarDays,
      },
      { to: "/app/work-orders", search: { view: "map" }, label: "Kort og fotos", icon: Map },
      { to: "/app/reports", label: "Rapporter", icon: FileText },
    ],
  },
  {
    label: "Genveje",
    items: [
      { to: "/opgaver", label: "Mine opgaver", icon: BookCheck },
      { to: "/app/program", label: "Funktionsoversigt", icon: Search },
      ...projectManagementLinks.filter(isNatureProjects),
    ],
  },
  {
    label: "Projektstyring",
    items: [
      ...projectManagementLinks.filter((item) => !isNatureProjects(item)),
      {
        to: "/app/program",
        label: "Skyhost-jobområder",
        icon: Columns3,
        search: { visning: "skyhost" },
      },
    ],
  },
  {
    label: "Projektværktøjer",
    items: [
      { to: "/app/connect/map", label: "Kort & zoner", icon: Map },
      { to: "/app/connect", label: "Overvågning og feltdata", icon: Cable },
      { to: "/app/lavbund", label: "Lavbund og beplantning", icon: Droplets },
      { to: "/app/decisions", label: "Projektindsigt", icon: Brain },
      { to: "/app/ledger", label: "Dokumentation & audit", icon: BookCheck },
    ],
  },
  {
    label: "Data og metoder",
    items: [
      { to: "/app/sources", label: "Kilder", icon: Database },
      { to: "/app/connect/registry", label: "Data & metoder", icon: Database },
    ],
  },
  {
    label: "Finansiering og effekt",
    items: [
      { to: "/app/impact", label: "Finansiering og effekt", icon: Coins },
      { to: "/app/public-impact", label: "Offentlig effekt", icon: Globe },
    ],
  },
  {
    label: "Administration",
    items: [
      { to: "/app/settings", label: "Indstillinger", icon: Settings },
      { to: "/app/settings/users", label: "Brugere & roller", icon: Users },
      { to: "/app/system-test", label: "Systemtest", icon: FlaskConical },
      { to: "/app/development", label: "Produktudvikling", icon: Columns3, development: true },
    ],
  },
];

function subscribeDashboard(notify: () => void) {
  window.addEventListener("gofreyra-dashboard-change", notify);
  return () => window.removeEventListener("gofreyra-dashboard-change", notify);
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.search });
  const { currentOrg: org, user } = useAuth();
  // Only a link opened from I dag should carry its filter to a different workspace.
  const dashboardProject = useSyncExternalStore(
    subscribeDashboard,
    () => (path === "/app/overview" && user && org ? readDashboardProject(user.id, org.id) : null),
    () => null,
  );
  const field = workspaceStart(org) === "/opgaver";
  const activeItem = GROUPS.flatMap((group) => group.items)
    .filter((item) => {
      if (item.to === "/app/program")
        return path === item.to && !!item.search === (search.visning === "skyhost");
      if (item.to === "/app/work-orders") {
        const view = ["customers", "planning", "map"].includes(String(search.view))
          ? search.view
          : undefined;
        return (
          path === item.to &&
          (item.search && "view" in item.search ? item.search.view : undefined) === view
        );
      }
      return path === item.to || path.startsWith(item.to + "/");
    })
    .sort((a, b) => b.to.length - a.to.length)[0];

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      <Link
        to={field ? "/opgaver" : "/app/overview"}
        onClick={onNavigate}
        className="mx-5 my-3 self-start"
      >
        <img src={logoMark} alt="GoFreyra" className="h-11 w-36 object-contain object-left" />
      </Link>
      <nav aria-label="Hovedmenu" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {(field ? [GROUPS[1], GROUPS[0], ...GROUPS.slice(2)] : GROUPS).map((group) => {
          const links = group.items
            .filter((item) => !item.development || canViewDevelopment(org?.role))
            .map((item) => {
              const active = item === activeItem;
              const Icon = item.icon;
              return (
                <Link
                  key={item.label}
                  to={item.to}
                  search={
                    dashboardProject &&
                    item.search &&
                    "view" in item.search &&
                    item.search.view === "map"
                      ? { view: "map", project: dashboardProject }
                      : item.search
                  }
                  activeOptions={{ exact: true, includeSearch: true }}
                  aria-current={active ? "page" : "false"}
                  onClick={onNavigate}
                  className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                    active
                      ? "bg-primary font-semibold text-primary-foreground"
                      : "font-medium hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  }`}
                >
                  <Icon aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            });
          if (group === GROUPS[0] || group === GROUPS[1])
            return (
              <div key={group.label} className="mb-1 border-b border-sidebar-border pb-1">
                {links}
              </div>
            );
          return (
            <details key={group.label} className="group" open={group.items.includes(activeItem)}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-1 rounded-lg px-3 text-sm font-medium hover:bg-sidebar-accent [&::-webkit-details-marker]:hidden">
                {group.label}
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 transition-transform group-open:rotate-180"
                />
              </summary>
              <div className="ml-3 border-l border-sidebar-border pl-1">{links}</div>
            </details>
          );
        })}
      </nav>
      <Link
        to="/select"
        onClick={onNavigate}
        className="flex min-h-14 items-center justify-between gap-2 border-t border-sidebar-border px-6 py-3 text-sm hover:bg-sidebar-accent"
      >
        <span className="min-w-0">
          <span className="block truncate font-medium">{org?.name ?? "Vælg organisation"}</span>
          <span className="text-xs text-muted-foreground">Skift arbejdsplads eller log ud</span>
        </span>
        <ChevronsUpDown aria-hidden className="size-4 shrink-0" />
      </Link>
    </div>
  );
}

export function AppSidebar() {
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col md:flex border-r border-sidebar-border">
      <SidebarBody />
    </aside>
  );
}

export function MobileSidebarTrigger() {
  const [open, setOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    setOpen(false);
  }, [path]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label="Åbn menu"
          className="md:hidden h-11 w-11 grid place-items-center rounded-xl border bg-card hover:bg-muted transition"
        >
          <Menu className="h-4 w-4" />
        </button>
      </SheetTrigger>
      <SheetContent side="left" className="p-0 w-72 max-w-[85vw] bg-sidebar border-sidebar-border">
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <SidebarBody onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
