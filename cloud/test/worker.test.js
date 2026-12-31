// Runs the real worker against a real local D1 (miniflare). Fake data only.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions as opts } from "miniflare";

const PASSWORD = "correct horse battery";
const ORIGIN = "https://hours.test";
const here = (p) => new URL(p, import.meta.url);
let mf, db;

before(async () => {
  mf = new Miniflare(opts({
    modules: true,
    script: readFileSync(here("../src/worker.js"), "utf8"),
    compatibilityDate: "2026-12-01",
    d1Databases: ["DB"],
    bindings: { APP_PASSWORD: PASSWORD },
  }));
  db = await mf.getD1Database("DB");
  const sql = readFileSync(here("../migrations/0001_records.sql"), "utf8").replace(/--.*$/gm, "");
  for (const s of sql.split(";").map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
});
after(() => mf.dispose());
beforeEach(() => db.batch(["DELETE FROM records", "UPDATE counter SET rev = 0", "DELETE FROM logins", "DELETE FROM login_failures"].map((s) => db.prepare(s))));

async function call(method, path, { body, cookie, origin = ORIGIN, ip = "1.1.1.1" } = {}) {
  const headers = { "CF-Connecting-IP": ip };
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  const res = await mf.dispatchFetch(ORIGIN + path, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, setCookie: res.headers.get("Set-Cookie"), body: await res.json() };
}
async function signIn() {
  const r = await call("POST", "/api/login", { body: { password: PASSWORD } });
  assert.equal(r.status, 200);
  return r.setCookie.split(";")[0];
}
const entry = (id, label, base = 0, more = {}) => ({
  type: "entries", id, base,
  data: { id, date: "2026-12-30", label, cat: null, start: 60, end: 120, updatedAt: "2026-12-30T10:00:00.000Z", updatedBy: "phone", deleted: false, deletedAt: null, ...more },
});
const push = (cookie, records) => call("POST", "/api/records", { cookie, body: { records } });
const pull = (cookie, since = 0) => call("GET", "/api/changes?since=" + since, { cookie });

test("nothing is readable or writable without signing in", async () => {
  assert.equal((await pull()).status, 401);
  assert.equal((await push(undefined, [entry("a", "x")])).status, 401);
  assert.equal((await pull("__Host-hl=" + "0".repeat(64))).status, 401);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM records").first()).n, 0);
});

test("sign-in: cookie is locked down, and only its hash is stored", async () => {
  const r = await call("POST", "/api/login", { body: { password: PASSWORD } });
  assert.match(r.setCookie, /^__Host-hl=[0-9a-f]{64}; Path=\/; Max-Age=34560000; HttpOnly; Secure; SameSite=Strict$/);
  const token = r.setCookie.slice(10, 74);
  const row = await db.prepare("SELECT * FROM logins").first();
  assert.notEqual(row.token_hash, token);
  assert.equal(JSON.stringify(row).includes(token), false);
});

test("wrong password is refused, and guessing locks out that address only", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await call("POST", "/api/login", { body: { password: "nope" } })).status, 401);
  assert.equal((await call("POST", "/api/login", { body: { password: PASSWORD } })).status, 429);
  assert.equal((await call("POST", "/api/login", { body: { password: PASSWORD }, ip: "2.2.2.2" })).status, 200);
});

test("a lockout does not sign out a device that is already in", async () => {
  const c = await signIn();
  for (let i = 0; i < 12; i++) await call("POST", "/api/login", { body: { password: "nope" } });
  assert.equal((await pull(c)).status, 200);
});

test("a login idle for over 400 days ends; one in use is renewed", async () => {
  const c = await signIn(), now = Math.floor(Date.now() / 1000);
  assert.equal((await pull(c)).setCookie, null);
  await db.prepare("UPDATE logins SET seen_at = ?").bind(now - 2 * 86400).run();
  assert.match((await pull(c)).setCookie, /Max-Age=34560000/);
  assert.ok((await db.prepare("SELECT seen_at FROM logins").first()).seen_at >= now);
  await db.prepare("UPDATE logins SET seen_at = ?").bind(now - 401 * 86400).run();
  assert.equal((await pull(c)).status, 401);
});

test("signing out ends that login only", async () => {
  const a = await signIn(), b = await signIn();
  await call("POST", "/api/logout", { cookie: a });
  assert.equal((await pull(a)).status, 401);
  assert.equal((await pull(b)).status, 200);
});

test("another website cannot write or sign in", async () => {
  const c = await signIn();
  for (const origin of ["https://evil.test", null]) {
    assert.equal((await call("POST", "/api/records", { cookie: c, origin, body: { records: [entry("a", "x")] } })).status, 403);
    assert.equal((await call("POST", "/api/login", { origin, body: { password: PASSWORD } })).status, 403);
  }
});

test("what one device writes, the other reads back exactly", async () => {
  const phone = await signIn(), laptop = await signIn();
  const e = entry("a", "Træning ☀ \"quoted\" -- 'x'");
  const r = await push(phone, [e, { type: "categories", id: "a", base: 0, data: { id: "a", name: "Work", color: "#fff", updatedAt: "2026-12-30T10:00:00Z", updatedBy: "phone", deleted: false, deletedAt: null } }]);
  assert.equal(r.body.saved.length, 2);
  const got = (await pull(laptop)).body;
  assert.deepEqual(got.records.map((x) => x.type), ["entries", "categories"]);
  assert.deepEqual(got.records[0].data, e.data);
  assert.deepEqual((await pull(laptop, got.rev)).body, { records: [], rev: got.rev, more: false });
});

test("a device cannot overwrite a version it has not seen", async () => {
  const c = await signIn();
  const rev1 = (await push(c, [entry("a", "first")])).body.saved[0].rev;
  const rev2 = (await push(c, [entry("a", "from laptop", rev1)])).body.saved[0].rev;
  assert.ok(rev2 > rev1);
  const r = (await push(c, [entry("a", "stale phone", rev1), entry("b", "unrelated")])).body;
  assert.deepEqual(r.refused, [{ type: "entries", id: "a" }]);
  assert.deepEqual(r.saved.map((x) => x.id), ["b"]);
  const all = (await pull(c)).body.records;
  assert.equal(all.find((x) => x.id === "a").data.label, "from laptop");
});

test("a 'new' record cannot replace one that exists, and a base for a missing record is refused", async () => {
  const c = await signIn();
  await push(c, [entry("a", "first")]);
  assert.equal((await push(c, [entry("a", "second", 0)])).body.refused.length, 1);
  assert.equal((await push(c, [entry("ghost", "x", 7)])).body.refused.length, 1);
});

test("two devices writing the same record at once: exactly one wins, the other is told", async () => {
  const c = await signIn();
  const base = (await push(c, [entry("a", "start")])).body.saved[0].rev;
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => push(c, [entry("a", "w" + i, base)])));
  assert.equal(rs.filter((r) => r.body.saved.length === 1).length, 1);
  assert.equal(rs.filter((r) => r.body.refused.length === 1).length, 7);
});

test("a delete is a row that says so, and the other device sees it", async () => {
  const c = await signIn();
  const rev = (await push(c, [entry("a", "x")])).body.saved[0].rev;
  await push(c, [entry("a", null, rev, { deleted: true, deletedAt: "2026-12-30T11:00:00Z" })]);
  const got = (await pull(c, rev)).body.records;
  assert.equal(got.length, 1);
  assert.equal(got[0].data.deleted, true);
});

test("a full ledger goes up in chunks and comes down in pages, with nothing skipped or doubled", async () => {
  const c = await signIn(), N = 2600;
  for (let i = 0; i < N; i += 500) {
    const r = await push(c, Array.from({ length: Math.min(500, N - i) }, (_, k) => entry("e" + (i + k), "l" + (i + k))));
    assert.equal(r.body.refused.length, 0);
  }
  const ids = []; let since = 0, pages = 0, more = true;
  while (more) { const p = (await pull(c, since)).body; ids.push(...p.records.map((r) => r.id)); since = p.rev; more = p.more; pages++; }
  assert.equal(pages, 3);
  assert.equal(ids.length, N);
  assert.equal(new Set(ids).size, N);
});

test("one bad record stops the whole push before anything is written", async () => {
  const c = await signIn(), ok = entry("ok", "x");
  const bad = [
    { ...entry("a", "x"), type: "logins" }, { ...entry("a", "x"), id: "" }, { ...entry("a", "x"), id: "b" }, { ...entry("a", "x"), base: -1 },
    { ...entry("a", "x"), base: "0" }, entry("a", "x", 0, { updatedAt: "yesterday-ish" }), entry("a", "x", 0, { deleted: undefined }),
    entry("a", "x".repeat(20001)), entry("ok", "same id twice"), null,
  ];
  for (const b of bad) assert.equal((await push(c, [ok, b])).status, 400, JSON.stringify(b)?.slice(0, 80));
  assert.equal((await call("POST", "/api/records", { cookie: c, body: "{not json" })).status, 400);
  assert.equal((await push(c, Array.from({ length: 501 }, (_, i) => entry("m" + i, "x")))).status, 400);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM records").first()).n, 0);
});

test("no password set on the server means nobody gets in", async () => {
  const m2 = new Miniflare(opts({ modules: true, script: readFileSync(here("../src/worker.js"), "utf8"), compatibilityDate: "2026-12-01", d1Databases: ["DB"] }));
  const r = await m2.dispatchFetch(ORIGIN + "/api/login", { method: "POST", headers: { Origin: ORIGIN }, body: '{"password":""}' });
  assert.equal(r.status, 503);
  await m2.dispose();
});
