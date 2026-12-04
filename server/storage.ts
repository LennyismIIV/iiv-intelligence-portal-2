import {
  type Company, type InsertCompany, companies,
  type Contact, type InsertContact, contacts,
  type IntelligenceEvent, type InsertIntelligenceEvent, intelligenceEvents,
  type Tag, type InsertTag, tags,
  companyTags,
  type EvaluationScore, type InsertEvaluationScore, evaluationScores,
  type LensConfiguration, type InsertLensConfiguration, lensConfigurations,
  type FounderSession, type InsertFounderSession, founderSessions,
  type CompanyInteraction, type InsertCompanyInteraction, companyInteractions,
  type CompanyFile, type InsertCompanyFile, companyFiles,
  type DiligenceResponse, type InsertDiligenceResponse, diligenceResponses,
  type Gate, type InsertGate, gates,
  type DimensionFloor, type InsertDimensionFloor, dimensionFloors,
  type Finding, type InsertFinding, findings,
  FINDING_TERMINAL_STATUSES,
  encodeScorecardArrays,
  decodeScorecardArrays,
  VALUATION_TAPE_CREATE_SQL,
  VALUATION_ASSESSMENT_CREATE_SQL,
  SCORECARD_EVIDENCE_CREATE_SQL,
  SCORECARD_SHIP_CREATE_SQL,
  parseIivVerdict,
  assertIivVerdictWritable,
  collectIivBlockers,
  normalizeStoredVerdict,
  type IivVerdict,
  type IivBlocker,
  type IivDecisionInput,
} from "@shared/schema";
import { createValuationTapeService, type ValuationTape, type CurrentTapeResult } from "./valuationTapeService";
import { createValuationAssessmentService, type ValuationAssessment } from "./valuationAssessmentService";
import { createScorecardEvidenceService } from "./scorecardEvidenceService";
import {
  createSqliteScorecardExportService,
  type ScorecardBinaryExport,
  type ScorecardExportEdition,
  type ScorecardExportFormat,
  type ScorecardExportJson,
} from "./scorecardExportService";
import type { EvidenceRecord, ScorecardQcResult, ScorecardShipResult } from "@shared/scorecardEvidence";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { eq, like, or, and, desc, asc, sql, count, inArray } from "drizzle-orm";

// DB_PATH allows pointing the SQLite file at a persistent disk on Render.
// Default to ./data.db in the working directory for local dev.
const dbPath = process.env.DB_PATH || "data.db";
const dbDir = path.dirname(dbPath);
if (dbDir && dbDir !== "." && !fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}
// On first boot with a fresh persistent disk, seed from bundled data.db if present.
if (!fs.existsSync(dbPath) && fs.existsSync("data.db") && path.resolve(dbPath) !== path.resolve("data.db")) {
  fs.copyFileSync("data.db", dbPath);
  console.log(`[storage] Seeded ${dbPath} from bundled data.db`);
}
export const sqlite = new Database(dbPath);

// One-time safety copy the first time this release boots against an existing database
// (detected by the iic_import_links table not existing yet). Written next to the DB file.
try {
  const hasCompanies = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='companies'").get();
  const hasLinks = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='iic_import_links'").get();
  if (hasCompanies && !hasLinks && path.resolve(dbPath) !== ":memory:") {
    const dir = path.join(path.dirname(path.resolve(dbPath)), "backups");
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `iiv-pre-iic-import-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
    sqlite.pragma("wal_checkpoint(FULL)");
    fs.copyFileSync(dbPath, dest);
    console.log("[storage] Pre-release backup written to the backups folder next to the database");
  }
} catch (err: any) {
  console.error(`[storage] Pre-release backup failed: ${err.message}`);
}

// Base tables (Dec 2026). These used to exist only inside the committed data.db seed.
// data.db is no longer tracked in git, so a fresh database must be able to create them.
// Copied verbatim from the seed's schema; IF NOT EXISTS makes this a no-op on the live DB.
sqlite.exec(`
CREATE TABLE IF NOT EXISTS \`companies\` (
	\`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	\`name\` text NOT NULL,
	\`description\` text,
	\`website\` text,
	\`category\` text,
	\`company_type\` text,
	\`competition_status\` text,
	\`competition_year\` integer,
	\`competition_event\` text,
	\`year_founded\` integer,
	\`employee_count\` integer,
	\`estimated_revenue\` real,
	\`ma_status\` text,
	\`capital_raised\` text,
	\`estimated_valuation\` real,
	\`gen2_relationship\` text,
	\`current_status\` text,
	\`notes\` text,
	\`how_it_works\` text,
	\`business_need\` text,
	\`business_potential\` text,
	\`case_study\` text,
	\`workflow_primary\` text,
	\`workflow_secondary\` text,
	\`data_modalities\` text,
	\`ai_primary\` text,
	\`ai_secondary\` text,
	\`business_model\` text,
	\`revenue_stage\` text,
	\`jtbd_primary\` text,
	\`jtbd_secondary\` text,
	\`buyer_primary\` text,
	\`markets_served\` text,
	\`key_customers\` text,
	\`technology_stack\` text,
	\`created_at\` text DEFAULT CURRENT_TIMESTAMP,
	\`updated_at\` text DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS \`company_tags\` (
	\`company_id\` integer,
	\`tag_id\` integer,
	FOREIGN KEY (\`company_id\`) REFERENCES \`companies\`(\`id\`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (\`tag_id\`) REFERENCES \`tags\`(\`id\`) ON UPDATE no action ON DELETE no action
);
CREATE TABLE IF NOT EXISTS \`contacts\` (
	\`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	\`company_id\` integer NOT NULL,
	\`first_name\` text,
	\`last_name\` text,
	\`email\` text,
	\`title\` text,
	\`linkedin_url\` text,
	\`phone\` text,
	\`is_primary\` integer DEFAULT 0,
	FOREIGN KEY (\`company_id\`) REFERENCES \`companies\`(\`id\`) ON UPDATE no action ON DELETE no action
);
CREATE TABLE IF NOT EXISTS \`intelligence_events\` (
	\`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	\`company_id\` integer NOT NULL,
	\`event_type\` text NOT NULL,
	\`title\` text NOT NULL,
	\`summary\` text,
	\`source_url\` text,
	\`source_date\` text,
	\`created_at\` text DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (\`company_id\`) REFERENCES \`companies\`(\`id\`) ON UPDATE no action ON DELETE no action
);
CREATE TABLE IF NOT EXISTS \`tags\` (
	\`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	\`name\` text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS \`tags_name_unique\` ON \`tags\` (\`name\`);
`);

// IIC competition import links (Dec 2026): one row per imported IIC entry, keyed by the
// export's stable sourceKey. A company can have several (one per event).
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS iic_import_links (
    source_key TEXT PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    event_code TEXT NOT NULL,
    event_name TEXT,
    event_year INTEGER,
    track TEXT,
    rank_in_track INTEGER,
    finalist INTEGER DEFAULT 0,
    winner INTEGER DEFAULT 0,
    consent_iiv INTEGER DEFAULT 0,
    judge_count INTEGER,
    total REAL,
    lens TEXT,
    imported_at TEXT NOT NULL,
    import_batch TEXT
  );
  CREATE INDEX IF NOT EXISTS iic_import_links_company ON iic_import_links(company_id);
`);

// Ensure required tables exist (idempotent). Safety net for fresh deploys
// or older databases that pre-date the evaluation lenses schema.
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS evaluation_scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    lens_type TEXT NOT NULL,
    dimension TEXT NOT NULL,
    score REAL NOT NULL,
    evaluator_id TEXT,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS lens_configurations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lens_type TEXT NOT NULL,
    custom_weights TEXT,
    is_default INTEGER DEFAULT 0,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS founder_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    evaluator_id TEXT NOT NULL,
    architecture TEXT,
    stage TEXT,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS founder_sessions_company_evaluator_idx
    ON founder_sessions(company_id, evaluator_id);
  CREATE TABLE IF NOT EXISTS company_interactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    date TEXT NOT NULL,
    type TEXT NOT NULL,
    notes TEXT,
    transcript_url TEXT,
    created_by TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS company_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    file_name TEXT NOT NULL,
    drive_file_id TEXT NOT NULL,
    drive_url TEXT NOT NULL,
    mime_type TEXT,
    uploaded_by TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS diligence_responses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    version INTEGER NOT NULL DEFAULT 1,
    responses TEXT NOT NULL,
    filled_by TEXT,
    is_external INTEGER DEFAULT 0,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS diligence_responses_company_version_idx
    ON diligence_responses(company_id, version DESC);

  -- Phase 2: Decision Layer
  CREATE TABLE IF NOT EXISTS gates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    gate_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    trigger_event TEXT,
    last_evaluated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    evaluator TEXT,
    re_evaluation_triggers TEXT,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS gates_company_gate_idx
    ON gates(company_id, gate_id);

  CREATE TABLE IF NOT EXISTS dimension_floors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    lens_type TEXT NOT NULL,
    dimension TEXT NOT NULL,
    capped_at REAL NOT NULL,
    reason TEXT NOT NULL,
    evidence_ref TEXT,
    created_by TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS dimension_floors_company_lens_dim_idx
    ON dimension_floors(company_id, lens_type, dimension);

  CREATE TABLE IF NOT EXISTS findings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    finding_text TEXT NOT NULL,
    source_doc TEXT,
    date_raised TEXT DEFAULT CURRENT_TIMESTAMP,
    status TEXT NOT NULL DEFAULT 'unverified-owner-assigned',
    severity TEXT NOT NULL DEFAULT 'medium',
    owner TEXT,
    deadline TEXT,
    resolution_note TEXT,
    raised_by TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS findings_company_status_idx
    ON findings(company_id, status);
  CREATE INDEX IF NOT EXISTS findings_status_severity_idx
    ON findings(status, severity);
`);

// P3.2 — ValuationTape (dated comps tape). Independent of companies SoR.
sqlite.exec(VALUATION_TAPE_CREATE_SQL);

// P3.3 — ValuationAssessment linked to Firm + required tape.
sqlite.exec(VALUATION_ASSESSMENT_CREATE_SQL);

// P3.4 — Evidence grade + confidence attached to Firm / assessment claims.
sqlite.exec(SCORECARD_EVIDENCE_CREATE_SQL);

// P3.8 — persist ship metadata + Leonard hour log.
sqlite.exec(SCORECARD_SHIP_CREATE_SQL);

// Add Phase 1 CRM columns to existing companies table (idempotent).
// SQLite doesn't support IF NOT EXISTS on ADD COLUMN, so check first.
try {
  const cols = sqlite.prepare("PRAGMA table_info(companies)").all() as Array<{ name: string }>;
  const has = (n: string) => cols.some(c => c.name === n);
  if (!has("lead_source")) sqlite.exec("ALTER TABLE companies ADD COLUMN lead_source TEXT");
  if (!has("pipeline_status")) sqlite.exec("ALTER TABLE companies ADD COLUMN pipeline_status TEXT DEFAULT 'sourced'");
  // Phase 2 — structured financials for the Valuation lens.
  if (!has("arr_usd")) sqlite.exec("ALTER TABLE companies ADD COLUMN arr_usd REAL");
  if (!has("ebitda_usd")) sqlite.exec("ALTER TABLE companies ADD COLUMN ebitda_usd REAL");
  if (!has("revenue_growth_pct")) sqlite.exec("ALTER TABLE companies ADD COLUMN revenue_growth_pct REAL");
  if (!has("fcf_margin_pct")) sqlite.exec("ALTER TABLE companies ADD COLUMN fcf_margin_pct REAL");
  if (!has("funding_stage")) sqlite.exec("ALTER TABLE companies ADD COLUMN funding_stage TEXT");
  if (!has("financials_as_of")) sqlite.exec("ALTER TABLE companies ADD COLUMN financials_as_of TEXT");
  // P3.1 — Scorecard-minimal Firm fields on existing companies SoR.
  if (!has("map_a_x")) sqlite.exec("ALTER TABLE companies ADD COLUMN map_a_x REAL");
  if (!has("map_a_y")) sqlite.exec("ALTER TABLE companies ADD COLUMN map_a_y REAL");
  if (!has("strategic_posture")) sqlite.exec("ALTER TABLE companies ADD COLUMN strategic_posture TEXT");
  if (!has("valuation_category")) sqlite.exec("ALTER TABLE companies ADD COLUMN valuation_category TEXT");
  if (!has("human_data_supply_category")) sqlite.exec("ALTER TABLE companies ADD COLUMN human_data_supply_category TEXT");
  if (!has("platform_stage")) sqlite.exec("ALTER TABLE companies ADD COLUMN platform_stage TEXT");
  if (!has("vc_control_layers")) sqlite.exec("ALTER TABLE companies ADD COLUMN vc_control_layers TEXT");
  if (!has("brand_tags")) sqlite.exec("ALTER TABLE companies ADD COLUMN brand_tags TEXT");
  if (!has("iiv_verdict")) sqlite.exec("ALTER TABLE companies ADD COLUMN iiv_verdict TEXT DEFAULT 'PENDING'");
} catch (e) {
  console.error("[storage] Failed to add CRM/financial/scorecard columns:", e);
}

// One-time data migration: legacy pipelineStatus values from Phase 1 ("diligence")
// must map to the canonical Phase 2 enum value ("in_diligence"). Idempotent.
try {
  const result = sqlite
    .prepare("UPDATE companies SET pipeline_status = 'in_diligence' WHERE pipeline_status = 'diligence'")
    .run();
  if (result.changes > 0) {
    console.log(`[storage] Migrated ${result.changes} pipeline_status row(s): 'diligence' -> 'in_diligence'`);
  }
} catch (e) {
  console.error("[storage] pipeline_status migration failed:", e);
}

// P3.1 — map existing gen2_relationship onto brand_tags.gen2_client when
// brand_tags is still unset. Idempotent: only fills NULL/empty brand_tags.
try {
  const result = sqlite
    .prepare(`
      UPDATE companies
      SET brand_tags = '["gen2_client"]'
      WHERE (brand_tags IS NULL OR brand_tags = '' OR brand_tags = '[]')
        AND gen2_relationship IS NOT NULL
        AND TRIM(gen2_relationship) != ''
    `)
    .run();
  if (result.changes > 0) {
    console.log(`[storage] Mapped gen2_relationship -> brand_tags.gen2_client on ${result.changes} company row(s)`);
  }
} catch (e) {
  console.error("[storage] brand_tags gen2 mapping failed:", e);
}

sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite);
export const valuationTapeService = createValuationTapeService(sqlite);
export const valuationAssessmentService = createValuationAssessmentService(sqlite, valuationTapeService);
export const scorecardEvidenceService = createScorecardEvidenceService(sqlite);
export const scorecardExportService = createSqliteScorecardExportService(sqlite, {
  evidence: scorecardEvidenceService,
  getLatestAssessment: (firmId) => valuationAssessmentService.getLatest(firmId),
  getCurrentApprovedTape: () => valuationTapeService.getCurrentApprovedTape(),
});

function decodeCompany<T extends Record<string, unknown> | undefined>(row: T): T {
  if (!row) return row;
  return decodeScorecardArrays(row) as T;
}

function encodeCompanyWrite<T extends Record<string, unknown>>(data: T): T {
  return encodeScorecardArrays(data);
}

export interface IStorage {
  // Companies
  getCompanies(filters?: any): Promise<{ companies: Company[]; total: number }>;
  getCompany(id: number): Promise<Company | undefined>;
  createCompany(company: InsertCompany): Promise<Company>;
  updateCompany(id: number, data: Partial<InsertCompany>): Promise<Company | undefined>;
  deleteCompany(id: number): Promise<void>;

  // Contacts
  getContacts(companyId: number): Promise<Contact[]>;
  createContact(contact: InsertContact): Promise<Contact>;

  // Intelligence Events
  getEvents(companyId: number): Promise<IntelligenceEvent[]>;
  createEvent(event: InsertIntelligenceEvent): Promise<IntelligenceEvent>;

  // Tags
  getTags(): Promise<Tag[]>;
  addTagToCompany(companyId: number, tagName: string): Promise<void>;

  // Stats
  getStats(): Promise<any>;

  // Filters
  getFilterValues(): Promise<any>;

  // Search
  searchCompanies(query: string): Promise<Company[]>;

  // Compare
  getCompaniesByIds(ids: number[]): Promise<Company[]>;

  // Seeding
  getCompanyCount(): Promise<number>;
  seedCompany(company: InsertCompany): Promise<Company>;

  // Evaluation Lenses (Phase 1+)
  getEvaluationScores(companyId: number, lensType?: string): Promise<EvaluationScore[]>;
  createEvaluationScore(score: InsertEvaluationScore): Promise<EvaluationScore>;
  upsertEvaluationScore(score: InsertEvaluationScore): Promise<EvaluationScore>;
  getLensConfiguration(lensType: string): Promise<LensConfiguration | undefined>;
  saveLensConfiguration(config: InsertLensConfiguration): Promise<LensConfiguration>;
  getEvaluationLeaderboard(lensType: string): Promise<any>;
  getEvaluationSummary(): Promise<any>;

  // Founder lens session metadata (architecture/stage tags per judge per company)
  getFounderSession(companyId: number, evaluatorId: string): Promise<FounderSession | undefined>;
  upsertFounderSession(session: InsertFounderSession): Promise<FounderSession>;

  // Phase 1 CRM
  getCompanyInteractions(companyId: number): Promise<CompanyInteraction[]>;
  createCompanyInteraction(interaction: InsertCompanyInteraction): Promise<CompanyInteraction>;
  getCompanyFiles(companyId: number): Promise<CompanyFile[]>;
  createCompanyFile(file: InsertCompanyFile): Promise<CompanyFile>;

  // Phase 2 Diligence (append-only versioned log)
  getDiligenceResponses(companyId: number): Promise<DiligenceResponse[]>;
  getLatestDiligenceResponse(companyId: number): Promise<DiligenceResponse | undefined>;
  createDiligenceResponse(payload: InsertDiligenceResponse): Promise<DiligenceResponse>;
  getDistinctLeadSources(): Promise<string[]>;

  // Phase 2 Decision Layer
  getGates(companyId: number): Promise<Gate[]>;
  upsertGate(gate: InsertGate): Promise<Gate>;
  getDimensionFloors(companyId: number, lensType?: string): Promise<DimensionFloor[]>;
  upsertDimensionFloor(floor: InsertDimensionFloor): Promise<DimensionFloor>;
  deleteDimensionFloor(id: number): Promise<void>;
  getFindings(companyId: number): Promise<Finding[]>;
  getAllOpenFindings(): Promise<Array<Finding & { companyName: string }>>;
  createFinding(finding: InsertFinding): Promise<Finding>;
  updateFinding(id: number, data: Partial<InsertFinding>): Promise<Finding | undefined>;
  deleteFinding(id: number): Promise<void>;
  getCompanyDecisionSummary(companyId: number): Promise<{
    gates: Gate[];
    openFindingsBySeverity: Record<string, number>;
    openFindingsCount: number;
    criticalOrHighBlockers: number;
    dimensionFloors: DimensionFloor[];
    canWriteInvestVerdict: boolean;
    blockingReasons: string[];
    iivVerdict: IivVerdict;
    iivBlockers: IivBlocker[];
    iivGaps: IivBlocker[];
  }>;
  setIivVerdict(companyId: number, verdict: unknown): Promise<{
    iivVerdict: IivVerdict;
    canWriteInvestVerdict: boolean;
    blockers: IivBlocker[];
  }>;

  // P3.2 ValuationTape
  listValuationTapes(status?: string): Promise<ValuationTape[]>;
  getValuationTape(tapeId: string): Promise<ValuationTape | undefined>;
  createValuationTapeDraft(body: Record<string, unknown>): Promise<ValuationTape>;
  updateValuationTapeDraft(tapeId: string, body: Record<string, unknown>): Promise<ValuationTape>;
  approveValuationTape(tapeId: string, body: Record<string, unknown>): Promise<ValuationTape>;
  getCurrentApprovedTape(opts?: { tapeId?: string; override?: boolean; now?: string }): Promise<CurrentTapeResult>;

  // P3.3 ValuationAssessment
  listValuationAssessments(firmId: number): Promise<ValuationAssessment[]>;
  getValuationAssessment(id: number): Promise<ValuationAssessment | undefined>;
  getLatestValuationAssessment(firmId: number): Promise<ValuationAssessment | null>;
  createValuationAssessment(firmId: number, body: Record<string, unknown>): Promise<ValuationAssessment>;
  updateValuationAssessment(id: number, body: Record<string, unknown>): Promise<ValuationAssessment>;
  deleteValuationAssessment(id: number): Promise<void>;

  // P3.4 Scorecard Evidence
  listScorecardEvidence(companyId: number): Promise<EvidenceRecord[]>;
  upsertScorecardEvidence(companyId: number, body: Record<string, unknown>): Promise<EvidenceRecord>;
  upsertScorecardEvidenceBatch(companyId: number, items: unknown): Promise<EvidenceRecord[]>;
  getScorecardQc(companyId: number): Promise<ScorecardQcResult>;
  exportScorecard(companyId: number): Promise<{
    qc: ScorecardQcResult;
    evidence: EvidenceRecord[];
    exportedAt: string;
    format: "iiv-scorecard-evidence-v1";
  }>;
  shipScorecard(companyId: number, body?: Record<string, unknown>): Promise<ScorecardShipResult>;
  assertScorecardExportAllowed(companyId: number, pathway: "export" | "ship"): Promise<ScorecardQcResult>;
  exportGen2Scorecard(
    companyId: number,
    opts?: { format?: ScorecardExportFormat; draft?: boolean; edition?: ScorecardExportEdition },
  ): Promise<ScorecardExportJson | ScorecardBinaryExport>;
}

export class DatabaseStorage implements IStorage {
  async getCompanies(filters?: any): Promise<{ companies: Company[]; total: number }> {
    let query = db.select().from(companies);
    const conditions: any[] = [];

    if (filters?.search) {
      const s = `%${filters.search}%`;
      conditions.push(
        or(
          like(companies.name, s),
          like(companies.description, s),
          like(companies.category, s)
        )
      );
    }
    if (filters?.year) {
      conditions.push(eq(companies.competitionYear, parseInt(filters.year)));
    }
    if (filters?.status) {
      conditions.push(like(companies.competitionStatus, filters.status));
    }
    if (filters?.maStatus) {
      conditions.push(like(companies.maStatus, `%${filters.maStatus}%`));
    }
    if (filters?.category) {
      conditions.push(eq(companies.category, filters.category));
    }
    if (filters?.workflow) {
      conditions.push(like(companies.workflowPrimary, `%${filters.workflow}%`));
    }
    if (filters?.aiRole) {
      conditions.push(like(companies.aiPrimary, `%${filters.aiRole}%`));
    }
    if (filters?.dataModality) {
      conditions.push(like(companies.dataModalities, `%${filters.dataModality}%`));
    }
    if (filters?.businessModel) {
      conditions.push(like(companies.businessModel, `%${filters.businessModel}%`));
    }

    // Build where clause
    let whereClause: any = undefined;
    if (conditions.length === 1) {
      whereClause = conditions[0];
    } else if (conditions.length > 1) {
      // AND all conditions
      whereClause = conditions[0];
      for (let i = 1; i < conditions.length; i++) {
        whereClause = sql`${whereClause} AND ${conditions[i]}`;
      }
    }

    // Get total count
    const countQuery = db.select({ count: count() }).from(companies);
    let totalResult;
    if (whereClause) {
      totalResult = countQuery.where(whereClause).get();
    } else {
      totalResult = countQuery.get();
    }
    const total = totalResult?.count || 0;

    // Build full query with sorting and pagination
    let fullQuery;
    if (whereClause) {
      fullQuery = db.select().from(companies).where(whereClause);
    } else {
      fullQuery = db.select().from(companies);
    }

    // Sorting
    const sortField = filters?.sort || 'name';
    const sortOrder = filters?.order === 'desc' ? desc : asc;
    switch (sortField) {
      case 'year':
        fullQuery = fullQuery.orderBy(sortOrder(companies.competitionYear));
        break;
      case 'revenue':
        fullQuery = fullQuery.orderBy(sortOrder(companies.estimatedRevenue));
        break;
      case 'employees':
        fullQuery = fullQuery.orderBy(sortOrder(companies.employeeCount));
        break;
      default:
        fullQuery = fullQuery.orderBy(sortOrder(companies.name));
    }

    // Pagination
    const page = parseInt(filters?.page || '1');
    const limit = parseInt(filters?.limit || '20');
    const offset = (page - 1) * limit;
    fullQuery = fullQuery.limit(limit).offset(offset);

    const result = fullQuery.all();
    return { companies: result.map((row) => decodeCompany(row)), total };
  }

  async getCompany(id: number): Promise<Company | undefined> {
    const row = db.select().from(companies).where(eq(companies.id, id)).get();
    return decodeCompany(row);
  }

  async createCompany(company: InsertCompany): Promise<Company> {
    const row = db.insert(companies).values(encodeCompanyWrite(company as Record<string, unknown>) as any).returning().get();
    return decodeCompany(row);
  }

  async updateCompany(id: number, data: Partial<InsertCompany>): Promise<Company | undefined> {
    const row = db.update(companies).set({
      ...encodeCompanyWrite(data as Record<string, unknown>),
      updatedAt: new Date().toISOString(),
    } as any).where(eq(companies.id, id)).returning().get();
    return decodeCompany(row);
  }

  async deleteCompany(id: number): Promise<void> {
    db.delete(contacts).where(eq(contacts.companyId, id)).run();
    db.delete(intelligenceEvents).where(eq(intelligenceEvents.companyId, id)).run();
    sqlite.prepare("DELETE FROM scorecard_evidence WHERE company_id = ?").run(id);
    sqlite.prepare("DELETE FROM valuation_assessments WHERE firm_id = ?").run(id);
    db.delete(companies).where(eq(companies.id, id)).run();
  }

  async getContacts(companyId: number): Promise<Contact[]> {
    return db.select().from(contacts).where(eq(contacts.companyId, companyId)).all();
  }

  async createContact(contact: InsertContact): Promise<Contact> {
    return db.insert(contacts).values(contact).returning().get();
  }

  async getEvents(companyId: number): Promise<IntelligenceEvent[]> {
    return db.select().from(intelligenceEvents).where(eq(intelligenceEvents.companyId, companyId)).orderBy(desc(intelligenceEvents.createdAt)).all();
  }

  async createEvent(event: InsertIntelligenceEvent): Promise<IntelligenceEvent> {
    return db.insert(intelligenceEvents).values(event).returning().get();
  }

  async getTags(): Promise<Tag[]> {
    return db.select().from(tags).all();
  }

  async addTagToCompany(companyId: number, tagName: string): Promise<void> {
    let tag = db.select().from(tags).where(eq(tags.name, tagName)).get();
    if (!tag) {
      tag = db.insert(tags).values({ name: tagName }).returning().get();
    }
    db.insert(companyTags).values({ companyId, tagId: tag.id }).run();
  }

  async getStats(): Promise<any> {
    const totalCompanies = db.select({ count: count() }).from(companies).get()?.count || 0;

    const byYear = db.select({
      year: companies.competitionYear,
      count: count(),
    }).from(companies).groupBy(companies.competitionYear).orderBy(asc(companies.competitionYear)).all();

    const byStatus = db.select({
      status: companies.competitionStatus,
      count: count(),
    }).from(companies).groupBy(companies.competitionStatus).all();

    const byCategory = db.select({
      category: companies.category,
      count: count(),
    }).from(companies).groupBy(companies.category).all();

    const byMaStatus = db.select({
      maStatus: companies.maStatus,
      count: count(),
    }).from(companies).groupBy(companies.maStatus).all();

    const byWorkflow = db.select({
      workflow: companies.workflowPrimary,
      count: count(),
    }).from(companies).groupBy(companies.workflowPrimary).all();

    // Calculate aggregate stats
    const winners = db.select({ count: count() }).from(companies)
      .where(eq(companies.competitionStatus, 'Winner')).get()?.count || 0;

    const withFunding = db.select({ count: count() }).from(companies)
      .where(sql`${companies.capitalRaised} IS NOT NULL AND ${companies.capitalRaised} != ''`).get()?.count || 0;

    const totalRevenue = db.select({ total: sql<number>`SUM(${companies.estimatedRevenue})` })
      .from(companies).get()?.total || 0;

    const activeCompanies = db.select({ count: count() }).from(companies)
      .where(sql`${companies.maStatus} NOT LIKE '%defunct%' AND ${companies.maStatus} NOT LIKE '%out of business%' AND ${companies.maStatus} NOT LIKE '%no longer%'`).get()?.count || 0;

    return {
      totalCompanies,
      winners,
      activeCompanies,
      totalRevenue,
      withFunding,
      byYear: byYear.filter(y => y.year !== null),
      byStatus: byStatus.filter(s => s.status !== null),
      byCategory: byCategory.filter(c => c.category !== null),
      byMaStatus: byMaStatus.filter(m => m.maStatus !== null),
      byWorkflow: byWorkflow.filter(w => w.workflow !== null),
    };
  }

  async getFilterValues(): Promise<any> {
    const years = db.selectDistinct({ value: companies.competitionYear }).from(companies).where(sql`${companies.competitionYear} IS NOT NULL`).orderBy(asc(companies.competitionYear)).all();
    const statuses = db.selectDistinct({ value: companies.competitionStatus }).from(companies).where(sql`${companies.competitionStatus} IS NOT NULL`).all();
    const categories = db.selectDistinct({ value: companies.category }).from(companies).where(sql`${companies.category} IS NOT NULL`).all();
    const maStatuses = db.selectDistinct({ value: companies.maStatus }).from(companies).where(sql`${companies.maStatus} IS NOT NULL`).all();
    const companyTypes = db.selectDistinct({ value: companies.companyType }).from(companies).where(sql`${companies.companyType} IS NOT NULL`).all();
    const workflows = db.selectDistinct({ value: companies.workflowPrimary }).from(companies).where(sql`${companies.workflowPrimary} IS NOT NULL`).all();
    const aiRoles = db.selectDistinct({ value: companies.aiPrimary }).from(companies).where(sql`${companies.aiPrimary} IS NOT NULL`).all();
    const dataModalities = db.selectDistinct({ value: companies.dataModalities }).from(companies).where(sql`${companies.dataModalities} IS NOT NULL`).all();
    const businessModels = db.selectDistinct({ value: companies.businessModel }).from(companies).where(sql`${companies.businessModel} IS NOT NULL`).all();

    return {
      years: years.map(y => y.value),
      statuses: statuses.map(s => s.value),
      categories: categories.map(c => c.value),
      maStatuses: maStatuses.map(m => m.value),
      companyTypes: companyTypes.map(t => t.value),
      workflows: workflows.map(w => w.value),
      aiRoles: aiRoles.map(a => a.value),
      dataModalities: dataModalities.map(d => d.value),
      businessModels: businessModels.map(b => b.value),
    };
  }

  async searchCompanies(query: string): Promise<Company[]> {
    const s = `%${query}%`;
    return db.select().from(companies).where(
      or(
        like(companies.name, s),
        like(companies.description, s),
        like(companies.category, s),
        like(companies.companyType, s),
        like(companies.workflowPrimary, s),
        like(companies.aiPrimary, s),
        like(companies.dataModalities, s),
        like(companies.businessModel, s),
        like(companies.notes, s),
        like(companies.currentStatus, s),
        like(companies.maStatus, s),
        like(companies.howItWorks, s),
        like(companies.businessNeed, s),
        like(companies.buyerPrimary, s),
        like(companies.jtbdPrimary, s),
      )
    ).limit(50).all().map((row) => decodeCompany(row));
  }

  async getCompaniesByIds(ids: number[]): Promise<Company[]> {
    if (ids.length === 0) return [];
    return db.select().from(companies).where(inArray(companies.id, ids)).all().map((row) => decodeCompany(row));
  }

  async getCompanyCount(): Promise<number> {
    return db.select({ count: count() }).from(companies).get()?.count || 0;
  }

  async seedCompany(company: InsertCompany): Promise<Company> {
    const row = db.insert(companies).values(encodeCompanyWrite(company as Record<string, unknown>) as any).returning().get();
    return decodeCompany(row);
  }

  // Evaluation Lenses (Phase 1+)
  async getEvaluationScores(companyId: number, lensType?: string): Promise<EvaluationScore[]> {
    let query = db.select().from(evaluationScores).where(eq(evaluationScores.companyId, companyId));
    if (lensType) {
      query = query.where(eq(evaluationScores.lensType, lensType));
    }
    return query.orderBy(desc(evaluationScores.createdAt)).all();
  }

  async createEvaluationScore(score: InsertEvaluationScore): Promise<EvaluationScore> {
    return db.insert(evaluationScores).values(score).returning().get();
  }

  // Upsert: replaces any row matching (companyId, lensType, dimension, evaluatorId).
  // Falls back to plain insert when evaluatorId is null (legacy behavior).
  async upsertEvaluationScore(score: InsertEvaluationScore): Promise<EvaluationScore> {
    if (!score.evaluatorId) {
      return db.insert(evaluationScores).values(score).returning().get();
    }
    db.delete(evaluationScores).where(
      and(
        eq(evaluationScores.companyId, score.companyId),
        eq(evaluationScores.lensType, score.lensType),
        eq(evaluationScores.dimension, score.dimension),
        eq(evaluationScores.evaluatorId, score.evaluatorId),
      )!,
    ).run();
    return db.insert(evaluationScores).values(score).returning().get();
  }

  async getFounderSession(companyId: number, evaluatorId: string): Promise<FounderSession | undefined> {
    return db.select().from(founderSessions)
      .where(and(eq(founderSessions.companyId, companyId), eq(founderSessions.evaluatorId, evaluatorId)))
      .get();
  }

  async upsertFounderSession(session: InsertFounderSession): Promise<FounderSession> {
    const existing = await this.getFounderSession(session.companyId, session.evaluatorId);
    if (existing) {
      return db.update(founderSessions)
        .set({
          architecture: session.architecture ?? null,
          stage: session.stage ?? null,
          updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(founderSessions.id, existing.id))
        .returning().get();
    }
    return db.insert(founderSessions).values(session).returning().get();
  }

  async getLensConfiguration(lensType: string): Promise<LensConfiguration | undefined> {
    return db.select().from(lensConfigurations)
      .where(eq(lensConfigurations.lensType, lensType))
      .get();
  }

  async saveLensConfiguration(config: InsertLensConfiguration): Promise<LensConfiguration> {
    const existing = await this.getLensConfiguration(config.lensType);
    if (existing) {
      return db.update(lensConfigurations)
        .set({ customWeights: config.customWeights, updatedAt: sql`CURRENT_TIMESTAMP` })
        .where(eq(lensConfigurations.lensType, config.lensType))
        .returning().get();
    }
    return db.insert(lensConfigurations).values(config).returning().get();
  }

  async getEvaluationLeaderboard(lensType: string): Promise<any> {
    // For each company that has scores in this lens, get the latest score per dimension and aggregate
    const allScores = db.select().from(evaluationScores)
      .where(eq(evaluationScores.lensType, lensType))
      .orderBy(desc(evaluationScores.createdAt))
      .all();

    // Group by company, then by dimension - take only the latest score per dimension
    const byCompany = new Map<number, Map<string, EvaluationScore>>();
    for (const s of allScores) {
      if (!byCompany.has(s.companyId)) byCompany.set(s.companyId, new Map());
      const dimMap = byCompany.get(s.companyId)!;
      if (!dimMap.has(s.dimension)) dimMap.set(s.dimension, s); // first hit = latest due to desc order
    }

    const companyIds = Array.from(byCompany.keys());
    if (companyIds.length === 0) return { lensType, entries: [] };

    const companyRecords = db.select().from(companies)
      .where(inArray(companies.id, companyIds))
      .all();
    const companyMap = new Map(companyRecords.map(c => [c.id, c]));

    const entries = companyIds.map(cid => {
      const c = companyMap.get(cid);
      const dimMap = byCompany.get(cid)!;
      const dimensions = Array.from(dimMap.values()).map(s => ({
        dimension: s.dimension,
        score: s.score,
        notes: s.notes,
        evaluatorId: s.evaluatorId,
        updatedAt: s.createdAt,
      }));
      const totalScore = dimensions.reduce((sum, d) => sum + d.score, 0);
      const dimensionCount = dimensions.length;
      const lastUpdated = dimensions.reduce((latest, d) => {
        return (d.updatedAt && (!latest || d.updatedAt > latest)) ? d.updatedAt : latest;
      }, null as string | null);
      return {
        companyId: cid,
        companyName: c?.name || "Unknown",
        category: c?.category || null,
        competitionStatus: c?.competitionStatus || null,
        competitionYear: c?.competitionYear || null,
        companyType: c?.companyType || null,
        totalScore,
        dimensionCount,
        dimensions,
        lastUpdated,
      };
    });

    // Sort by total score descending
    entries.sort((a, b) => b.totalScore - a.totalScore);
    return { lensType, entries };
  }

  async getEvaluationSummary(): Promise<any> {
    const allScores = db.select().from(evaluationScores).all();
    const byLens = new Map<string, { companies: Set<number>; scoreCount: number; sumScore: number }>();
    const evaluatedCompanies = new Set<number>();

    for (const s of allScores) {
      evaluatedCompanies.add(s.companyId);
      if (!byLens.has(s.lensType)) {
        byLens.set(s.lensType, { companies: new Set(), scoreCount: 0, sumScore: 0 });
      }
      const entry = byLens.get(s.lensType)!;
      entry.companies.add(s.companyId);
      entry.scoreCount++;
      entry.sumScore += s.score;
    }

    const totalCompanies = db.select({ c: count() }).from(companies).get()?.c || 0;

    const lensSummary = Array.from(byLens.entries()).map(([lensType, data]) => ({
      lensType,
      companiesEvaluated: data.companies.size,
      totalScores: data.scoreCount,
      averageScore: data.scoreCount > 0 ? data.sumScore / data.scoreCount : 0,
    }));

    return {
      totalCompanies,
      evaluatedCompanies: evaluatedCompanies.size,
      coveragePercent: totalCompanies > 0 ? Math.round((evaluatedCompanies.size / totalCompanies) * 100) : 0,
      totalScoresRecorded: allScores.length,
      byLens: lensSummary,
    };
  }

  // ===== Phase 1 CRM =====
  async getCompanyInteractions(companyId: number): Promise<CompanyInteraction[]> {
    return db.select().from(companyInteractions)
      .where(eq(companyInteractions.companyId, companyId))
      .orderBy(desc(companyInteractions.date))
      .all();
  }

  async createCompanyInteraction(interaction: InsertCompanyInteraction): Promise<CompanyInteraction> {
    return db.insert(companyInteractions).values(interaction).returning().get();
  }

  async getCompanyFiles(companyId: number): Promise<CompanyFile[]> {
    return db.select().from(companyFiles)
      .where(eq(companyFiles.companyId, companyId))
      .orderBy(desc(companyFiles.createdAt))
      .all();
  }

  async createCompanyFile(file: InsertCompanyFile): Promise<CompanyFile> {
    return db.insert(companyFiles).values(file).returning().get();
  }

  // ===== Phase 2 Diligence =====
  async getDiligenceResponses(companyId: number): Promise<DiligenceResponse[]> {
    return db.select().from(diligenceResponses)
      .where(eq(diligenceResponses.companyId, companyId))
      .orderBy(desc(diligenceResponses.version))
      .all();
  }

  async getLatestDiligenceResponse(companyId: number): Promise<DiligenceResponse | undefined> {
    return db.select().from(diligenceResponses)
      .where(eq(diligenceResponses.companyId, companyId))
      .orderBy(desc(diligenceResponses.version))
      .limit(1)
      .get();
  }

  async createDiligenceResponse(payload: InsertDiligenceResponse): Promise<DiligenceResponse> {
    return db.insert(diligenceResponses).values(payload).returning().get();
  }

  // ===== Phase 2 Decision Layer =====
  async getGates(companyId: number): Promise<Gate[]> {
    return db.select().from(gates)
      .where(eq(gates.companyId, companyId))
      .orderBy(asc(gates.gateId))
      .all();
  }

  async upsertGate(gate: InsertGate): Promise<Gate> {
    const existing = db.select().from(gates)
      .where(and(eq(gates.companyId, gate.companyId), eq(gates.gateId, gate.gateId))!)
      .get();
    if (existing) {
      return db.update(gates)
        .set({
          status: gate.status,
          triggerEvent: gate.triggerEvent ?? null,
          evaluator: gate.evaluator ?? null,
          reEvaluationTriggers: gate.reEvaluationTriggers ?? null,
          notes: gate.notes ?? null,
          lastEvaluatedAt: sql`CURRENT_TIMESTAMP`,
          updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(gates.id, existing.id))
        .returning().get();
    }
    return db.insert(gates).values(gate).returning().get();
  }

  async getDimensionFloors(companyId: number, lensType?: string): Promise<DimensionFloor[]> {
    let query = db.select().from(dimensionFloors)
      .where(eq(dimensionFloors.companyId, companyId));
    const rows = query.all();
    if (lensType) return rows.filter(r => r.lensType === lensType);
    return rows;
  }

  async upsertDimensionFloor(floor: InsertDimensionFloor): Promise<DimensionFloor> {
    const existing = db.select().from(dimensionFloors)
      .where(and(
        eq(dimensionFloors.companyId, floor.companyId),
        eq(dimensionFloors.lensType, floor.lensType),
        eq(dimensionFloors.dimension, floor.dimension),
      )!)
      .get();
    if (existing) {
      return db.update(dimensionFloors)
        .set({
          cappedAt: floor.cappedAt,
          reason: floor.reason,
          evidenceRef: floor.evidenceRef ?? null,
          createdBy: floor.createdBy ?? existing.createdBy ?? null,
          updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(eq(dimensionFloors.id, existing.id))
        .returning().get();
    }
    return db.insert(dimensionFloors).values(floor).returning().get();
  }

  async deleteDimensionFloor(id: number): Promise<void> {
    db.delete(dimensionFloors).where(eq(dimensionFloors.id, id)).run();
  }

  async getFindings(companyId: number): Promise<Finding[]> {
    return db.select().from(findings)
      .where(eq(findings.companyId, companyId))
      .orderBy(desc(findings.createdAt))
      .all();
  }

  async getAllOpenFindings(): Promise<Array<Finding & { companyName: string }>> {
    // "Open" = status not in FINDING_TERMINAL_STATUSES
    const allOpen = db.select().from(findings)
      .where(sql`${findings.status} NOT IN ('verified-incorporated','verified-immaterial','rebutted','rejected')`)
      .orderBy(desc(findings.severity), desc(findings.createdAt))
      .all();
    const companyIds = Array.from(new Set(allOpen.map(f => f.companyId)));
    if (companyIds.length === 0) return [];
    const companyRows = db.select().from(companies)
      .where(inArray(companies.id, companyIds))
      .all();
    const nameById = new Map(companyRows.map(c => [c.id, c.name]));
    return allOpen.map(f => ({
      ...f,
      companyName: nameById.get(f.companyId) || "Unknown",
    }));
  }

  async createFinding(finding: InsertFinding): Promise<Finding> {
    return db.insert(findings).values(finding).returning().get();
  }

  async updateFinding(id: number, data: Partial<InsertFinding>): Promise<Finding | undefined> {
    return db.update(findings)
      .set({ ...data, updatedAt: sql`CURRENT_TIMESTAMP` })
      .where(eq(findings.id, id))
      .returning().get();
  }

  async deleteFinding(id: number): Promise<void> {
    db.delete(findings).where(eq(findings.id, id)).run();
  }

  // The core decision-layer read: everything a caller needs to decide
  // whether an INVEST verdict is allowed for this company.
  async getCompanyDecisionSummary(companyId: number) {
    const [companyGates, companyFindings, companyFloors] = await Promise.all([
      this.getGates(companyId),
      this.getFindings(companyId),
      this.getDimensionFloors(companyId),
    ]);

    const terminal = new Set<string>(FINDING_TERMINAL_STATUSES as unknown as string[]);
    const openFindings = companyFindings.filter(f => !terminal.has(f.status));
    const openFindingsBySeverity: Record<string, number> = {
      low: 0, medium: 0, high: 0, critical: 0,
    };
    for (const f of openFindings) {
      openFindingsBySeverity[f.severity] = (openFindingsBySeverity[f.severity] ?? 0) + 1;
    }
    const criticalOrHighBlockers = openFindingsBySeverity.critical + openFindingsBySeverity.high;

    const failedGates = companyGates.filter(g => g.status === "failed");
    const openGates = companyGates.filter(g => g.status === "open");

    const blockingReasons: string[] = [];
    if (criticalOrHighBlockers > 0) {
      blockingReasons.push(
        `${criticalOrHighBlockers} open finding${criticalOrHighBlockers === 1 ? "" : "s"} of high or critical severity`,
      );
    }
    if (failedGates.length > 0) {
      blockingReasons.push(`${failedGates.length} failed gate(s): ${failedGates.map(g => g.gateId).join(", ")}`);
    }
    if (openGates.some(g => g.gateId === "G2")) {
      blockingReasons.push("G2 (final IC gate) is still open");
    }

    const canWriteInvestVerdict = blockingReasons.length === 0;

    const firm = db.select({ iivVerdict: companies.iivVerdict }).from(companies)
      .where(eq(companies.id, companyId))
      .get();
    const decision: IivDecisionInput = {
      findings: companyFindings.map((f) => ({
        id: f.id,
        findingText: f.findingText,
        severity: f.severity,
        status: f.status,
      })),
      gates: companyGates.map((g) => ({ gateId: g.gateId, status: g.status })),
      dimensionFloors: companyFloors.map((f) => ({
        id: f.id,
        lensType: f.lensType,
        dimension: f.dimension,
        cappedAt: f.cappedAt,
        reason: f.reason,
      })),
    };
    const iiv = collectIivBlockers(decision);

    return {
      gates: companyGates,
      openFindingsBySeverity,
      openFindingsCount: openFindings.length,
      criticalOrHighBlockers,
      dimensionFloors: companyFloors,
      canWriteInvestVerdict,
      blockingReasons,
      iivVerdict: normalizeStoredVerdict(firm?.iivVerdict),
      iivBlockers: iiv.blockers,
      iivGaps: iiv.gaps,
    };
  }

  async setIivVerdict(companyId: number, verdictRaw: unknown): Promise<{
    iivVerdict: IivVerdict;
    canWriteInvestVerdict: boolean;
    blockers: IivBlocker[];
  }> {
    const existing = await this.getCompany(companyId);
    if (!existing) {
      throw new Error("Company not found");
    }
    const verdict = parseIivVerdict(verdictRaw);
    const summary = await this.getCompanyDecisionSummary(companyId);
    const decision: IivDecisionInput = {
      findings: (await this.getFindings(companyId)).map((f) => ({
        id: f.id,
        findingText: f.findingText,
        severity: f.severity,
        status: f.status,
      })),
      gates: summary.gates.map((g) => ({ gateId: g.gateId, status: g.status })),
      dimensionFloors: summary.dimensionFloors.map((f) => ({
        id: f.id,
        lensType: f.lensType,
        dimension: f.dimension,
        cappedAt: f.cappedAt,
        reason: f.reason,
      })),
    };
    const checked = assertIivVerdictWritable(verdict, decision);
    db.update(companies)
      .set({ iivVerdict: verdict, updatedAt: new Date().toISOString() } as any)
      .where(eq(companies.id, companyId))
      .run();
    return {
      iivVerdict: verdict,
      canWriteInvestVerdict: !checked.investHardBlocked,
      blockers: checked.blockers,
    };
  }

  // Distinct non-empty lead_source values across all companies, for autocomplete.
  async getDistinctLeadSources(): Promise<string[]> {
    const rows = await db.selectDistinct({ leadSource: companies.leadSource })
      .from(companies)
      .all();
    return rows
      .map(r => r.leadSource)
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .sort((a, b) => a.localeCompare(b));
  }

  // ===== P3.2 ValuationTape =====
  async listValuationTapes(status?: string): Promise<ValuationTape[]> {
    return valuationTapeService.list(status);
  }

  async getValuationTape(tapeId: string): Promise<ValuationTape | undefined> {
    return valuationTapeService.get(tapeId);
  }

  async createValuationTapeDraft(body: Record<string, unknown>): Promise<ValuationTape> {
    return valuationTapeService.createDraft(body);
  }

  async updateValuationTapeDraft(tapeId: string, body: Record<string, unknown>): Promise<ValuationTape> {
    return valuationTapeService.updateDraft(tapeId, body);
  }

  async approveValuationTape(tapeId: string, body: Record<string, unknown>): Promise<ValuationTape> {
    return valuationTapeService.approve(tapeId, body);
  }

  async getCurrentApprovedTape(opts?: { tapeId?: string; override?: boolean; now?: string }): Promise<CurrentTapeResult> {
    return valuationTapeService.getCurrentApprovedTape(opts);
  }

  // ===== P3.3 ValuationAssessment =====
  async listValuationAssessments(firmId: number): Promise<ValuationAssessment[]> {
    return valuationAssessmentService.list(firmId);
  }

  async getValuationAssessment(id: number): Promise<ValuationAssessment | undefined> {
    return valuationAssessmentService.get(id);
  }

  async getLatestValuationAssessment(firmId: number): Promise<ValuationAssessment | null> {
    return valuationAssessmentService.getLatest(firmId);
  }

  async createValuationAssessment(firmId: number, body: Record<string, unknown>): Promise<ValuationAssessment> {
    return valuationAssessmentService.create(firmId, body);
  }

  async updateValuationAssessment(id: number, body: Record<string, unknown>): Promise<ValuationAssessment> {
    return valuationAssessmentService.update(id, body);
  }

  async deleteValuationAssessment(id: number): Promise<void> {
    scorecardEvidenceService.detachAssessment(id);
    return valuationAssessmentService.remove(id);
  }

  // ===== P3.4 Scorecard Evidence =====
  async listScorecardEvidence(companyId: number): Promise<EvidenceRecord[]> {
    return scorecardEvidenceService.list(companyId);
  }

  async upsertScorecardEvidence(companyId: number, body: Record<string, unknown>): Promise<EvidenceRecord> {
    return scorecardEvidenceService.upsert(companyId, body);
  }

  async upsertScorecardEvidenceBatch(companyId: number, items: unknown): Promise<EvidenceRecord[]> {
    return scorecardEvidenceService.upsertMany(companyId, items);
  }

  async getScorecardQc(companyId: number): Promise<ScorecardQcResult> {
    return scorecardEvidenceService.qc(companyId);
  }

  async exportScorecard(companyId: number) {
    return scorecardEvidenceService.exportScorecard(companyId);
  }

  async shipScorecard(companyId: number, body: Record<string, unknown> = {}) {
    return scorecardEvidenceService.ship(companyId, body);
  }

  async assertScorecardExportAllowed(companyId: number, pathway: "export" | "ship"): Promise<ScorecardQcResult> {
    return scorecardEvidenceService.assertExportAllowed(companyId, pathway);
  }

  async exportGen2Scorecard(
    companyId: number,
    opts: { format?: ScorecardExportFormat; draft?: boolean; edition?: ScorecardExportEdition } = {},
  ) {
    return scorecardExportService.exportScorecard(companyId, opts);
  }
}

export const storage = new DatabaseStorage();
