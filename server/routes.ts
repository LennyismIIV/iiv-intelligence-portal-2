import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage, db, sqlite } from "./storage";
import {
  companies, contacts,
  insertCompanySchema, insertContactSchema, insertIntelligenceEventSchema,
  insertGateSchema, insertDimensionFloorSchema, insertFindingSchema,
  GATE_IDS, GATE_STATUSES, FINDING_STATUSES, FINDING_SEVERITIES,
  applyScorecardValidation,
  ValuationTapeError,
  ValuationAssessmentError,
  ScorecardEvidenceError,
  IivVerdictError,
} from "@shared/schema";
import { readFileSync } from "fs";
import { resolve } from "path";
import { log } from "./index";
import { parseExportQuery } from "./scorecardExportService";
import express from "express";
import { runIicImport } from "./iicImport";

function buildCompanyPayload(item: any) {
  return {
    name: item.name || "",
    description: item.description || null,
    website: item.website || null,
    category: item.category || null,
    companyType: item.company_type || null,
    competitionStatus: item.competition_status || null,
    competitionYear: item.competition_year || null,
    competitionEvent: item.competition_event || null,
    yearFounded: item.year_founded || null,
    employeeCount: item.employee_count || null,
    estimatedRevenue: item.estimated_revenue || null,
    maStatus: item.ma_status || null,
    capitalRaised: item.capital_raised || null,
    estimatedValuation: item.estimated_valuation || null,
    gen2Relationship: item.gen2_relationship || null,
    currentStatus: item.current_status || null,
    notes: item.notes || null,
    howItWorks: item.how_it_works || null,
    businessNeed: item.business_need || null,
    businessPotential: item.business_potential || null,
    caseStudy: item.case_study || null,
    workflowPrimary: item.workflow_primary || null,
    workflowSecondary: item.workflow_secondary || null,
    dataModalities: item.data_modalities || null,
    aiPrimary: item.ai_primary || null,
    aiSecondary: item.ai_secondary || null,
    businessModel: item.business_model || null,
    revenueStage: item.revenue_stage || null,
    jtbdPrimary: item.jtbd_primary || null,
    jtbdSecondary: item.jtbd_secondary || null,
    buyerPrimary: item.buyer_primary || null,
    marketsServed: null,
    keyCustomers: null,
    technologyStack: null,
  };
}

async function reseedFromFile(): Promise<{ inserted: number; updated: number; total: number }> {
  const seedPath = resolve(process.cwd(), "seed-data.json");
  const rawData = readFileSync(seedPath, "utf-8");
  const seedData = JSON.parse(rawData);

  const existing = await storage.getCompanies({ limit: 100000 });
  const byName = new Map<string, any>();
  for (const c of existing.companies) {
    if (c.name) byName.set(c.name.trim().toLowerCase(), c);
  }

  let inserted = 0;
  let updated = 0;

  for (const item of seedData) {
    const payload = buildCompanyPayload(item);
    const key = (item.name || "").trim().toLowerCase();
    const existingRow = key ? byName.get(key) : undefined;

    if (existingRow) {
      await storage.updateCompany(existingRow.id, payload);
      updated++;
    } else {
      const created = await storage.seedCompany(payload);
      inserted++;
      if (item.contacts && Array.isArray(item.contacts)) {
        for (const contact of item.contacts) {
          await storage.createContact({
            companyId: created.id,
            firstName: contact.first_name || null,
            lastName: contact.last_name || null,
            email: contact.email || null,
            title: contact.title || null,
            linkedinUrl: null,
            phone: null,
            isPrimary: 0,
          });
        }
      }
    }
  }

  return { inserted, updated, total: seedData.length };
}

async function seedDatabase() {
  if (process.env.SKIP_SEED === "1" || process.env.SKIP_SEED === "true") {
    log("SKIP_SEED set; leaving companies table as-is.");
    return;
  }
  const companyCount = await storage.getCompanyCount();
  if (companyCount > 0) {
    log(`Database already has ${companyCount} companies, running upsert sync from seed-data.json...`);
    try {
      const result = await reseedFromFile();
      log(`Upsert sync complete: ${result.inserted} inserted, ${result.updated} updated, ${result.total} total in file.`);
    } catch (err: any) {
      log(`Upsert sync error: ${err.message}`);
    }
    return;
  }

  log("Seeding database (empty DB)...");
  try {
    const seedPath = resolve(process.cwd(), "seed-data.json");
    const rawData = readFileSync(seedPath, "utf-8");
    const seedData = JSON.parse(rawData);

    for (const item of seedData) {
      const company = await storage.seedCompany({
        name: item.name || "",
        description: item.description || null,
        website: item.website || null,
        category: item.category || null,
        companyType: item.company_type || null,
        competitionStatus: item.competition_status || null,
        competitionYear: item.competition_year || null,
        competitionEvent: item.competition_event || null,
        yearFounded: item.year_founded || null,
        employeeCount: item.employee_count || null,
        estimatedRevenue: item.estimated_revenue || null,
        maStatus: item.ma_status || null,
        capitalRaised: item.capital_raised || null,
        estimatedValuation: item.estimated_valuation || null,
        gen2Relationship: item.gen2_relationship || null,
        currentStatus: item.current_status || null,
        notes: item.notes || null,
        howItWorks: item.how_it_works || null,
        businessNeed: item.business_need || null,
        businessPotential: item.business_potential || null,
        caseStudy: item.case_study || null,
        workflowPrimary: item.workflow_primary || null,
        workflowSecondary: item.workflow_secondary || null,
        dataModalities: item.data_modalities || null,
        aiPrimary: item.ai_primary || null,
        aiSecondary: item.ai_secondary || null,
        businessModel: item.business_model || null,
        revenueStage: item.revenue_stage || null,
        jtbdPrimary: item.jtbd_primary || null,
        jtbdSecondary: item.jtbd_secondary || null,
        buyerPrimary: item.buyer_primary || null,
        marketsServed: null,
        keyCustomers: null,
        technologyStack: null,
      });

      // Insert contacts
      if (item.contacts && Array.isArray(item.contacts)) {
        for (const contact of item.contacts) {
          await storage.createContact({
            companyId: company.id,
            firstName: contact.first_name || null,
            lastName: contact.last_name || null,
            email: contact.email || null,
            title: contact.title || null,
            linkedinUrl: null,
            phone: null,
            isPrimary: 0,
          });
        }
      }
    }

    log(`Seeded ${seedData.length} companies.`);
  } catch (err: any) {
    log(`Seed error: ${err.message}`);
  }
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // Seed on startup
  await seedDatabase();

  // GET /api/companies
  app.get("/api/companies", async (req, res) => {
    try {
      const result = await storage.getCompanies(req.query);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // GET /api/companies/:id
  app.get("/api/companies/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const company = await storage.getCompany(id);
      if (!company) return res.status(404).json({ message: "Company not found" });
      const companyContacts = await storage.getContacts(id);
      const events = await storage.getEvents(id);
      res.json({ ...company, contacts: companyContacts, events });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // POST /api/companies
  app.post("/api/companies", async (req, res) => {
    try {
      const body = applyScorecardValidation(req.body || {});
      const parsed = insertCompanySchema.parse(body);
      const company = await storage.createCompany(parsed);
      res.status(201).json(company);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // PATCH /api/companies/:id
  // Existing company fields pass through; Scorecard-minimal fields are
  // enum/range-validated (camelCase or snake_case aliases).
  app.patch("/api/companies/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const body = applyScorecardValidation(req.body || {});
      const company = await storage.updateCompany(id, body as any);
      if (!company) return res.status(404).json({ message: "Company not found" });
      res.json(company);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // DELETE /api/companies/:id
  app.delete("/api/companies/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteCompany(id);
      res.json({ message: "Deleted" });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // GET /api/companies/:id/contacts
  app.get("/api/companies/:id/contacts", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const result = await storage.getContacts(id);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // POST /api/companies/:id/contacts
  app.post("/api/companies/:id/contacts", async (req, res) => {
    try {
      const parsed = insertContactSchema.parse({ ...req.body, companyId: parseInt(req.params.id) });
      const contact = await storage.createContact(parsed);
      res.status(201).json(contact);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // GET /api/companies/:id/events
  app.get("/api/companies/:id/events", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const result = await storage.getEvents(id);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // POST /api/companies/:id/events
  app.post("/api/companies/:id/events", async (req, res) => {
    try {
      const parsed = insertIntelligenceEventSchema.parse({ ...req.body, companyId: parseInt(req.params.id) });
      const event = await storage.createEvent(parsed);
      res.status(201).json(event);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // GET /api/stats
  app.get("/api/stats", async (_req, res) => {
    try {
      const stats = await storage.getStats();
      res.json(stats);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // GET /api/search
  app.get("/api/search", async (req, res) => {
    try {
      const q = (req.query.q as string) || "";
      const result = await storage.searchCompanies(q);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // GET /api/filters
  app.get("/api/filters", async (_req, res) => {
    try {
      const filters = await storage.getFilterValues();
      res.json(filters);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // GET /api/compare
  app.get("/api/compare", async (req, res) => {
    try {
      const idsStr = (req.query.ids as string) || "";
      const ids = idsStr.split(",").map(Number).filter(n => !isNaN(n));
      const result = await storage.getCompaniesByIds(ids);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // POST /api/companies/:id/tags
  app.post("/api/companies/:id/tags", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { name } = req.body;
      await storage.addTagToCompany(id, name);
      res.status(201).json({ message: "Tag added" });
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // GET /api/tags
  app.get("/api/tags", async (_req, res) => {
    try {
      const result = await storage.getTags();
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // Evaluation Lenses API (Phase 1+)
  // POST /api/import/iic?mode=dry-run|apply
  // Body: an "iic-iv-import" file from the IIC portal's Export for IV. Dry run writes nothing.
  // Needs a signed-in session or the IIV_IMPORT_TOKEN bearer token (see server/auth.ts).
  app.post("/api/import/iic", express.json({ limit: "15mb" }), (req, res) => {
    try {
      const mode = req.query.mode === "apply" ? "apply" : "dry-run";
      const result = runIicImport(sqlite, req.body, mode);
      if (!result.ok) return res.status(400).json({ message: "The file is not a valid IIC export", errors: result.errors });
      log(`IIC import ${mode}: ${result.competition.eventCode} create=${result.summary.create} update=${result.summary.update}`);
      // Send the result without the request logger echoing every row into the service log.
      res.status(200).type("application/json").send(JSON.stringify(result));
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // GET /api/companies/:id/iic-history - IIC competition entries linked to a company
  app.get("/api/companies/:id/iic-history", (req, res) => {
    const rows = sqlite.prepare(`SELECT source_key AS sourceKey, event_code AS eventCode, event_name AS eventName, event_year AS eventYear,
      track, rank_in_track AS rankInTrack, finalist, winner, consent_iiv AS consentIiv, judge_count AS judgeCount, total, lens, imported_at AS importedAt
      FROM iic_import_links WHERE company_id = ? ORDER BY event_year DESC, imported_at DESC`).all(parseInt(req.params.id));
    res.json(rows);
  });

  // GET /api/companies/:id/scores
  app.get("/api/companies/:id/scores", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const lensType = req.query.lens as string | undefined;
      const scores = await storage.getEvaluationScores(id, lensType);
      res.json(scores);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // POST /api/companies/:id/scores
  // When evaluatorId is provided, upserts (replaces) the existing score for
  // that (judge, lens, dimension) tuple. Without evaluatorId, falls back to
  // legacy insert-only behavior so existing IIC scoring keeps working.
  app.post("/api/companies/:id/scores", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const scoreData = { ...req.body, companyId: id };
      const score = scoreData.evaluatorId
        ? await storage.upsertEvaluationScore(scoreData)
        : await storage.createEvaluationScore(scoreData);
      res.status(201).json(score);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // GET /api/companies/:id/founder-session?evaluatorId=...
  app.get("/api/companies/:id/founder-session", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const evaluatorId = req.query.evaluatorId as string | undefined;
      if (!evaluatorId) {
        return res.status(400).json({ message: "evaluatorId query param required" });
      }
      const session = await storage.getFounderSession(id, evaluatorId);
      res.json(session ?? null);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // PUT /api/companies/:id/founder-session
  // Body: { evaluatorId, architecture?, stage? }
  app.put("/api/companies/:id/founder-session", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { evaluatorId, architecture, stage } = req.body || {};
      if (!evaluatorId) {
        return res.status(400).json({ message: "evaluatorId required" });
      }
      const session = await storage.upsertFounderSession({
        companyId: id,
        evaluatorId,
        architecture: architecture ?? null,
        stage: stage ?? null,
      });
      res.json(session);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // GET /api/lenses/:type/config
  app.get("/api/lenses/:type/config", async (req, res) => {
    try {
      const config = await storage.getLensConfiguration(req.params.type);
      res.json(config || { lensType: req.params.type, customWeights: null, isDefault: 1 });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // POST /api/lenses/:type/config
  app.post("/api/lenses/:type/config", async (req, res) => {
    try {
      const config = await storage.saveLensConfiguration({
        lensType: req.params.type,
        customWeights: JSON.stringify(req.body.weights || {}),
        isDefault: 0,
      });
      res.json(config);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // GET /api/evaluations/leaderboard - Cross-company aggregated scores
  app.get("/api/evaluations/leaderboard", async (req, res) => {
    try {
      const lensType = (req.query.lens as string) || "iic";
      const result = await storage.getEvaluationLeaderboard(lensType);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // GET /api/evaluations/summary - High-level stats across all evaluations
  app.get("/api/evaluations/summary", async (req, res) => {
    try {
      const result = await storage.getEvaluationSummary();
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ===== Phase 1 CRM: Interactions & Files =====
  app.get("/api/companies/:id/interactions", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const interactions = await storage.getCompanyInteractions(id);
      res.json(interactions);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/companies/:id/interactions", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { date, type, notes, transcriptUrl, createdBy } = req.body || {};
      if (!date || !type) {
        return res.status(400).json({ message: "date and type are required" });
      }
      const interaction = await storage.createCompanyInteraction({
        companyId: id,
        date,
        type,
        notes: notes || null,
        transcriptUrl: transcriptUrl || null,
        createdBy: createdBy || "team",
      });
      res.status(201).json(interaction);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.get("/api/companies/:id/files", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const files = await storage.getCompanyFiles(id);
      res.json(files);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // Attach a Google Drive file by URL. We parse the file ID from the URL
  // (supports /file/d/ID/, /open?id=ID, /uc?id=ID, /document/d/ID, /spreadsheets/d/ID, /presentation/d/ID).
  app.post("/api/companies/:id/files", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { fileName, driveUrl, mimeType, uploadedBy } = req.body || {};
      if (!fileName || !driveUrl) {
        return res.status(400).json({ message: "fileName and driveUrl are required" });
      }
      const match = String(driveUrl).match(/(?:\/d\/|[?&]id=)([a-zA-Z0-9_-]{10,})/);
      const driveFileId = match ? match[1] : driveUrl;
      const file = await storage.createCompanyFile({
        companyId: id,
        fileName,
        driveFileId,
        driveUrl,
        mimeType: mimeType || null,
        uploadedBy: uploadedBy || "team",
      });
      res.status(201).json(file);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // Phase 2: Diligence (append-only versioned log, company-wide).
  // GET returns history (newest first). ?latest=1 returns just the most recent row.
  app.get("/api/companies/:id/diligence", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (req.query.latest === "1" || req.query.latest === "true") {
        const row = await storage.getLatestDiligenceResponse(id);
        return res.json(row || null);
      }
      const rows = await storage.getDiligenceResponses(id);
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/companies/:id/diligence", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { responses, filledBy, notes } = req.body || {};
      if (!responses || typeof responses !== "object") {
        return res.status(400).json({ message: "responses (object) required" });
      }
      const latest = await storage.getLatestDiligenceResponse(id);
      const nextVersion = latest ? (latest.version || 0) + 1 : 1;
      const saved = await storage.createDiligenceResponse({
        companyId: id,
        version: nextVersion,
        responses: JSON.stringify(responses),
        filledBy: filledBy || "team",
        isExternal: 0,
        notes: notes || null,
      });
      res.status(201).json(saved);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // Phase 2: lead source autocomplete (distinct non-empty values across companies).
  app.get("/api/lead-sources", async (_req, res) => {
    try {
      const sources = await storage.getDistinctLeadSources();
      res.json(sources);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // Phase 2: Decile export — clean JSON bundle for a company.
  app.get("/api/companies/:id/export/decile", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const company = await storage.getCompany(id);
      if (!company) return res.status(404).json({ message: "Company not found" });

      const qc = await storage.assertScorecardExportAllowed(id, "export");

      const [scores, interactions, files, diligence, evidence] = await Promise.all([
        storage.getEvaluationScores(id),
        storage.getCompanyInteractions(id),
        storage.getCompanyFiles(id),
        storage.getLatestDiligenceResponse(id),
        storage.listScorecardEvidence(id),
      ]);

      // Group scores by lensType for readability.
      const scoresByLens: Record<string, any[]> = {};
      for (const s of scores) {
        const lens = (s as any).lensType || "unknown";
        if (!scoresByLens[lens]) scoresByLens[lens] = [];
        scoresByLens[lens].push(s);
      }

      // Parse diligence responses JSON for the export (keep raw too).
      let diligenceParsed: any = null;
      if (diligence) {
        let parsed: any = null;
        try { parsed = JSON.parse(diligence.responses); } catch { parsed = diligence.responses; }
        diligenceParsed = {
          version: diligence.version,
          filledBy: diligence.filledBy,
          updatedAt: diligence.updatedAt,
          responses: parsed,
          notes: diligence.notes,
        };
      }

      res.json({
        exportedAt: new Date().toISOString(),
        format: "iiv-decile-v1",
        company,
        scoresByLens,
        diligence: diligenceParsed,
        interactions,
        files,
        qc,
        evidence,
      });
    } catch (err: any) {
      if (err instanceof ScorecardEvidenceError) {
        return res.status(err.statusCode).json({ message: err.message, ...err.extras });
      }
      res.status(500).json({ message: err.message });
    }
  });

  // Structured financials update — feeds the Valuation lens.
  // All fields optional; unspecified fields untouched.
  app.patch("/api/companies/:id/financials", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (Number.isNaN(id)) return res.status(400).json({ message: "Invalid company id" });
      const { arrUsd, ebitdaUsd, revenueGrowthPct, fcfMarginPct, fundingStage, financialsAsOf } = req.body || {};
      const updates: any = {};
      const setNumeric = (key: string, value: unknown) => {
        if (value === null) { updates[key] = null; return; }
        if (value === undefined || value === "") return;
        const n = typeof value === "number" ? value : Number(value);
        if (Number.isFinite(n)) updates[key] = n;
      };
      setNumeric("arrUsd", arrUsd);
      setNumeric("ebitdaUsd", ebitdaUsd);
      setNumeric("revenueGrowthPct", revenueGrowthPct);
      setNumeric("fcfMarginPct", fcfMarginPct);
      if (fundingStage === null) updates.fundingStage = null;
      else if (typeof fundingStage === "string" && fundingStage.length > 0) updates.fundingStage = fundingStage;
      if (financialsAsOf === null) updates.financialsAsOf = null;
      else if (typeof financialsAsOf === "string" && financialsAsOf.length > 0) updates.financialsAsOf = financialsAsOf;
      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ message: "Provide at least one financial field." });
      }
      const updated = await storage.updateCompany(id, updates);
      if (!updated) return res.status(404).json({ message: "Company not found" });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // Lightweight pipeline status update on the company itself.
  app.patch("/api/companies/:id/pipeline", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { pipelineStatus, leadSource } = req.body || {};
      const updates: any = {};
      if (typeof pipelineStatus === "string") updates.pipelineStatus = pipelineStatus;
      if (typeof leadSource === "string") updates.leadSource = leadSource;
      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ message: "Provide pipelineStatus or leadSource" });
      }
      const updated = await storage.updateCompany(id, updates);
      if (!updated) return res.status(404).json({ message: "Company not found" });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // ---------------------------------------------------------------------------
  // Admin: targeted row deletions for cleaning test data.
  // Internal-only portal; no auth gate added. Useful for occasional maintenance.
  // ---------------------------------------------------------------------------
  app.delete("/api/admin/diligence/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const result = sqlite.prepare("DELETE FROM diligence_responses WHERE id = ?").run(id);
      res.json({ deleted: result.changes });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/admin/interactions/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const result = sqlite.prepare("DELETE FROM company_interactions WHERE id = ?").run(id);
      res.json({ deleted: result.changes });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/admin/files/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const result = sqlite.prepare("DELETE FROM company_files WHERE id = ?").run(id);
      res.json({ deleted: result.changes });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.delete("/api/admin/scores/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const result = sqlite.prepare("DELETE FROM evaluation_scores WHERE id = ?").run(id);
      res.json({ deleted: result.changes });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ============================================================
  // Phase 2: Decision Layer routes
  // Gates, Dimension Floors, Findings Ledger, and the read-only
  // decision summary that gates INVEST verdicts.
  // ============================================================

  // --- Company Decision Summary (used by CompanyDetail header) ---
  app.get("/api/companies/:id/decision-summary", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const summary = await storage.getCompanyDecisionSummary(id);
      res.json(summary);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // --- Gates ---
  app.get("/api/companies/:id/gates", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const gates = await storage.getGates(id);
      res.json(gates);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.put("/api/companies/:id/gates/:gateId", async (req, res) => {
    try {
      const companyId = parseInt(req.params.id);
      const gateId = req.params.gateId;
      if (!(GATE_IDS as readonly string[]).includes(gateId)) {
        return res.status(400).json({ message: `Invalid gateId. Must be one of: ${GATE_IDS.join(", ")}` });
      }
      const { status, triggerEvent, evaluator, reEvaluationTriggers, notes } = req.body || {};
      if (status && !(GATE_STATUSES as readonly string[]).includes(status)) {
        return res.status(400).json({ message: `Invalid status. Must be one of: ${GATE_STATUSES.join(", ")}` });
      }
      const payload = insertGateSchema.parse({
        companyId,
        gateId,
        status: status || "open",
        triggerEvent: triggerEvent ?? null,
        evaluator: evaluator ?? null,
        reEvaluationTriggers: reEvaluationTriggers
          ? (typeof reEvaluationTriggers === "string" ? reEvaluationTriggers : JSON.stringify(reEvaluationTriggers))
          : null,
        notes: notes ?? null,
      });
      const saved = await storage.upsertGate(payload);
      res.json(saved);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  // --- Dimension Floors ---
  app.get("/api/companies/:id/floors", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const lensType = typeof req.query.lens === "string" ? req.query.lens : undefined;
      const rows = await storage.getDimensionFloors(id, lensType);
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/companies/:id/floors", async (req, res) => {
    try {
      const companyId = parseInt(req.params.id);
      const { lensType, dimension, cappedAt, reason, evidenceRef, createdBy } = req.body || {};
      if (!lensType || !dimension || typeof cappedAt !== "number" || !reason) {
        return res.status(400).json({ message: "lensType, dimension, cappedAt, and reason are required" });
      }
      const payload = insertDimensionFloorSchema.parse({
        companyId, lensType, dimension, cappedAt, reason,
        evidenceRef: evidenceRef ?? null,
        createdBy: createdBy ?? null,
      });
      const saved = await storage.upsertDimensionFloor(payload);
      res.json(saved);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.delete("/api/floors/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteDimensionFloor(id);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // --- Findings Ledger (per company) ---
  app.get("/api/companies/:id/findings", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const findings = await storage.getFindings(id);
      res.json(findings);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/companies/:id/findings", async (req, res) => {
    try {
      const companyId = parseInt(req.params.id);
      const { findingText, sourceDoc, status, severity, owner, deadline, resolutionNote, raisedBy } = req.body || {};
      if (!findingText || typeof findingText !== "string") {
        return res.status(400).json({ message: "findingText is required" });
      }
      if (status && !(FINDING_STATUSES as readonly string[]).includes(status)) {
        return res.status(400).json({ message: `Invalid status. Must be one of: ${FINDING_STATUSES.join(", ")}` });
      }
      if (severity && !(FINDING_SEVERITIES as readonly string[]).includes(severity)) {
        return res.status(400).json({ message: `Invalid severity. Must be one of: ${FINDING_SEVERITIES.join(", ")}` });
      }
      const payload = insertFindingSchema.parse({
        companyId,
        findingText,
        sourceDoc: sourceDoc ?? null,
        status: status || "unverified-owner-assigned",
        severity: severity || "medium",
        owner: owner ?? null,
        deadline: deadline ?? null,
        resolutionNote: resolutionNote ?? null,
        raisedBy: raisedBy ?? null,
      });
      const saved = await storage.createFinding(payload);
      res.json(saved);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.patch("/api/findings/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { findingText, sourceDoc, status, severity, owner, deadline, resolutionNote } = req.body || {};
      if (status && !(FINDING_STATUSES as readonly string[]).includes(status)) {
        return res.status(400).json({ message: `Invalid status. Must be one of: ${FINDING_STATUSES.join(", ")}` });
      }
      if (severity && !(FINDING_SEVERITIES as readonly string[]).includes(severity)) {
        return res.status(400).json({ message: `Invalid severity. Must be one of: ${FINDING_SEVERITIES.join(", ")}` });
      }
      const patch: Record<string, any> = {};
      if (findingText !== undefined) patch.findingText = findingText;
      if (sourceDoc !== undefined) patch.sourceDoc = sourceDoc;
      if (status !== undefined) patch.status = status;
      if (severity !== undefined) patch.severity = severity;
      if (owner !== undefined) patch.owner = owner;
      if (deadline !== undefined) patch.deadline = deadline;
      if (resolutionNote !== undefined) patch.resolutionNote = resolutionNote;
      const updated = await storage.updateFinding(id, patch);
      if (!updated) return res.status(404).json({ message: "Finding not found" });
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ message: err.message });
    }
  });

  app.delete("/api/findings/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteFinding(id);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  // ============================================================
  // P3.2 ValuationTape — dated comps tape (not Content Studio–owned)
  // GET /current must be registered before /:tapeId
  // ============================================================
  function sendTapeError(err: unknown, res: import("express").Response): boolean {
    if (err instanceof ValuationTapeError) {
      res.status(err.statusCode).json({ message: err.message, ...err.extras });
      return true;
    }
    return false;
  }

  app.get("/api/valuation-tapes", async (req, res) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const tapes = await storage.listValuationTapes(status);
      res.json(tapes);
    } catch (err: any) {
      if (sendTapeError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/valuation-tapes/current", async (req, res) => {
    try {
      const tapeId = typeof req.query.tapeId === "string" ? req.query.tapeId : undefined;
      const overrideRaw = req.query.override;
      const override = overrideRaw === "1" || overrideRaw === "true";
      const result = await storage.getCurrentApprovedTape({ tapeId, override });
      res.json(result);
    } catch (err: any) {
      if (sendTapeError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/valuation-tapes/:tapeId", async (req, res) => {
    try {
      const tape = await storage.getValuationTape(req.params.tapeId);
      if (!tape) return res.status(404).json({ message: "Tape not found" });
      res.json(tape);
    } catch (err: any) {
      if (sendTapeError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/valuation-tapes", async (req, res) => {
    try {
      const tape = await storage.createValuationTapeDraft(req.body || {});
      res.status(201).json(tape);
    } catch (err: any) {
      if (sendTapeError(err, res)) return;
      res.status(400).json({ message: err.message });
    }
  });

  app.patch("/api/valuation-tapes/:tapeId", async (req, res) => {
    try {
      const tape = await storage.updateValuationTapeDraft(req.params.tapeId, req.body || {});
      res.json(tape);
    } catch (err: any) {
      if (sendTapeError(err, res)) return;
      res.status(400).json({ message: err.message });
    }
  });

  app.post("/api/valuation-tapes/:tapeId/approve", async (req, res) => {
    try {
      const tape = await storage.approveValuationTape(req.params.tapeId, req.body || {});
      res.json(tape);
    } catch (err: any) {
      if (sendTapeError(err, res)) return;
      res.status(400).json({ message: err.message });
    }
  });

  // ============================================================
  // P3.3 ValuationAssessment — Firm + required approved tape
  // ============================================================
  function sendAssessmentError(err: unknown, res: import("express").Response): boolean {
    if (err instanceof ValuationAssessmentError) {
      res.status(err.statusCode).json({ message: err.message, ...err.extras });
      return true;
    }
    return false;
  }

  app.get("/api/companies/:id/assessments", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (req.query.latest === "1" || req.query.latest === "true") {
        const latest = await storage.getLatestValuationAssessment(id);
        return res.json(latest);
      }
      const rows = await storage.listValuationAssessments(id);
      res.json(rows);
    } catch (err: any) {
      if (sendAssessmentError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.get("/api/companies/:id/assessments/latest", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const latest = await storage.getLatestValuationAssessment(id);
      res.json(latest);
    } catch (err: any) {
      if (sendAssessmentError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/companies/:id/assessments", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const saved = await storage.createValuationAssessment(id, req.body || {});
      res.status(201).json(saved);
    } catch (err: any) {
      if (sendAssessmentError(err, res)) return;
      if (sendTapeError(err, res)) return;
      res.status(400).json({ message: err.message });
    }
  });

  app.get("/api/assessments/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const row = await storage.getValuationAssessment(id);
      if (!row) return res.status(404).json({ message: "Assessment not found" });
      res.json(row);
    } catch (err: any) {
      if (sendAssessmentError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.patch("/api/assessments/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const updated = await storage.updateValuationAssessment(id, req.body || {});
      res.json(updated);
    } catch (err: any) {
      if (sendAssessmentError(err, res)) return;
      if (sendTapeError(err, res)) return;
      res.status(400).json({ message: err.message });
    }
  });

  app.delete("/api/assessments/:id", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      await storage.deleteValuationAssessment(id);
      res.json({ ok: true });
    } catch (err: any) {
      if (sendAssessmentError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  // ============================================================
  // P3.4 Scorecard Evidence — grade + confidence + fail-closed QC
  // ============================================================
  function sendEvidenceError(err: unknown, res: import("express").Response): boolean {
    if (err instanceof ScorecardEvidenceError) {
      res.status(err.statusCode).json({ message: err.message, ...err.extras });
      return true;
    }
    return false;
  }

  app.get("/api/companies/:id/evidence", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      res.json(await storage.listScorecardEvidence(id));
    } catch (err: any) {
      if (sendEvidenceError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.put("/api/companies/:id/evidence", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      res.json(await storage.upsertScorecardEvidence(id, req.body || {}));
    } catch (err: any) {
      if (sendEvidenceError(err, res)) return;
      res.status(400).json({ message: err.message });
    }
  });

  app.put("/api/companies/:id/evidence/batch", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      res.json(await storage.upsertScorecardEvidenceBatch(id, req.body?.items ?? req.body));
    } catch (err: any) {
      if (sendEvidenceError(err, res)) return;
      res.status(400).json({ message: err.message });
    }
  });

  app.get("/api/companies/:id/scorecard-qc", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      res.json(await storage.getScorecardQc(id));
    } catch (err: any) {
      if (sendEvidenceError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.put("/api/companies/:id/iiv-verdict", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const result = await storage.setIivVerdict(id, req.body?.verdict ?? req.body?.iivVerdict);
      res.json(result);
    } catch (err: any) {
      if (err instanceof IivVerdictError) {
        return res.status(err.statusCode).json({ message: err.message, ...err.extras });
      }
      if (err?.message === "Company not found") {
        return res.status(404).json({ message: err.message });
      }
      res.status(400).json({ message: err.message });
    }
  });

  app.get("/api/companies/:id/export/scorecard", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const { format, draft, edition } = parseExportQuery(req.query as Record<string, unknown>);
      const result = await storage.exportGen2Scorecard(id, { format, draft, edition });
      if ("buffer" in result) {
        res.setHeader("Content-Type", result.contentType);
        res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
        res.setHeader("X-Scorecard-Edition", edition === "iiv" ? "iiv_verdict" : "gen2_ceo");
        res.setHeader("X-Scorecard-Draft", result.json.draft ? "1" : "0");
        if (result.pdfSource) res.setHeader("X-Scorecard-Pdf-Source", result.pdfSource);
        return res.send(result.buffer);
      }
      res.json(result);
    } catch (err: any) {
      if (sendEvidenceError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  app.post("/api/companies/:id/ship", async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      res.json(await storage.shipScorecard(id, req.body || {}));
    } catch (err: any) {
      if (sendEvidenceError(err, res)) return;
      res.status(500).json({ message: err.message });
    }
  });

  // --- Global open-findings dashboard feed ---
  app.get("/api/findings", async (_req, res) => {
    try {
      const rows = await storage.getAllOpenFindings();
      res.json(rows);
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  });

  return httpServer;
}
