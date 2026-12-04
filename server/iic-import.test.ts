import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Fresh directory with no data.db: proves the base tables are created without the old seed file.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iiv-import-"));
process.chdir(dir);
process.env.DB_PATH = path.join(dir, "fresh.db");
const { sqlite } = await import("./storage.ts");
const { runIicImport, validateImport, normalizeName, domainOf } = await import("./iicImport.ts");

function file(entries: any[]) {
  return {
    format: "iic-iv-import",
    schemaVersion: 1,
    exportedAt: "2027-03-01T00:00:00Z",
    competition: { eventCode: "iiex-europe-2027", name: "IIEX Europe 2027", year: 2027, region: "Europe", rubricKey: "six_v2" },
    entries,
  };
}

function entry(id: number, name: string, over: any = {}) {
  return {
    sourceKey: `iic:iiex-europe-2027:${id}`,
    company: { name, website: `https://${name.toLowerCase().replace(/\W/g, "")}.example`, description: `${name} does things`, competitionStatus: "Entrant", competitionYear: 2027, competitionEvent: "IIEX Europe 2027", ...over.company },
    contact: { firstName: "Test", lastName: "Person", jobTitle: "CEO", email: `ceo@${name.toLowerCase().replace(/\W/g, "")}.example`, ...over.contact },
    consent: { iiv: !!over.consent, publicity: false },
    competition: { track: "emerging", rankInTrack: id, finalist: false, winner: false, ...over.competition },
    scores: { lens: "iic_v2", scaleMax: 5, judgeCount: 3, total: 3.5, dimensions: { diff: 4, evid: 3, buyer: 3.67, dur: 3, adopt: 4, exec: 3.33 }, ...over.scores },
  };
}

test("fresh database gets the base tables", () => {
  const names = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
  for (const t of ["companies", "contacts", "tags", "company_tags", "intelligence_events", "evaluation_scores", "iic_import_links"]) assert.ok(names.includes(t), t);
});

test("helpers normalize names and domains", () => {
  assert.equal(normalizeName("Acme, Inc."), "acme");
  assert.equal(domainOf("https://www.Acme.io/x"), "acme.io");
  assert.ok(validateImport({}).errors.length > 0);
  assert.ok(validateImport(file([{ sourceKey: "bad", company: { name: "x" }, scores: { lens: "iic_v2" } }])).errors.length > 0);
});

test("dry run writes nothing; apply creates companies, contacts, scores and links", () => {
  sqlite.prepare("INSERT INTO companies (name, description, website, competition_status, competition_year) VALUES ('Existing Co', 'Curated IV text', 'https://www.existing.example', 'Finalist', 2026)").run();
  const body = file([entry(1, "Alpha Labs"), entry(2, "Existing Co", { company: { website: "https://existing.example", competitionStatus: "Finalist" }, competition: { finalist: true } })]);
  const before = (sqlite.prepare("SELECT COUNT(*) AS n FROM companies").get() as { n: number }).n;
  const dry = runIicImport(sqlite, body, "dry-run");
  assert.ok(dry.ok);
  if (!dry.ok) return;
  assert.equal(dry.summary.create, 1);
  assert.equal(dry.summary.update, 1);
  assert.equal(dry.rows.find((r) => r.name === "Existing Co")?.matchedBy, "website");
  assert.equal(dry.summary.withoutIivConsent, 2);
  assert.doesNotMatch(JSON.stringify(dry), /ceo@/, "no contact emails in the response");
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM companies").get() as { n: number }).n, before);

  const applied = runIicImport(sqlite, body, "apply");
  assert.ok(applied.ok);
  const alpha = sqlite.prepare("SELECT * FROM companies WHERE name = 'Alpha Labs'").get() as any;
  assert.equal(alpha.competition_status, "Entrant");
  assert.equal(alpha.competition_year, 2027);
  const existing = sqlite.prepare("SELECT * FROM companies WHERE name = 'Existing Co'").get() as any;
  assert.equal(existing.description, "Curated IV text", "IV text is never overwritten");
  assert.equal(existing.competition_year, 2027, "same status, later year moves forward");
  const scores = sqlite.prepare("SELECT * FROM evaluation_scores WHERE company_id = ? AND lens_type = 'iic_v2'").all(alpha.id) as any[];
  assert.equal(scores.length, 6);
  assert.ok(scores.every((s) => s.evaluator_id === "iic-portal:iiex-europe-2027"));
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM contacts WHERE company_id = ?").get(alpha.id) as { n: number }).n, 1);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM iic_import_links").get() as { n: number }).n, 2);
});

test("re-import is idempotent and matches on sourceKey", () => {
  const body = file([entry(1, "Alpha Labs Renamed", { company: { website: "https://alphalabs.example", competitionStatus: "Winner" }, competition: { winner: true }, contact: { email: "CEO@alphalabs.example" } })]);
  const r = runIicImport(sqlite, body, "apply");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.rows[0].matchedBy, "sourceKey");
  assert.equal(r.rows[0].contact, "exists");
  const alpha = sqlite.prepare("SELECT * FROM companies WHERE id = ?").get(r.rows[0].companyId) as any;
  assert.equal(alpha.name, "Alpha Labs", "name is kept");
  assert.equal(alpha.competition_status, "Winner", "status moves up");
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM evaluation_scores WHERE company_id = ? AND lens_type = 'iic_v2'").get(alpha.id) as { n: number }).n, 6, "scores replaced, not duplicated");
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM contacts WHERE company_id = ?").get(alpha.id) as { n: number }).n, 1);
});

test("status never moves down", () => {
  const r = runIicImport(sqlite, file([entry(1, "Alpha Labs", { company: { competitionStatus: "Entrant" } })]), "apply");
  assert.ok(r.ok);
  const alpha = sqlite.prepare("SELECT competition_status FROM companies WHERE name = 'Alpha Labs'").get() as any;
  assert.equal(alpha.competition_status, "Winner");
});
