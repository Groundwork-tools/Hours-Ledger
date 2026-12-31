// The real app logs random weeks and syncs them; what Claude then reads must equal the app's own
// "Export week" file. Also clicks through the real sign-in page. Fake data only. (npm run test:browser)
const { chromium } = require("playwright"), http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert/strict"), crypto = require("crypto");
const root = path.join(__dirname, "../.."), PASSWORD = "correct horse battery", SHOTS = process.env.SHOTS;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata", BACK = "https://claude.ai/api/mcp/auth_callback";

// a messy ledger: overlaps, same-category overlaps, midnight ends, deleted and missing categories
let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
function ledger() {
  const categories = ["Work", "Søvn", "Træning", "Rest & <play>"].map((name, i) => ({ id: "c" + i, name, color: "#336699" })), entries = {};
  for (let d = 0; d < 28; d++) {
    const date = new Date(Date.UTC(2026, 10, 30 + d)).toISOString().slice(0, 10); entries[date] = [];
    for (let i = rnd(9); i > 0; i--) { const start = rnd(47) * 30 + rnd(3), end = Math.min(1440, start + 1 + rnd(300)); entries[date].push({ id: date + i, label: ["Plan", "Løb", "\"quoted\"", ""][rnd(4)], cat: ["c0", "c1", "c2", "c3", null, "deleted-long-ago"][rnd(6)], start, end }); }
  }
  return { version: 2, settings: { startHour: 6, endHour: 24 }, categories, entries,
    weeklyVerdicts: { "2026-12-07": { c0: "increase", c2: "cut" }, "2026-12-14": { c1: "keep" } }, weekCloseouts: { "2026-12-07": { note: "Too much work", closedAt: "2026-12-14T08:00:00.000Z" } } };
}

(async () => {
  const { Miniflare, Response, convertV4MiniflareOptions } = await import("miniflare"), { build } = await import("esbuild");
  const script = (await build({ entryPoints: [path.join(__dirname, "../src/index.js")], bundle: true, write: false, format: "esm", target: "es2024", conditions: ["workerd", "worker"], external: ["cloudflare:*", "node:*"], logLevel: "error" })).outputFiles[0].text;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script, compatibilityDate: "2026-12-01", compatibilityFlags: ["global_fetch_strictly_public"], d1Databases: ["DB"], kvNamespaces: ["OAUTH_KV"], bindings: { APP_PASSWORD: PASSWORD },
    outboundService: (r) => (r.url === CLAUDE ? Response.json({ client_id: CLAUDE, client_name: "Claude", redirect_uris: [BACK], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) : new Response("no", { status: 404 })),
  }));
  const db = await mf.getD1Database("DB");
  for (const s of fs.readFileSync(path.join(__dirname, "../migrations/0001_records.sql"), "utf8").replace(/--.*$/gm, "").split(";").map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  let base;
  const server = http.createServer(async (q, r) => {
    const u = new URL(q.url, base), f = path.join(root, u.pathname === "/" ? "index.html" : u.pathname);
    if (/^\/(api\/|mcp|authorize|week-file\/|oauth\/|\.well-known\/)/.test(u.pathname)) {
      const chunks = []; for await (const c of q) chunks.push(c);
      const res = await mf.dispatchFetch(u.href, { method: q.method, headers: q.headers, redirect: "manual", body: chunks.length ? Buffer.concat(chunks) : undefined });
      const h = {}; for (const [k, v] of res.headers) if (!/^(set-cookie|content-length|transfer-encoding|content-encoding)$/.test(k)) h[k] = v;
      h["set-cookie"] = res.headers.getSetCookie(); r.writeHead(res.status, h); return r.end(Buffer.from(await res.arrayBuffer()));
    }
    if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "text/plain", "cache-control": "no-store" }); r.end(fs.readFileSync(f));
  });
  await new Promise((ok) => server.listen(0, ok)); base = "http://localhost:" + server.address().port;
  const browser = await chromium.launch({ args: ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"] }), ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, acceptDownloads: true }), page = await ctx.newPage();
  await ctx.route((u) => u.origin !== base, (x) => x.abort()); // redirects slip past this, hence the resolver rule above
  page.on("dialog", (d) => d.accept());
  await page.clock.install({ time: new Date("2026-12-31T12:00:00") }); await page.clock.resume();

  // 1. the app, with the messy ledger, synced through its own code
  await page.goto(base); await page.evaluate((s) => { localStorage.setItem("hours-ledger-v2", JSON.stringify(s)); localStorage.setItem("hours-ledger-seen", "1"); }, ledger());
  await page.reload(); if (await page.isVisible("#introGo")) await page.click("#introGo");
  await page.click("#dataFold summary"); await page.click("#connectDrive"); await page.fill("#signinPassword", PASSWORD); await page.click("#signinGo");
  await page.waitForFunction(() => document.getElementById("connectDrive").textContent === "Sync: up to date", null, { timeout: 15000 });

  // 2. Claude's sign-in, clicked through
  const verifier = crypto.randomBytes(32).toString("base64url"), tab = await ctx.newPage();
  await tab.goto(base + "/authorize?" + new URLSearchParams({ response_type: "code", client_id: CLAUDE, redirect_uri: BACK, state: "s", scope: "ledger:read", resource: base + "/mcp", code_challenge_method: "S256", code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url") }));
  if (SHOTS) await tab.screenshot({ path: SHOTS + "/connect.png" });
  await tab.fill("#password", "wrong"); await tab.click("text=Allow reading"); await tab.waitForSelector("text=Wrong password.");
  if (SHOTS) await tab.screenshot({ path: SHOTS + "/connect-wrong.png" });
  await tab.fill("#password", PASSWORD);
  const [sentBack] = await Promise.all([tab.waitForRequest((r) => r.url().startsWith(BACK)), tab.click("text=Allow reading")]);
  const code = new URL(sentBack.url()).searchParams.get("code");
  console.log("ok   the sign-in page works in a real browser");
  const t = await (await fetch(base + "/oauth/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", client_id: CLAUDE, code, redirect_uri: BACK, code_verifier: verifier }) })).json();
  const call = async (name, date) => {
    const r = await (await fetch(base + "/mcp", { method: "POST", headers: { Authorization: "Bearer " + t.access_token, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { date } } }) })).text();
    return JSON.parse(JSON.parse(r.startsWith("{") ? r : r.match(/^data: (.*)$/m)[1]).result.content[0].text);
  };

  // 3. week by week, back from the current one
  let compared = 0, seen = 0;
  for (let i = 0; i < 5; i++) {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("text=Export week")]);
    const app = JSON.parse(fs.readFileSync(await dl.path(), "utf8")), mine = await call("get_week", app.weekStart), pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
    const sum = Object.keys(mine.summary); assert.deepEqual(mine.summary, pick(app.summary, sum));
    const row = ["id", "name", "minutes", "hours", "doubleBookedMinutes", "verdict"], byId = (a, b) => (String(a.id) < String(b.id) ? -1 : 1);
    assert.deepEqual([...mine.categoryTotals].sort(byId), app.categoryTotals.map((c) => pick(c, row)).sort(byId));
    const line = (e) => [e.date, e.weekday, e.start, e.end, e.minutes ?? e.durationMinutes, e.label, e.category && e.category.name !== undefined ? e.category.name : e.category].join("|");
    assert.deepEqual(mine.entries.map(line).sort(), app.entries.map(line).sort()); assert.deepEqual(mine.closeout, app.closeout);
    // the file behind the link: identical to the download, apart from the export time and the order of the categories
    const link = await call("export_week", app.weekStart), got = await fetch(link.url), file = await got.json(), same = (f) => ({ ...f, exportedAt: 0, categoryTotals: [...f.categoryTotals].sort(byId) });
    assert.deepEqual(same(file), same(app)); assert.deepEqual(Object.keys(file), Object.keys(app)); assert.equal(link.entryCount, app.entries.length); assert.equal(got.headers.get("content-disposition"), `attachment; filename="${dl.suggestedFilename()}"`);
    compared++; seen += app.entries.length;
    await page.click("#prev");
  }
  assert.ok(seen > 60, "too few entries to mean anything: " + seen);
  console.log(`ok   ${compared} weeks, ${seen} entries: Claude's figures equal the app's own export`);
  await browser.close(); server.close(); await mf.dispose(); console.log("ALL PASSED");
})().catch((e) => { console.log("FAIL", e.message); process.exit(1); });
