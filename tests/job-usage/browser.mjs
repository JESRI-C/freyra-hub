import { build } from "esbuild";
import { compile } from "@tailwindcss/node";
import { chromium, expect } from "@playwright/test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

export async function bundle() {
  console.log("Komponenter · Bygger React");
  const stubs = new Set([
    "@tanstack/react-router",
    "@tanstack/react-start",
    "@/lib/auth",
    "@/lib/work-customers.functions",
    "@/lib/work-order-assignments.functions",
    "@/lib/supabase/client",
    "@/services/zones-service",
    "@/services/indicators-service",
    "@/lib/data-mode",
    "@/lib/supabase/queries",
    "@/data/platform-seed",
  ]);
  const app = await build({
    entryPoints: ["tests/job-usage/screen.jsx"],
    bundle: true,
    jsx: "automatic",
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
    plugins: [
      {
        name: "fixture",
        setup(build) {
          build.onResolve({ filter: /^@/ }, ({ path }) =>
            stubs.has(path) ? { path: resolve("tests/job-usage/bridge.jsx") } : undefined,
          );
        },
      },
    ],
  });
  console.log("Komponenter · Bygger CSS");
  const css = await compile(readFileSync("src/styles.css", "utf8"), {
    base: resolve("src"),
    onDependency() {},
  });
  const classes = new Set();
  const files = readdirSync("src/components/project")
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => "src/components/project/" + f);
  for (const file of [...files, "tests/job-usage/screen.jsx"]) {
    for (const item of readFileSync(file, "utf8").split(/[\s"'{}<>]+/)) classes.add(item);
  }
  const styles = css.build([...classes]);
  console.log("Komponenter · Klar til browser");
  return { script: app.outputFiles[0].text, styles };
}

export async function runBrowser({
  db,
  query,
  call,
  login,
  migration,
  org,
  project,
  manager,
  field,
  A,
  B,
}) {
  const { script, styles } = await bundle();
  const dir = resolve("tmp", "job-usage-proof");
  mkdirSync(dir, { recursive: true });
  const results = [];
  await db.exec(`reset role;
  create table public.audit_events(id uuid primary key default gen_random_uuid(),project_id uuid,event_type text,title text,actor text,source text,entity_type text,entity_id uuid,after_data jsonb);
  create table public.watercourse_versions(id uuid,project_id uuid);
  grant select on public.audit_events to authenticated;`);
  await db.exec(migration("20261117200630"));
  const day = "2026-12-13";
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL ?? "chrome",
    headless: true,
  });
  try {
    for (const width of [360, 390, 1366, 1440]) {
      const page = await browser.newPage({
        viewport: { width, height: width < 600 ? 844 : 980 },
        acceptDownloads: true,
      });
      const errors = [],
        requested = [];
      let chain = Promise.resolve();
      const booking = randomUUID(),
        equipment = randomUUID();
      await db.exec("begin");
      await login(manager);
      await query(
        "insert into public.organization_work_equipment(id,organization_id,source_project_id,name,kind) values ($1,$2,$3,'Prøvestang','tool')",
        [equipment, org, project],
      );
      await query(
        "select public.reserve_work_order_equipment($1,$2,$3,$4,$5,current_date-1,current_date+1)",
        [booking, org, project, A, equipment],
      );
      const handle = async ({ kind, actor, table, filters, insert, name, args, data }) => {
        if (kind === "customer") {
          const { operation, expectedActorId, organizationId, ...payload } = data;
          assert.equal(organizationId, org);
          assert.ok([manager, field].includes(expectedActorId));
          await login(expectedActorId);
          return call(
            "query_work_customers",
            org,
            expectedActorId,
            operation,
            JSON.stringify(payload),
          );
        }
        assert.ok([manager, field].includes(actor));
        await login(actor);
        let result;
        if (kind === "rpc") {
          requested.push(name);
          const { p_action_id: action, p_organization_id: organization, p_project_id: pid } = args;
          assert.equal(pid, project);
          if (name === "record_project_data_export_request") {
            assert.equal(actor, manager);
            result = await call(
              name,
              pid,
              args.p_format,
              args.p_filename,
              args.p_entity_type,
              args.p_entity_id,
            );
          } else {
            assert.equal(organization, org);
            assert.ok([A, B].includes(action));
            const scope = [org, pid, action];
            switch (name) {
              case "next_rejected_work_order_day":
                result = (
                  await query(
                    "select public.next_rejected_work_order_day($1,$2,$3)::text as day",
                    scope,
                  )
                )[0].day;
                break;
              case "get_work_order_usage":
              case "get_work_order_time_summary":
                result = await call(name, ...scope);
                break;
              case "list_work_order_time_decisions":
                result = await query(
                  "select * from public.list_work_order_time_decisions($1,$2,$3,$4,$5)",
                  [...scope, args.p_work_date, args.p_after_actor_id],
                );
                break;
              case "list_work_order_material_usage":
                result = await query(
                  "select * from public.list_work_order_material_usage($1,$2,$3,$4)",
                  [...scope, args.p_after_entry_id],
                );
                break;
              case "read_work_order_equipment_custody":
                result = await call(name, ...scope, args.p_booking_id);
                break;
              case "change_work_order_equipment_custody":
                result = await call(
                  name,
                  ...scope,
                  args.p_booking_id,
                  args.p_operation,
                  args.p_request_id,
                );
                break;
              default:
                throw new Error("Unexpected RPC: " + name);
            }
          }
        } else if (insert) {
          const accepted = {
            work_order_time_versions: [
              "id",
              "version",
              "minutes",
              "break_minutes",
              "reason",
              "action_id",
              "project_id",
              "organization_id",
              "work_date",
            ],
            work_order_time_approvals: ["time_id"],
            work_order_time_rejections: ["time_id", "reason"],
            work_order_material_versions: [
              "id",
              "entry_id",
              "action_id",
              "organization_id",
              "project_id",
              "material",
              "unit",
              "quantity_milli",
              "version",
              "reason",
            ],
          };
          const columns = accepted[table];
          assert.ok(columns);
          assert.deepEqual(Object.keys(insert).sort(), [...columns].sort());
          result = (
            await query(
              "insert into public." +
                table +
                "(" +
                columns.join(",") +
                ") values (" +
                columns.map((_, i) => "$" + (i + 1)).join(",") +
                ") returning *",
              columns.map((c) => insert[c]),
            )
          )[0];
        } else if (table === "work_order_time_versions") {
          const { organization_id, project_id, action_id, actor_id, work_date } = filters;
          result = await query(
            `select t.*,case when a.time_id is not null then json_build_object('time_id',a.time_id) end work_order_time_approvals,
         case when r.time_id is not null then json_build_object('reason',r.reason) end work_order_time_rejections
         from public.work_order_time_versions t left join public.work_order_time_approvals a on a.time_id=t.id
         left join public.work_order_time_rejections r on r.time_id=t.id
         where t.organization_id=$1 and t.project_id=$2 and t.action_id=$3 and t.actor_id=$4 and t.work_date=$5 order by t.version desc limit 21`,
            [organization_id, project_id, action_id, actor_id, work_date],
          );
        } else if (table === "project_material_catalog") result = [];
        else throw new Error("Unexpected table: " + table);
        return { data: result, error: null };
      };
      await page.exposeFunction("request", async (input) => {
        const next = chain.then(() => handle(input));
        chain = next.catch((e) => {
          errors.push(e.message + " " + (e.where ?? ""));
        });
        return next;
      });
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text().slice(0, 250));
      });
      await page.route("**/*", (route) =>
        route.request().url() === "http://127.0.0.1/"
          ? route.fulfill({
              contentType: "text/html",
              body: '<!doctype html><html lang="da"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div></html>',
            })
          : route.request().url() === "http://127.0.0.1/assets/inter.woff2"
            ? route.fulfill({ path: resolve("src/assets/inter.woff2"), contentType: "font/woff2" })
            : route.abort(),
      );
      const btn = (name) => page.getByRole("button", { name, exact: true });
      const label = (name) => page.getByLabel(name, { exact: true });
      const checkWidth = async () =>
        assert.ok(
          await page.evaluate(() =>
            [document.documentElement, document.body, document.querySelector("main")].every(
              (el) => el.scrollWidth <= innerWidth,
            ),
          ),
          "Vandret overløb ved " + width,
        );
      const screenshot = async (name) => {
        await checkWidth();
        await page.screenshot({ path: resolve(dir, name + "-" + width + ".png"), fullPage: true });
      };
      try {
        await page.goto("http://127.0.0.1/");
        await page.evaluate((d) => (window.demo = d), {
          manager,
          org,
          project,
          A,
          B,
          field,
          booking,
          day,
        });
        await page.addStyleTag({
          content: styles + "\nhtml, body, #root {height:auto;overflow:visible} ",
        });
        await page.addScriptTag({ content: script });
        page.setDefaultTimeout(7500);
        const search = page.getByRole("searchbox", { name: /Søg kunder/ });
        await search.fill("nord-2026");
        await page.evaluate(() => document.fonts.ready.then(() => true));
        assert.ok((await search.boundingBox()).width >= 280, "Søgefeltet er for smalt");
        assert.ok(await search.evaluate((el) => el.scrollWidth <= el.clientWidth));
        const open = page.getByRole("link", { name: /Åbn jobs.*NORD-2026/ });
        await expect(open).toBeVisible();
        await screenshot("kunde");
        await open.click();
        await expect(page.getByText(/Testkontakt Nord/)).toBeVisible();
        await btn("Job B").click();
        await expect(page.getByText(/Testkontakt Nord/)).toBeVisible();
        await btn("Vis forbrug").click();
        await expect(page.getByText(/Grus · 1 m³/)).toBeVisible();
        await expect(page.getByText(/Målestok/)).toHaveCount(0);
        await btn("Job A").click();
        await btn("Medarbejder").click();
        await label("Dato for arbejdet").fill(day);
        await btn("Registrér tid").click();
        await label("Arbejdstid i minutter inkl. pause").fill("110");
        await label("Pause i minutter").fill("111");
        await btn("Gem tid").click();
        await expect(page.getByText(/kortere end arbejdstiden/)).toBeVisible();
        await label("Pause i minutter").fill("20");
        await btn("Gem tid").click();
        await expect(page.getByText("90 min. · Version 1")).toBeVisible();
        await btn("Registrér materiale").click();
        await label("Materiale").fill("Kalk");
        await page.getByRole("combobox", { name: "Enhed" }).selectOption("kg");
        await label("Mængde").fill("1,375");
        await btn("Gem materiale").click();
        await expect(page.getByText("Materialeforbrug gemt.")).toBeVisible();
        await btn("Registrér afhentning").click();
        await btn("Registrér aflevering").click();
        await expect(page.getByText(/^Afleveret /)).toBeVisible();
        await screenshot("felt");
        await btn("Leder").click();
        await btn("Afvis tid").click();
        await expect(btn("Send afvisning")).toBeDisabled();
        await label("Begrund afvisning af version 1").fill("Medtag hele frokostpausen");
        await btn("Send afvisning").click();
        await expect(page.getByText(/Afvist · Medtag hele/)).toBeVisible();
        await btn("Vis forbrug").click();
        await expect(page.getByText("90 min. afvist og udeladt.")).toBeVisible();
        await btn("Medarbejder").click();
        await label("Dato for arbejdet").fill("2026-12-11");
        await btn("Se afvist tid fra 13.12.2026").click();
        await expect(page.getByText(/Medtag hele frokostpausen/)).toBeVisible();
        await btn("Ret registreret tid").click();
        await expect(label("Arbejdstid i minutter inkl. pause")).toHaveValue("110");
        await expect(label("Pause i minutter")).toHaveValue("20");
        await label("Pause i minutter").fill("30");
        await label("Årsag til rettelse").fill("Hele frokostpausen er trukket fra");
        await screenshot("rettelse");
        await btn("Gem tid").click();
        await expect(page.getByText("80 min. · Version 2")).toBeVisible();
        await btn("Leder").click();
        await btn("Godkend version 2").click();
        await expect(page.getByText("Godkendt", { exact: true })).toBeVisible();
        await btn("Vis forbrug").click();
        await expect(page.getByText("Kalk · 1,375 kg")).toBeVisible();
        await expect(page.getByText(/160 min. godkendt/)).toBeVisible();
        await expect(page.getByText(/Prøvestang · Afleveret/)).toBeVisible();
        await screenshot("leder");
        const download = page.waitForEvent("download");
        await btn("Hent jobforbrug som CSV").click();
        const file = await download;
        const csv = readFileSync(await file.path(), "utf8");
        assert.ok(csv.includes(A) && !csv.includes(B));
        assert.ok(csv.includes('Kalk;kg;Ikke angivet;"1,375"') && csv.includes("Prøvestang"));
        assert.ok(!/faktura|beløb|pris|dkk/i.test(csv));
        assert.ok(
          csv.includes('Arbejdstid efter pause;min;"79,8";160;"80,2";Over estimat;160;0;0;50'),
        );
        assert.equal(csv.split("\n").filter((line) => line.includes(";Tid;")).length, 1);
        assert.equal(requested.filter((n) => n === "record_project_data_export_request").length, 1);
        assert.equal(
          (
            await query(
              "select * from public.audit_events where actor=$1 and project_id=$2 and entity_type='work_orders'",
              [manager, project],
            )
          ).length,
          1,
        );
        assert.deepEqual(errors, []);
        writeFileSync(resolve(dir, "forbrug-" + width + ".csv"), csv);
        results.push({
          width,
          passed: true,
          customer: "NORD-2026",
          net: 160,
          breaks: 50,
          materialKg: 1.375,
          jobBInCsv: false,
          auditEvents: 1,
          horizontalOverflow: false,
        });
        console.log(
          "Browser OK ·",
          width,
          "px · sag, A/B, pause, materiale, udstyr, afvisning, rettelse, godkendelse, CSV og log",
        );
      } catch (e) {
        console.error(
          "Browserfejl",
          width,
          errors,
          (await page.locator("body").innerText()).slice(-800),
        );
        await page.screenshot({ path: resolve(dir, "fejl-" + width + ".png"), fullPage: true });
        throw e;
      } finally {
        await page.close();
        await chain;
        await db.exec("rollback");
      }
    }
    writeFileSync(resolve(dir, "resultater.json"), JSON.stringify(results, null, 2));
  } finally {
    await browser.close();
  }
}
