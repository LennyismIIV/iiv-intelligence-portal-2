/**
 * Login gate for the IIV Intelligence Portal (added Dec 2026).
 *
 * One shared team password, checked against a scrypt hash in IIV_PORTAL_PASSWORD_HASH.
 * A successful login sets an HttpOnly, signed session cookie (HMAC-SHA256 with
 * IIV_SESSION_SECRET). Every /api route needs that cookie, except the login routes
 * and /api/healthz. /api/import/* also accepts "Authorization: Bearer <IIV_IMPORT_TOKEN>"
 * so a script can push an IIC export without a browser.
 *
 * In production, if the password hash or session secret is missing, the API fails
 * closed (503) instead of running open. In development and tests with no config,
 * the gate is off and a warning is logged.
 *
 * Make a hash:  npx tsx script/hash-password.ts   (reads the password from stdin)
 */
import crypto from "crypto";
import type { Express, NextFunction, Request, Response } from "express";

export const SESSION_COOKIE = "iiv_session";
const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string, salt = crypto.randomBytes(16)): string {
  const N = 16384;
  const key = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, { N, r: 8, p: 1 });
  return `scrypt$${N}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string | undefined | null): boolean {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  if (!Number.isInteger(N) || N < 1024) return false;
  const salt = Buffer.from(parts[2], "base64url");
  const expected = Buffer.from(parts[3], "base64url");
  const actual = crypto.scryptSync(password, salt, expected.length, { N, r: 8, p: 1 });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function hmac(secret: string, data: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

export function signSession(secret: string, ttlMs: number, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, iat: now, exp: now + ttlMs, n: crypto.randomBytes(8).toString("hex") })).toString("base64url");
  return `${payload}.${hmac(secret, payload)}`;
}

export function verifySession(secret: string, token: string | undefined | null, now = Date.now()): boolean {
  if (!token || !secret) return false;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return false;
  const expected = hmac(secret, payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return data?.v === 1 && typeof data.exp === "number" && data.exp > now;
  } catch {
    return false;
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export interface AuthConfig {
  passwordHash: string | null;
  sessionSecret: string | null;
  importToken: string | null;
  sessionTtlMs: number;
  secureCookie: boolean;
  production: boolean;
}

export function authConfigFromEnv(env = process.env): AuthConfig {
  const days = Number(env.IIV_SESSION_DAYS || 7);
  return {
    passwordHash: env.IIV_PORTAL_PASSWORD_HASH || null,
    sessionSecret: env.IIV_SESSION_SECRET && env.IIV_SESSION_SECRET.length >= 32 ? env.IIV_SESSION_SECRET : null,
    importToken: env.IIV_IMPORT_TOKEN && env.IIV_IMPORT_TOKEN.length >= 32 ? env.IIV_IMPORT_TOKEN : null,
    sessionTtlMs: (Number.isFinite(days) && days > 0 ? days : 7) * 24 * 60 * 60 * 1000,
    secureCookie: env.NODE_ENV === "production",
    production: env.NODE_ENV === "production",
  };
}

const OPEN_API_PATHS = new Set(["/api/auth/login", "/api/auth/logout", "/api/auth/me", "/api/healthz"]);

export function installAuth(app: Express, cfg: AuthConfig = authConfigFromEnv()) {
  const configured = !!(cfg.passwordHash && cfg.sessionSecret);
  const gateOff = !configured && !cfg.production;
  if (gateOff) console.warn("[auth] IIV_PORTAL_PASSWORD_HASH / IIV_SESSION_SECRET not set: login gate is OFF (development only).");
  if (!configured && cfg.production) console.error("[auth] Login gate is not configured. The API will refuse requests until it is.");

  const attempts = new Map<string, number[]>();
  const limited = (ip: string) => {
    const now = Date.now();
    const recent = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
    attempts.set(ip, recent);
    return recent.length >= 10;
  };

  const hasSession = (req: Request) => gateOff || (configured && verifySession(cfg.sessionSecret!, readCookie(req, SESSION_COOKIE)));
  const hasImportToken = (req: Request) => {
    if (!cfg.importToken) return false;
    const h = req.headers.authorization || "";
    return h.startsWith("Bearer ") && safeEqual(h.slice(7), cfg.importToken);
  };

  app.get("/api/healthz", (_req, res) => res.json({ ok: true }));

  app.get("/api/auth/me", (req, res) => {
    res.json({ authenticated: hasSession(req), gate: gateOff ? "off" : configured ? "on" : "unconfigured" });
  });

  app.post("/api/auth/login", (req, res) => {
    if (!configured) return res.status(gateOff ? 200 : 503).json(gateOff ? { ok: true } : { message: "Login is not configured" });
    const ip = req.ip || "unknown";
    if (limited(ip)) return res.status(429).json({ message: "Too many attempts. Try again in 15 minutes." });
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!password || !verifyPassword(password, cfg.passwordHash)) {
      attempts.get(ip)!.push(Date.now());
      return res.status(401).json({ message: "Wrong password" });
    }
    attempts.delete(ip);
    const token = signSession(cfg.sessionSecret!, cfg.sessionTtlMs);
    res.setHeader("Set-Cookie", `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(cfg.sessionTtlMs / 1000)}${cfg.secureCookie ? "; Secure" : ""}`);
    res.json({ ok: true });
  });

  app.post("/api/auth/logout", (_req, res) => {
    res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cfg.secureCookie ? "; Secure" : ""}`);
    res.json({ ok: true });
  });

  app.use("/api", (req: Request, res: Response, next: NextFunction) => {
    const full = `/api${req.path}`;
    if (OPEN_API_PATHS.has(full)) return next();
    if (!configured && !gateOff) return res.status(503).json({ message: "Login is not configured" });
    if (hasSession(req)) return next();
    if (full.startsWith("/api/import/") && hasImportToken(req)) return next();
    return res.status(401).json({ message: "Sign in required" });
  });
}
