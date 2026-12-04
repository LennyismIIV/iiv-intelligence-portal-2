# Release notes and go-live runbook: login gate, IIC import, data.db untracked (Dec 2026)

Branch: `feature/iic-import-login-gate`. Not merged. Leonard approves go-live.

## What changes

1. **Login gate.** A shared team password, stored only as a scrypt hash in an env var. Signing in sets a signed, HttpOnly, SameSite=Lax cookie that lasts 7 days, and the cookie is Secure in production. Every `/api` route requires the cookie except `/api/auth/*` and `/api/healthz`. Login is rate limited to 10 failed tries per 15 minutes per IP. In production the API fails closed (503) if the env vars are missing. The Render health check on `/` keeps working because the page shell is public and contains no data.
2. **IIC import.** `POST /api/import/iic?mode=dry-run|apply`, plus an "Import IIC" page that shows a preview before applying.
   - Upserts by the IIC `sourceKey` through a new `iic_import_links` table. If there is no link yet, it falls back to an existing company with the same website domain or name.
   - Existing IV text is never overwritten; only empty fields are filled.
   - Competition status only moves up (Entrant, then Finalist, then Winner) or to a later year.
   - Scores are stored as judge averages under the `iic_v2` lens (six dimensions on a 1 to 5 scale) with evaluator `iic-portal:<eventCode>`, and a re-import replaces them.
   - Contacts are added only when that email is not already on the company.
   - All entries are imported. The IIV consent flag is kept per entry and shown in the preview.
3. **Evaluations page** has an "IIC 2027 (six criteria)" lens.
4. **data.db is no longer tracked.** The base tables (companies, contacts, tags, company_tags, intelligence_events) are now created at boot with `CREATE TABLE IF NOT EXISTS`, using DDL copied verbatim from the old seed. On the live DB this does nothing. The old file stays in git history; no history rewrite was done.

## Database changes

- New table `iic_import_links`. This is additive.
- The base-table DDL does nothing on the live DB.
- **Automatic backup:** on the first boot of this release against an existing DB, the app copies the DB to `/data/backups/iiv-pre-iic-import-<timestamp>.db` before anything else runs.

## Go-live steps

1. Confirm the live service `iiv-intelligence-portal-hgbd` has `DB_PATH=/data/iiv.db` and a disk mounted at `/data`. If `DB_PATH` were missing, the app would be using the repo's `data.db`. Removing that file from git would then change what a fresh deploy sees. Do not merge until this is confirmed.
2. Take a manual backup in the Render shell: `sqlite3 /data/iiv.db ".backup /data/backups/iiv-manual-$(date +%Y%m%d-%H%M).db"`, or `cp` the file.
3. Add these env vars to the service: `IIV_PORTAL_PASSWORD_HASH`, `IIV_SESSION_SECRET`, `IIV_IMPORT_TOKEN`, and optionally `IIV_SESSION_DAYS`. The values are in the owner's secure file; never paste them in chat or email. **Set them before merging.** Otherwise the API returns 503 after the deploy until they are set.
4. Merge the PR to `main`. Render auto-deploys.
5. Smoke test:
   - Open the portal. The sign-in page shows.
   - The wrong password is refused. The right password shows the dashboard.
   - Sign out works.
   - Import IIC: upload an IIC export, check the preview, then apply.
6. Share the team password with the people who need it, through a password manager or another secure channel.

## Rollback

Redeploy the previous commit (`3766f0d`) in Render. The new table is ignored by the old code. Note that the old code has no login gate. Restore the backup only if data is damaged.

## Risks

- **Everyone shares one password.** There are no per-user accounts or audit trail of who did what. To rotate the password, change the hash. To sign everyone out, change `IIV_SESSION_SECRET`.
- **The request logger prints every JSON API response body to the Render logs.** This was already true before this release, and it includes company and contact data. The import route avoids it, but other routes still do it. This is worth a follow-up.
- **7 TypeScript errors existed before this branch** (in DiligenceForm, LensSelector and storage). The build and tests are unaffected. This branch adds no new type errors.
- **Name matching can link the wrong company.** A shared domain or a common name could do it. Check the preview's "Matched by" column before applying.
