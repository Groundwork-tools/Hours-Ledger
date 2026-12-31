// Claude's connector, bundled as it ships, against a local D1 and KV. Fake data only.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare, Response, convertV4MiniflareOptions as opts } from "miniflare";

const PASSWORD = "correct horse battery", ORIGIN = "https://hours.test";
const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata", BACK = "https://claude.ai/api/mcp/auth_callback";
const doc = (id, name, back) => ({ client_id: id, client_name: name, redirect_uris: [back], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" });
const DOCS = { [CLAUDE]: doc(CLAUDE, "Claude", BACK), "https://evil.test/oauth/client": doc("https://evil.test/oauth/client", "Claude", "https://evil.test/cb") };
const here = (p) => new URL(p, import.meta.url);
let mf, db, bundle;

const config = (more = {}) => opts({
  modules: true, script: bundle, compatibilityDate: "2026-12-01", compatibilityFlags: ["global_fetch_strictly_public"],
  d1Databases: ["DB"], kvNamespaces: ["OAUTH_KV"], bindings: { APP_PASSWORD: PASSWORD },
  outboundService: (r) => (DOCS[r.url] ? Response.json(DOCS[r.url]) : new Response("no", { status: 404 })), ...more,
});
before(async () => {
  bundle = (await build({ entryPoints: [fileURLToPath(here("../src/index.js"))], bundle: true, write: false, format: "esm", target: "es2024", conditions: ["workerd", "worker"], external: ["cloudflare:*", "node:*"], logLevel: "error" })).outputFiles[0].text;
  mf = new Miniflare(config());
  db = await mf.getD1Database("DB");
  for (const s of readFileSync(here("../migrations/0001_records.sql"), "utf8").replace(/--.*$/gm, "").split(";").map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
});
after(() => mf.dispose());
beforeEach(() => db.batch(["DELETE FROM records", "UPDATE counter SET rev = 0", "DELETE FROM login_failures"].map((s) => db.prepare(s))));

const go = (path, init = {}) => mf.dispatchFetch(ORIGIN + path, { redirect: "manual", ...init, headers: { "CF-Connecting-IP": "1.1.1.1", ...init.headers } });
const b64 = (b) => b.toString("base64url");
async function open(change = {}) {
  const verifier = b64(randomBytes(32));
  const q = new URLSearchParams({ response_type: "code", client_id: CLAUDE, redirect_uri: BACK, state: "s1", scope: "ledger:read offline_access", resource: ORIGIN + "/mcp", code_challenge_method: "S256", code_challenge: b64(createHash("sha256").update(verifier).digest()), ...change });
  const res = await go("/authorize?" + q), html = await res.text();
  return { res, html, verifier, handle: html.match(/name="handle" value="([^"]+)"/)?.[1], cookie: (res.headers.get("Set-Cookie") || "").split(";")[0] };
}
const answer = (p, fields = {}, headers = {}) => go("/authorize", {
  method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN, Cookie: p.cookie, ...headers },
  body: new URLSearchParams({ handle: p.handle, decision: "approve", password: PASSWORD, name: "Claude", host: "claude.ai", ...fields }).toString(),
});
const token = (fields) => go("/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: CLAUDE, resource: ORIGIN + "/mcp", ...fields }).toString() });
async function connect() {
  const p = await open(), res = await answer(p);
  assert.equal(res.status, 302);
  const back = new URL(res.headers.get("Location"));
  assert.equal(back.origin + back.pathname, BACK); assert.equal(back.searchParams.get("state"), "s1");
  const t = await token({ grant_type: "authorization_code", code: back.searchParams.get("code"), redirect_uri: BACK, code_verifier: p.verifier });
  assert.equal(t.status, 200);
  return t.json();
}
async function rpc(access, method, params = {}) {
  const res = await go("/mcp", { method: "POST", headers: { Authorization: "Bearer " + access, "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.*)$/m)[1]) };
}
async function tool(access, name, args = {}) {
  const r = (await rpc(access, "tools/call", { name, arguments: args })).body.result;
  return { error: !!r.isError, text: r.content[0].text, data: r.isError ? null : JSON.parse(r.content[0].text) };
}
let rev = 0;
const put = (type, id, data) => db.prepare("INSERT INTO records (type, id, rev, data, received_at) VALUES (?, ?, ?, ?, '')").bind(type, id, ++rev, JSON.stringify({ id, updatedAt: "2026-12-01T00:00:00Z", updatedBy: "phone", deleted: false, deletedAt: null, ...data })).run();
const entry = (id, date, start, end, label, cat = null, more = {}) => put("entries", id, { date, start, end, label, cat, ...more });

test("without a token nothing is readable, and the answer tells Claude where to sign in", async () => {
  await entry("a", "2026-12-21", 60, 120, "SECRET");
  for (const h of [{}, { Authorization: "Bearer nope" }, { Authorization: "Bearer owner:a:b" }]) {
    const r = await go("/mcp", { method: "POST", headers: { "Content-Type": "application/json", ...h }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
    assert.equal(r.status, 401); assert.equal((await r.text()).includes("SECRET"), false);
    assert.match(r.headers.get("WWW-Authenticate"), /resource_metadata="https:\/\/hours\.test\/\.well-known\/oauth-protected-resource\/mcp"/);
  }
  const pr = await (await go("/.well-known/oauth-protected-resource/mcp")).json();
  assert.equal(pr.resource, ORIGIN + "/mcp"); assert.deepEqual(pr.authorization_servers, [ORIGIN]);
  const as = await (await go("/.well-known/oauth-authorization-server")).json();
  assert.equal(as.client_id_metadata_document_supported, true); // both needed for Claude to use its published identity
  assert.ok(as.token_endpoint_auth_methods_supported.includes("none"));
  assert.ok(as.code_challenge_methods_supported.includes("S256"));
  assert.equal(as.registration_endpoint, undefined);
});

test("the page names who is asking, cannot be framed, and does not leak the password", async () => {
  const p = await open();
  assert.equal(p.res.status, 200); assert.match(p.html, /Let Claude read your hours\?/); assert.match(p.html, /<strong>claude\.ai<\/strong>/);
  assert.equal(p.res.headers.get("X-Frame-Options"), "DENY");
  assert.equal(p.html.includes(PASSWORD), false);
});

test("any other app is stopped before the password field, whatever it calls itself", async () => {
  for (const change of [{ client_id: "https://evil.test/oauth/client", redirect_uri: "https://evil.test/cb" }, { client_id: "" }, { redirect_uri: "https://evil.test/cb" }]) {
    const p = await open(change);
    assert.notEqual(p.res.status, 200); assert.equal(p.html.includes('type="password"'), false);
    assert.equal((p.res.headers.get("Location") || "").includes("evil.test"), false);
  }
});

test("a wrong password gives nothing, the right one still works after it, and guessing locks out", async () => {
  const p = await open(), bad = await answer(p, { password: "nope" });
  assert.equal(bad.status, 401); assert.match(await bad.text(), /Wrong password/); assert.equal(bad.headers.get("Location"), null);
  assert.equal((await answer(p)).status, 302);
  for (let i = 0; i < 9; i++) await answer(p, { password: "nope" });
  assert.equal((await answer(await open())).status, 429);
  // the same limit guards the app's own sign-in, so this page is not a second set of guesses
  assert.equal((await go("/api/login", { method: "POST", headers: { Origin: ORIGIN }, body: JSON.stringify({ password: PASSWORD }) })).status, 429);
});

test("the form cannot be sent from another site, from another browser, or twice", async () => {
  const p = await open();
  assert.equal((await answer(p, {}, { Origin: "https://evil.test" })).status, 403);
  assert.equal((await answer({ ...p, cookie: "" })).status, 400);
  assert.equal((await answer(p)).status, 302);
  assert.equal((await answer(p)).status, 400);
});

test("Cancel sends Claude away without a code", async () => {
  const u = new URL((await answer(await open(), { decision: "deny", password: "" })).headers.get("Location"));
  assert.equal(u.searchParams.get("error"), "access_denied"); assert.equal(u.searchParams.get("code"), null);
});

test("a stolen code is useless without Claude's half of the secret", async () => {
  const p = await open(), code = new URL((await answer(p)).headers.get("Location")).searchParams.get("code");
  assert.equal((await token({ grant_type: "authorization_code", code, redirect_uri: BACK, code_verifier: b64(randomBytes(32)) })).status, 400);
});

test("Claude stays connected by refreshing; a changed password ends it", async () => {
  const t = await connect(), r = await token({ grant_type: "refresh_token", refresh_token: t.refresh_token });
  assert.equal(r.status, 200); const next = await r.json();
  assert.equal((await rpc(next.access_token, "tools/list")).status, 200);
  await mf.setOptions(config({ bindings: { APP_PASSWORD: "another long password" } }));
  try {
    const kv = await mf.getKVNamespace("OAUTH_KV");
    if (!(await kv.list()).keys.length) return assert.fail("storage was reset, so this would prove nothing");
    const cut = await token({ grant_type: "refresh_token", refresh_token: next.refresh_token });
    assert.equal(cut.status, 400); assert.equal((await cut.json()).error, "invalid_grant");
  } finally { await mf.setOptions(config()); db = await mf.getD1Database("DB"); }
});

test("Claude's token opens the connector only, never the app's own data routes", async () => {
  const t = await connect();
  for (const [m, path] of [["GET", "/api/changes?since=0"], ["POST", "/api/records"]]) {
    assert.equal((await go(path, { method: m, headers: { Authorization: "Bearer " + t.access_token, Origin: ORIGIN }, body: m === "POST" ? "{}" : undefined })).status, 401);
  }
});

test("every tool says it is read-only, and using them all changes nothing", async () => {
  await put("categories", "w", { name: "Work", color: "#fff" }); await entry("a", "2026-12-21", 60, 120, "x", "w");
  const dump = async () => JSON.stringify([(await db.prepare("SELECT * FROM records ORDER BY rev").all()).results, await db.prepare("SELECT * FROM counter").first()]);
  const t = await connect(), before = await dump(), list = (await rpc(t.access_token, "tools/list")).body.result.tools;
  assert.deepEqual(list.map((x) => x.name), ["get_week", "export_week", "compare_weeks", "search_entries"]);
  for (const x of list) { assert.equal(x.annotations.readOnlyHint, true); assert.equal((await tool(t.access_token, x.name)).error, false); }
  assert.equal(await dump(), before);
});

test("get_week: overlap once, midnight halves by date, deleted things stay out", async () => {
  await put("categories", "w", { name: "Work" }); await put("categories", "s", { name: "Sleep" }); await put("categories", "gone", { name: "Old", deleted: true });
  await entry("1", "2026-12-21", 540, 660, "Plan", "w"); await entry("2", "2026-12-21", 600, 720, "Podcast", null);
  await entry("3", "2026-12-27", 1380, 1440, "Sleep", "s"); await entry("4", "2026-12-28", 0, 420, "Sleep", "s");
  await entry("5", "2026-12-22", 0, 60, "Orphan", "gone"); await entry("6", "2026-12-22", 0, 600, null, null, { deleted: true });
  await put("verdicts", "2026-12-21|w", { verdict: "keep" }); await put("verdicts", "2026-12-21|s", { verdict: "compress" });
  await put("closeouts", "2026-12-21", { note: "Fine week", closedAt: "2026-12-28T08:00:00Z" });
  await put("dayHighlights", "2026-12-23", { text: "Lillejuleaften" }); await put("dayHighlights", "2026-12-29", { text: "other week" });
  const { access_token: a } = await connect(), { data: w } = await tool(a, "get_week", { date: "2026-12-24" });
  assert.equal(w.weekStart, "2026-12-21"); assert.equal(w.weekEnd, "2026-12-27");
  assert.equal(w.summary.loggedMinutes, 180 + 60 + 60); assert.equal(w.summary.unloggedMinutes, 10080 - 300); assert.equal(w.summary.doubleBookedMinutes, 60);
  assert.deepEqual(w.entries.map((e) => [e.date, e.start, e.end, e.label, e.category]), [
    ["2026-12-21", "09:00", "11:00", "Plan", "Work"], ["2026-12-21", "10:00", "12:00", "Podcast", null], ["2026-12-22", "00:00", "01:00", "Orphan", null], ["2026-12-27", "23:00", "24:00", "Sleep", "Sleep"]]);
  assert.deepEqual(w.categoryTotals.map((c) => [c.name, c.minutes, c.doubleBookedMinutes, c.verdict]), [["Work", 120, 60, "keep"], ["Sleep", 60, 0, null], [null, 180, 60, null]]);
  assert.equal(w.closeout.note, "Fine week"); assert.deepEqual(w.dayHighlights, [{ date: "2026-12-23", text: "Lillejuleaften" }]);
  assert.equal(JSON.stringify(w).includes("updatedBy"), false);
});

test("compare_weeks and search_entries agree with get_week, also in Danish letters", async () => {
  await put("categories", "t", { name: "Træning" });
  await entry("1", "2026-12-14", 60, 150, "Løb i ØSTRE anlæg", "t"); await entry("2", "2026-12-21", 60, 120, "Styrke", "t"); await entry("3", "2026-12-28", 60, 120, "Later", "t");
  const { access_token: a } = await connect(), c = (await tool(a, "compare_weeks", { weeks: 2, last: "2026-12-23" })).data;
  assert.deepEqual(c.weeks.map((w) => [w.weekStart, w.loggedHours, w.categories]), [["2026-12-14", 1.5, [{ name: "Træning", hours: 1.5, verdict: null }]], ["2026-12-21", 1, [{ name: "Træning", hours: 1, verdict: null }]]]);
  assert.deepEqual((await tool(a, "search_entries", { text: "østre" })).data.entries.map((e) => e.label), ["Løb i ØSTRE anlæg"]);
  const s = (await tool(a, "search_entries", { category: "TRÆNING", to: "2026-12-27", limit: 1 })).data;
  assert.equal(s.matches, 2); assert.equal(s.totalHours, 2.5); assert.deepEqual(s.entries.map((e) => e.label), ["Styrke"]);
  assert.match((await tool(a, "search_entries", { category: "Nope" })).text, /No category.*Træning/);
});

test("export_week: the link gives that week only, ends by itself, and cannot be guessed", async () => {
  await put("categories", "w", { name: "Work" }); await entry("1", "2026-12-21", 540, 600, "Plan", "w", { note: "hidden" }); await entry("2", "2026-12-28", 0, 60, "NEXT WEEK", "w");
  const { access_token: a } = await connect(), { data: link } = await tool(a, "export_week", { date: "2026-12-23" }), path = new URL(link.url).pathname;
  assert.equal(new URL(link.url).origin, ORIGIN); assert.equal(link.entryCount, 1);
  const res = await go(path), text = await res.text(); // no token, as another app would fetch it
  assert.equal(res.status, 200); assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(JSON.parse(text).entries.map((e) => e.label), ["Plan"]);
  for (const s of ["NEXT WEEK", "updatedBy", "hidden"]) assert.equal(text.includes(s), false);
  const kv = await mf.getKVNamespace("OAUTH_KV"), [k] = (await kv.list({ prefix: "week-file:" })).keys.filter((x) => x.name.endsWith(path.split("/").pop()));
  const left = k.expiration - Date.now() / 1000; assert.ok(left > 500 && left <= 601, "expires in " + left);
  assert.notEqual(path, new URL((await tool(a, "export_week", { date: "2026-12-23" })).data.url).pathname);
  for (const bad of ["/week-file/", "/week-file/" + "0".repeat(64), "/week-file/../" + k.name, path.slice(0, -1)]) assert.equal((await go(bad)).status, 404, bad);
  assert.equal((await go(path, { method: "POST", body: "x" })).status, 404);
  await kv.delete(k.name); assert.equal((await go(path)).status, 404);
});

test("nonsense arguments are refused, not guessed at", async () => {
  const { access_token: a } = await connect();
  for (const [n, x] of [["get_week", { date: "2026-02-30" }], ["export_week", { date: "../x" }], ["get_week", { date: "last week" }], ["compare_weeks", { weeks: 500 }], ["search_entries", { from: "' OR 1=1" }]]) {
    const r = (await rpc(a, "tools/call", { name: n, arguments: x })).body;
    assert.ok(r.error || r.result.isError, n + JSON.stringify(x));
  }
});

test("without its storage the connector is off and the app still answers", async () => {
  const m2 = new Miniflare(config({ kvNamespaces: [] }));
  try {
    assert.equal((await m2.dispatchFetch(ORIGIN + "/mcp", { method: "POST" })).status, 404);
    assert.equal((await m2.dispatchFetch(ORIGIN + "/api/changes")).status, 401);
  } finally { await m2.dispose(); }
});
