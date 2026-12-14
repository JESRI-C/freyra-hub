import { beforeEach, describe, expect, it, vi } from "vitest";
import { listProjectMembers } from "../project-members-service";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));

vi.mock("@/lib/supabase/client", () => ({
  isSupabaseConfigured: true,
  supabase: { from },
}));
vi.mock("@/services/audit-service", () => ({ logAuditEvent: vi.fn() }));

describe("project member profiles", () => {
  const members = [
    { project_id: "park", user_id: "north", role: "field" },
    { project_id: "park", user_id: "south", role: "editor" },
    { project_id: "park", user_id: "west", role: "viewer" },
  ];
  const byId = vi.fn();
  const selectProfiles = vi.fn(() => ({ in: byId }));
  const byProject = vi.fn(async () => ({
    data: members.map((member) => ({ ...member })),
    error: null,
  }));

  beforeEach(() => {
    vi.clearAllMocks();
    from.mockImplementation((table: string) => {
      if (table === "project_members") return { select: () => ({ eq: byProject }) };
      if (table === "profiles") return { select: selectProfiles };
      throw new Error("Unexpected table");
    });
  });

  it("uses the profile schema and matches visible names by id without dropping a member", async () => {
    byId.mockResolvedValueOnce({
      data: [
        { id: "west", email: "west@example.test", full_name: null },
        { id: "north", email: null, full_name: "Test Nord" },
      ],
      error: null,
    });

    const list = await listProjectMembers("park");

    expect(byProject).toHaveBeenCalledWith("project_id", "park");
    expect(selectProfiles).toHaveBeenCalledWith("id, email, full_name");
    expect(byId).toHaveBeenCalledWith("id", ["north", "south", "west"]);
    expect(list).toEqual([
      { ...members[0], display_name: "Test Nord", email: null },
      { ...members[1], display_name: null, email: null },
      { ...members[2], display_name: null, email: "west@example.test" },
    ]);
  });

  it("keeps the original roles if profile loading fails", async () => {
    byId.mockRejectedValueOnce(new Error("offline"));
    expect(await listProjectMembers("park")).toEqual(members);
  });
});
