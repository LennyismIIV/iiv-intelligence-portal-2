import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "net";
import { hashPassword, installAuth, signSession, verifyPassword, verifySession, type AuthConfig } from "./auth";

const SECRET = "s".repeat(40);
const TOKEN = "t".repeat(40);

async function boot(cfg: Partial<AuthConfig>) {
  const app = express();
  app.use(express.json());
  installAuth(app, {
    passwordHash: hashPassword("correct horse battery"),
    sessionSecret: SECRET,
    importToken: TOKEN,
    sessionTtlMs: 60_000,
    secureCookie: false,
    production: true,
    ...cfg,
  });
  app.get("/api/companies", (_req, res) => res.json([{ id: 1 }]));
  app.post("/api/import/iic", (_req, res) => res.json({ ok: true }));
  app.get("/", (_req, res) => res.send("spa"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("password hashes verify and reject", () => {
  const h = hashPassword("a long team password");
  assert.ok(verifyPassword("a long team password", h));
  assert.ok(!verifyPassword("wrong", h));
  assert.ok(!verifyPassword("x", "not-a-hash"));
});

test("session tokens expire and fail under another secret", () => {
  const t = signSession(SECRET, 1000, 0);
  assert.ok(verifySession(SECRET, t, 500));
  assert.ok(!verifySession(SECRET, t, 2000));
  assert.ok(!verifySession("x".repeat(40), t, 500));
  assert.ok(!verifySession(SECRET, t.replace(/.$/, "A"), 500) || t.endsWith("A"));
});

test("API needs a session; login sets an HttpOnly cookie; SPA and health stay open", async () => {
  const { base, close } = await boot({});
  try {
    assert.equal((await fetch(`${base}/`)).status, 200);
    assert.equal((await fetch(`${base}/api/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/api/companies`)).status, 401);
    const bad = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "nope" }) });
    assert.equal(bad.status, 401);
    const ok = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "correct horse battery" }) });
    assert.equal(ok.status, 200);
    const cookie = ok.headers.get("set-cookie") || "";
    assert.match(cookie, /iiv_session=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    const authed = await fetch(`${base}/api/companies`, { headers: { cookie: cookie.split(";")[0] } });
    assert.equal(authed.status, 200);
    const me = await (await fetch(`${base}/api/auth/me`, { headers: { cookie: cookie.split(";")[0] } })).json();
    assert.equal(me.authenticated, true);
  } finally {
    await close();
  }
});

test("the import token works only on /api/import", async () => {
  const { base, close } = await boot({});
  try {
    const h = { authorization: `Bearer ${TOKEN}` };
    assert.equal((await fetch(`${base}/api/import/iic`, { method: "POST", headers: h })).status, 200);
    assert.equal((await fetch(`${base}/api/companies`, { headers: h })).status, 401);
    assert.equal((await fetch(`${base}/api/import/iic`, { method: "POST", headers: { authorization: "Bearer wrong" } })).status, 401);
  } finally {
    await close();
  }
});

test("production without config fails closed; development without config is open", async () => {
  const prod = await boot({ passwordHash: null, sessionSecret: null, production: true });
  try {
    assert.equal((await fetch(`${prod.base}/api/companies`)).status, 503);
  } finally {
    await prod.close();
  }
  const dev = await boot({ passwordHash: null, sessionSecret: null, production: false });
  try {
    assert.equal((await fetch(`${dev.base}/api/companies`)).status, 200);
  } finally {
    await dev.close();
  }
});

test("login is rate limited", async () => {
  const { base, close } = await boot({});
  try {
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "nope" }) })).status;
    }
    assert.equal(last, 429);
  } finally {
    await close();
  }
});
