/**
 * Import an IIC competition export ("iic-iv-import", schemaVersion 1) into the IV portal.
 *
 * - Dry run first: returns what would be created or updated. Nothing is written.
 * - Apply: one transaction. Upserts on the export's sourceKey via iic_import_links,
 *   falling back to an existing company with the same website domain or name.
 * - Existing IV text is never overwritten; empty fields are filled. Competition status
 *   only moves up (Entrant < Finalist < Winner) or to a later year.
 * - Judge data arrives as averages only. Scores are stored under the lens in the file
 *   ("iic_v2" for 2027 events) with evaluator "iic-portal:<eventCode>", replaced on re-import.
 * - The response never includes contact details.
 */
import crypto from "crypto";
import type Database from "better-sqlite3";

export const IIC_FORMAT = "iic-iv-import";
export const IIC_SCHEMA_VERSION = 1;
const STATUS_RANK: Record<string, number> = { Entrant: 1, Finalist: 2, Winner: 3 };

export function normalizeName(name: unknown): string {
  const words = String(name ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const suffixes = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company", "gmbh", "plc", "sa", "sas", "bv", "ag", "pty", "oy", "ab", "srl", "spa", "kk"]);
  while (words.length > 1 && suffixes.has(words[words.length - 1])) words.pop();
  return words.join("");
}

export function domainOf(url: unknown): string | null {
  const raw = String(url ?? "").trim();
  if (!raw) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

type Entry = {
  sourceKey: string;
  company: Record<string, any>;
  contact?: Record<string, any> | null;
  consent?: { iiv?: boolean; publicity?: boolean };
  competition: Record<string, any>;
  scores: { lens: string; judgeCount?: number; total?: number | null; dimensions?: Record<string, number | null> };
};
type ImportFile = { format: string; schemaVersion: number; competition: Record<string, any>; entries: Entry[] };

export function validateImport(body: any): { file?: ImportFile; errors: string[] } {
  const errors: string[] = [];
  if (!body || typeof body !== "object") return { errors: ["Body must be a JSON object"] };
  if (body.format !== IIC_FORMAT) errors.push(`format must be "${IIC_FORMAT}"`);
  if (body.schemaVersion !== IIC_SCHEMA_VERSION) errors.push(`schemaVersion must be ${IIC_SCHEMA_VERSION}`);
  if (!body.competition?.eventCode) errors.push("competition.eventCode is required");
  if (!Array.isArray(body.entries)) errors.push("entries must be an array");
  else if (body.entries.length > 5000) errors.push("Too many entries in one file (max 5000)");
  else {
    body.entries.forEach((e: any, i: number) => {
      if (!/^iic:[a-z0-9-]+:\d+$/i.test(String(e?.sourceKey || ""))) errors.push(`entries[${i}].sourceKey is not valid`);
      if (!String(e?.company?.name || "").trim()) errors.push(`entries[${i}].company.name is required`);
      if (!["iic", "iic_v2"].includes(String(e?.scores?.lens || ""))) errors.push(`entries[${i}].scores.lens must be iic or iic_v2`);
    });
  }
  return errors.length ? { errors: errors.slice(0, 50) } : { file: body as ImportFile, errors: [] };
}

export interface PlanRow {
  sourceKey: string;
  name: string;
  action: "create" | "update";
  matchedBy: "sourceKey" | "website" | "name" | null;
  companyId: number | null;
  statusChange: string | null;
  fieldsFilled: string[];
  contact: "add" | "exists" | "none";
  scoreDimensions: number;
  consentIiv: boolean;
}

const FILL_FIELDS: [string, string][] = [
  ["description", "description"],
  ["website", "website"],
  ["howItWorks", "how_it_works"],
  ["businessNeed", "business_need"],
  ["businessPotential", "business_potential"],
  ["caseStudy", "case_study"],
  ["yearFounded", "year_founded"],
  ["outsideFundingBand", "capital_raised"],
];

export function runIicImport(sqlite: Database.Database, body: any, mode: "dry-run" | "apply") {
  const { file, errors } = validateImport(body);
  if (!file) return { ok: false as const, errors };
  const comp = file.competition;
  const evaluatorId = `iic-portal:${comp.eventCode}`;
  const batch = crypto.randomBytes(6).toString("hex");
  const now = new Date().toISOString();

  const companies = sqlite.prepare("SELECT * FROM companies").all() as any[];
  const byDomain = new Map<string, any>();
  const byName = new Map<string, any>();
  for (const c of companies) {
    const d = domainOf(c.website);
    if (d && !byDomain.has(d)) byDomain.set(d, c);
    const n = normalizeName(c.name);
    if (n && !byName.has(n)) byName.set(n, c);
  }
  const linkStmt = sqlite.prepare("SELECT company_id FROM iic_import_links WHERE source_key = ?");
  const byId = new Map(companies.map((c) => [c.id, c]));

  const plan: { row: PlanRow; entry: Entry; existing: any | null }[] = [];
  for (const entry of file.entries) {
    let existing: any = null;
    let matchedBy: PlanRow["matchedBy"] = null;
    const link = linkStmt.get(entry.sourceKey) as { company_id: number } | undefined;
    if (link && byId.has(link.company_id)) { existing = byId.get(link.company_id); matchedBy = "sourceKey"; }
    if (!existing) {
      const d = domainOf(entry.company.website);
      if (d && byDomain.has(d)) { existing = byDomain.get(d); matchedBy = "website"; }
    }
    if (!existing) {
      const n = normalizeName(entry.company.name);
      if (n && byName.has(n)) { existing = byName.get(n); matchedBy = "name"; }
    }
    const status = String(entry.company.competitionStatus || "Entrant");
    const newYear = Number(entry.company.competitionYear || comp.year || 0) || null;
    let statusChange: string | null = null;
    if (!existing) statusChange = status;
    else {
      const cur = STATUS_RANK[String(existing.competition_status || "")] || 0;
      const nxt = STATUS_RANK[status] || 0;
      if (nxt > cur || (nxt === cur && (newYear || 0) > (existing.competition_year || 0))) statusChange = status;
    }
    const fieldsFilled = existing
      ? FILL_FIELDS.filter(([src, col]) => entry.company[src] != null && entry.company[src] !== "" && (existing[col] == null || existing[col] === "")).map(([, col]) => col)
      : FILL_FIELDS.filter(([src]) => entry.company[src] != null && entry.company[src] !== "").map(([, col]) => col);
    const email = String(entry.contact?.email || "").trim().toLowerCase();
    let contact: PlanRow["contact"] = "none";
    if (email) {
      const has = existing
        ? sqlite.prepare("SELECT 1 FROM contacts WHERE company_id = ? AND lower(email) = ?").get(existing.id, email)
        : null;
      contact = has ? "exists" : "add";
    }
    const dims = Object.entries(entry.scores.dimensions || {}).filter(([, v]) => typeof v === "number");
    plan.push({
      entry,
      existing,
      row: {
        sourceKey: entry.sourceKey,
        name: String(entry.company.name),
        action: existing ? "update" : "create",
        matchedBy,
        companyId: existing?.id ?? null,
        statusChange,
        fieldsFilled,
        contact,
        scoreDimensions: dims.length,
        consentIiv: !!entry.consent?.iiv,
      },
    });
  }

  const summary = {
    create: plan.filter((p) => p.row.action === "create").length,
    update: plan.filter((p) => p.row.action === "update").length,
    contactsToAdd: plan.filter((p) => p.row.contact === "add").length,
    withoutIivConsent: plan.filter((p) => !p.row.consentIiv).length,
  };

  if (mode === "dry-run") {
    return { ok: true as const, mode, batch: null, competition: { eventCode: comp.eventCode, name: comp.name, year: comp.year }, summary, rows: plan.map((p) => p.row) };
  }

  const insertCompany = sqlite.prepare(`INSERT INTO companies (name, description, website, how_it_works, business_need, business_potential, case_study, year_founded, capital_raised,
    competition_status, competition_year, competition_event, lead_source, notes, created_at, updated_at)
    VALUES (@name, @description, @website, @how_it_works, @business_need, @business_potential, @case_study, @year_founded, @capital_raised,
    @competition_status, @competition_year, @competition_event, @lead_source, @notes, @now, @now)`);
  const insertContact = sqlite.prepare("INSERT INTO contacts (company_id, first_name, last_name, email, title, is_primary) VALUES (?, ?, ?, ?, ?, 0)");
  const delScores = sqlite.prepare("DELETE FROM evaluation_scores WHERE company_id = ? AND lens_type = ? AND evaluator_id = ?");
  const insScore = sqlite.prepare("INSERT INTO evaluation_scores (company_id, lens_type, dimension, score, evaluator_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const upsertLink = sqlite.prepare(`INSERT INTO iic_import_links (source_key, company_id, event_code, event_name, event_year, track, rank_in_track, finalist, winner, consent_iiv, judge_count, total, lens, imported_at, import_batch)
    VALUES (@source_key, @company_id, @event_code, @event_name, @event_year, @track, @rank_in_track, @finalist, @winner, @consent_iiv, @judge_count, @total, @lens, @imported_at, @import_batch)
    ON CONFLICT(source_key) DO UPDATE SET company_id=excluded.company_id, track=excluded.track, rank_in_track=excluded.rank_in_track, finalist=excluded.finalist,
      winner=excluded.winner, consent_iiv=excluded.consent_iiv, judge_count=excluded.judge_count, total=excluded.total, lens=excluded.lens,
      imported_at=excluded.imported_at, import_batch=excluded.import_batch`);
  const hasLeadSource = (sqlite.prepare("PRAGMA table_info(companies)").all() as { name: string }[]).some((c) => c.name === "lead_source");

  const tx = sqlite.transaction(() => {
    for (const p of plan) {
      const e = p.entry;
      const c = e.company;
      let companyId: number;
      if (!p.existing) {
        const info = insertCompany.run({
          name: String(c.name).trim(),
          description: c.description ?? null,
          website: c.website ?? null,
          how_it_works: c.howItWorks ?? null,
          business_need: c.businessNeed ?? null,
          business_potential: c.businessPotential ?? null,
          case_study: c.caseStudy ?? null,
          year_founded: c.yearFounded ?? null,
          capital_raised: c.outsideFundingBand ?? null,
          competition_status: c.competitionStatus ?? "Entrant",
          competition_year: c.competitionYear ?? comp.year ?? null,
          competition_event: c.competitionEvent ?? comp.name ?? null,
          lead_source: hasLeadSource ? `IIC ${comp.name || comp.eventCode}` : null,
          notes: `Imported from IIC ${comp.name || comp.eventCode} (${e.sourceKey}).`,
          now,
        });
        companyId = Number(info.lastInsertRowid);
        p.row.companyId = companyId;
      } else {
        companyId = p.existing.id;
        const sets: string[] = [];
        const vals: any[] = [];
        for (const [src, col] of FILL_FIELDS) {
          if (p.row.fieldsFilled.includes(col)) { sets.push(`${col} = ?`); vals.push(c[src]); }
        }
        if (p.row.statusChange) {
          sets.push("competition_status = ?", "competition_year = ?", "competition_event = ?");
          vals.push(p.row.statusChange, c.competitionYear ?? comp.year ?? null, c.competitionEvent ?? comp.name ?? null);
        }
        if (hasLeadSource && !p.existing.lead_source) { sets.push("lead_source = ?"); vals.push(`IIC ${comp.name || comp.eventCode}`); }
        sets.push("updated_at = ?"); vals.push(now);
        sqlite.prepare(`UPDATE companies SET ${sets.join(", ")} WHERE id = ?`).run(...vals, companyId);
      }
      if (p.row.contact === "add") {
        insertContact.run(companyId, e.contact?.firstName ?? null, e.contact?.lastName ?? null, String(e.contact?.email).trim(), e.contact?.jobTitle ?? null);
      }
      delScores.run(companyId, e.scores.lens, evaluatorId);
      const note = `IIC ${comp.eventCode} average of ${e.scores.judgeCount ?? 0} judge(s)`;
      for (const [dim, v] of Object.entries(e.scores.dimensions || {})) {
        if (typeof v === "number") insScore.run(companyId, e.scores.lens, dim, v, evaluatorId, note, now);
      }
      upsertLink.run({
        source_key: e.sourceKey,
        company_id: companyId,
        event_code: comp.eventCode,
        event_name: comp.name ?? null,
        event_year: comp.year ?? null,
        track: e.competition?.track ?? null,
        rank_in_track: e.competition?.rankInTrack ?? null,
        finalist: e.competition?.finalist ? 1 : 0,
        winner: e.competition?.winner ? 1 : 0,
        consent_iiv: e.consent?.iiv ? 1 : 0,
        judge_count: e.scores.judgeCount ?? null,
        total: e.scores.total ?? null,
        lens: e.scores.lens,
        imported_at: now,
        import_batch: batch,
      });
    }
  });
  tx();
  return { ok: true as const, mode, batch, competition: { eventCode: comp.eventCode, name: comp.name, year: comp.year }, summary, rows: plan.map((p) => p.row) };
}
