import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { ADMIN_TAB_IDS, isAdminTab } from "./admin-tabs";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe("admin tab identifiers", () => {
  it("includes ingestion and every console tab exactly once", () => {
    assert.equal(new Set(ADMIN_TAB_IDS).size, ADMIN_TAB_IDS.length);
    assert.ok(ADMIN_TAB_IDS.includes("ingestion"));
    assert.ok(ADMIN_TAB_IDS.includes("overview"));
    assert.ok(ADMIN_TAB_IDS.includes("notifications"));
  });

  it("validates known tabs and rejects arbitrary query strings", () => {
    for (const id of ADMIN_TAB_IDS) assert.equal(isAdminTab(id), true);
    for (const bad of [undefined, "", "dashboard", "../ingestion", "INGESTION"]) {
      assert.equal(isAdminTab(bad), false);
    }
  });
});

describe("Server Components never call helpers from \"use client\" modules", () => {
  it("finds no lower-case value imports from \"use client\" files in src/app", () => {
    const srcRoot = resolve(__dirname, "..");
    const clientFiles = new Set(
      walk(srcRoot)
        .filter((f) => /\.tsx?$/.test(f))
        .filter((f) => /^\s*["']use client["']/.test(readFileSync(f, "utf8")))
        .map((f) => resolve(f)),
    );

    const violations: string[] = [];
    for (const file of walk(join(srcRoot, "app")).filter((f) => /\.tsx?$/.test(f))) {
      if (clientFiles.has(resolve(file))) continue;
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/import\s+\{([^}]+)\}\s+from\s+["'](@\/[^"']+)["']/g)) {
        const spec = match[2];
        const base = resolve(join(srcRoot, ".."), spec.replace("@/", "src/"));
        const target = [".ts", ".tsx", "/index.ts", "/index.tsx"]
          .map((ext) => resolve(base + ext))
          .find((candidate) => clientFiles.has(candidate));
        if (!target) continue;

        const lowerCaseValues = match[1]
          .split(",")
          .map((part) => part.trim())
          .filter((part) => part && !part.startsWith("type "))
          .map((part) => part.split(/\s+as\s+/)[0].trim())
          .filter((name) => /^[a-z]/.test(name));
        if (lowerCaseValues.length > 0) {
          violations.push(`${file} imports [${lowerCaseValues.join(", ")}] from client module ${spec}`);
        }
      }
    }

    assert.deepEqual(violations, []);
  });
});

describe("AdminPage Server Component", () => {
  const session = { signedIn: true };

  function mockDependencies(t: import("node:test").TestContext) {
    t.mock.module("@/lib/auth", {
      namedExports: {
        getCurrentProfile: async () =>
          session.signedIn
            ? { user: { id: "admin-user-id" }, profile: null, role: "super_admin" }
            : { user: null, profile: null, role: null },
      },
    });
    t.mock.module("@/lib/supabase/server", {
      namedExports: {
        createServerSupabase: async () => ({ rpc: async () => ({ data: true }) }),
      },
    });
    t.mock.module("@/lib/queries", {
      namedExports: {
        getAdminOverview: async () => ({ stats: null }),
        getCatalog: async () => ({ courses: [], branches: [], semesters: [], subjects: [] }),
      },
    });
    t.mock.module("@/components/admin/admin-console", {
      namedExports: { AdminConsole: () => null },
    });
  }

  it("renders AdminConsole directly on ?tab=ingestion without throwing", async (t) => {
    session.signedIn = true;
    mockDependencies(t);
    const { default: AdminPage } = await import("@/app/admin/page");

    const element = await AdminPage({ searchParams: Promise.resolve({ tab: "ingestion" }) });
    assert.equal(element.props.initialTab, "ingestion");
    assert.equal(element.props.currentUserId, "admin-user-id");

    const arrayTab = await AdminPage({ searchParams: Promise.resolve({ tab: ["notifications", "overview"] }) });
    assert.equal(arrayTab.props.initialTab, "notifications");

    const invalidTab = await AdminPage({ searchParams: Promise.resolve({ tab: "not-a-tab" }) });
    assert.equal(invalidTab.props.initialTab, "overview");
  });

  it("redirects signed-out visitors to /login preserving a valid ?next tab", async (t) => {
    session.signedIn = false;
    mockDependencies(t);
    const { default: AdminPage } = await import("@/app/admin/page");

    await assert.rejects(
      () => AdminPage({ searchParams: Promise.resolve({ tab: "ingestion" }) }),
      (err: unknown) => {
        const digest = (err as { digest?: string }).digest ?? String(err);
        return digest.includes("/login?next=%2Fadmin%3Ftab%3Dingestion");
      },
    );
    session.signedIn = true;
  });
});
