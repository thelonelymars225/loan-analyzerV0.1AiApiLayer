/*
 * End-to-end smoke run against a running stack, with the small mock set in evals/smoke.
 * It signs up a throwaway account, rates four eval contracts and runs one wage check, then
 * prints what matched evals/smoke/expected.json. Exits 1 on any mismatch.
 *
 *   pnpm smoke                      # API_URL defaults to http://localhost:3000
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const API = process.env.API_URL ?? "http://localhost:3000";
/** Better Auth only accepts requests from the web app's origin. */
const ORIGIN = process.env.WEB_ORIGIN ?? "http://localhost:5173";
const FIXTURES = "packages/core/test/fixtures";
/** The Qiwa PDFs the wage check reads: hires from tools/hiring-mock.ts. */
const QIWA_PDFS = ["1000000101", "1000000103", "2000000104", "1000000108", "2000000109"];

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));
const json = (path: string) => JSON.parse(read(path).toString());
const expected = json("evals/smoke/expected.json");

let cookie = "";
let failures = 0;

async function call(path: string, init: RequestInit = {}) {
  const headers = { origin: ORIGIN, cookie, ...init.headers };
  const response = await fetch(API + path, { ...init, headers });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.json(),
  };
}

function form(files: Record<string, string>): FormData {
  const data = new FormData();
  for (const [field, path] of Object.entries(files))
    data.append(field, new Blob([read(path)]), basename(path));
  return data;
}

function check(label: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `  ${detail}`}`);
}

async function signUp() {
  const email = `smoke-${Date.now()}@example.com`;
  const body = JSON.stringify({
    name: "Smoke Test",
    email,
    password: "smoke-test-password",
  });
  const headers = { "content-type": "application/json" };
  const response = await call("/api/auth/sign-up/email", {
    method: "POST",
    headers,
    body,
  });
  if (response.status !== 200) throw new Error(`Sign-up failed: ${response.status}`);
  cookie = response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

/** Uploads an eval case's PDF, waits for the rating and compares it with its expected.json. */
async function rate(id: string) {
  const want = json(`evals/cases/${id}/expected.json`);
  const file = `evals/cases/${id}/contract.pdf`;
  const upload = await call("/api/v1/ratings", { method: "POST", body: form({ file }) });
  if (want.status === "rejected") {
    check(`rate ${id}: rejected`, upload.status === 422, `got HTTP ${upload.status}`);
    return;
  }
  let report = upload.body;
  for (
    let i = 0;
    i < 60 && ["queued", "extracting", "analysing"].includes(report.status);
    i++
  ) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    report = (await call(`/api/v1/ratings/${upload.body.id}?view=employee`)).body;
  }
  const [min, max] = want.score.employee;
  const score = report.score?.overall;
  check(
    `rate ${id}: ${want.status}, score ${min}-${max}`,
    report.status === want.status && score >= min && score <= max,
    `got ${report.status}, score ${score}`,
  );
}

/** Reads each Qiwa PDF, then checks them all against the Mudad wage file in one request. */
async function wageCheck() {
  const rows = [
    "EmployeeID,EmployeeName,Source,BasicSalary,HousingAllowance,TransportAllowance,TotalWage",
  ];
  for (const id of QIWA_PDFS) {
    const contract = `${FIXTURES}/hire-${id}.pdf`;
    const { body: r } = await call("/api/v1/wage-checks/contract", {
      method: "POST",
      body: form({ contract }),
    });
    rows.push(
      [r.employeeId, "", "qiwa", r.basic, r.housing, r.transport, r.total].join(","),
    );
  }
  const body = form({ payroll: "evals/smoke/mudad-wage-file.csv" });
  body.append("contracts", new Blob([rows.join("\n")]), "contracts.csv");
  const { status, body: result } = await call("/api/v1/wage-checks", {
    method: "POST",
    body,
  });
  if (status !== 200) return check("wage check", false, JSON.stringify(result));
  for (const [id, want] of Object.entries<string[]>(expected.wageCheck)) {
    const employee = result.employees.find(
      (e: { employeeId: string }) => e.employeeId === id,
    );
    const got = (employee?.issues ?? []).map(
      (i: { kind: string; field: string | null }) => `${i.kind}:${i.field}`,
    );
    const label = want.join(" ") || "clean";
    check(
      `wage ${id}: ${label}`,
      got.join(" ") === want.join(" "),
      `got ${got.join(" ")}`,
    );
  }
}

await signUp();
for (const id of expected.ratings) await rate(id);
await wageCheck();
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exitCode = failures ? 1 : 0;
