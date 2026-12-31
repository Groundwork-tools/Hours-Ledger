// The real app in two separate browsers against the real worker and a local database.
// Needs Playwright's Chromium. Fake data only. Run: npm run test:browser
const { chromium } = require("playwright"), http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert/strict");
const root = path.join(__dirname, "../.."), PASSWORD = "correct horse battery";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const net = { down: false, beforeWrite: null, loseAnswer: false };
let mf, server, base, browser, failed = 0;

async function start() {
  const { Miniflare, convertV4MiniflareOptions } = await import("miniflare");
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: fs.readFileSync(path.join(__dirname, "../src/worker.js"), "utf8"),
    compatibilityDate: "2026-12-01", d1Databases: ["DB"], bindings: { APP_PASSWORD: PASSWORD },
  }));
  const db = await mf.getD1Database("DB");
  for (const s of fs.readFileSync(path.join(__dirname, "../migrations/0001_records.sql"), "utf8").replace(/--.*$/gm, "").split(";").map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  server = http.createServer(async (q, r) => {
    const u = new URL(q.url, base);
    if (u.pathname.startsWith("/api/")) {
      if (net.down) return q.socket.destroy();
      const chunks = []; for await (const c of q) chunks.push(c);
      if (u.pathname === "/api/records" && net.beforeWrite) { const f = net.beforeWrite; net.beforeWrite = null; await f(); }
      const res = await mf.dispatchFetch(u.href, { method: q.method, headers: q.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
      const text = await res.text();
      if (u.pathname === "/api/records" && net.loseAnswer) { net.loseAnswer = false; return q.socket.destroy(); }
      const h = { "content-type": "application/json" }; if (res.headers.get("set-cookie")) h["set-cookie"] = res.headers.get("set-cookie");
      r.writeHead(res.status, h); return r.end(text);
    }
    const f = path.join(root, u.pathname === "/" ? "index.html" : u.pathname);
    if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "text/plain", "cache-control": "no-store" }); r.end(fs.readFileSync(f));
  });
  await new Promise((ok) => server.listen(0, ok));
  base = "http://localhost:" + server.address().port;
  browser = await chromium.launch();
  return db;
}
async function device() {
  const ctx = await browser.newContext(), page = await ctx.newPage(), outside = [];
  await ctx.route((u) => u.origin !== base, (x) => { outside.push(x.request().url()); x.abort(); });
  page.on("dialog", (d) => d.accept());
  page.on("pageerror", (e) => { failed++; console.log("PAGE ERROR", e.message); });
  await page.goto(base); await page.click("#introGo");
  return { ctx, page, outside };
}
// "Categories" and "Your data" are folded after every load: open them the way a person does
const unfold = async (page, id) => { if (!(await page.evaluate((i) => document.getElementById(i).open, id))) await page.click(`#${id} summary`); };
async function signIn(d, pw = PASSWORD) {
  await unfold(d.page, "dataFold"); // signed out, that tap already opens the sign-in, as any tap does
  if (!(await d.page.isVisible("#signinPassword"))) await d.page.click("#connectDrive");
  await d.page.fill("#signinPassword", pw); await d.page.click("#signinGo");
}
const button = (d, text, ms = 12000) => d.page.waitForFunction((t) => document.getElementById("connectDrive").textContent === t, text, { timeout: ms });
async function add(d, label, from = "09:00", to = "10:00") {
  await d.page.click("#addBtn, #fab >> visible=true"); await d.page.fill("#fLabel", label);
  await d.page.fill("#fStart", from); await d.page.fill("#fEnd", to); await d.page.click("#fSave");
}
const labels = (d) => d.page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("hours-ledger-v2") || "{\"entries\":{}}").entries).flat().map((e) => e.label).sort());
const has = (d, label, ms = 12000) => d.page.waitForFunction((l) => (localStorage.getItem("hours-ledger-v2") || "").includes(JSON.stringify(l)), label, { timeout: ms });
const wake = (d) => d.page.evaluate(() => window.dispatchEvent(new Event("focus")));
// ONLY="part of a name" runs just that step, with both devices signed in first
const ONLY = process.env.ONLY;
async function step(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  try { await fn(); console.log("ok   " + name); } catch (e) { failed++; console.log("FAIL " + name + "\n     " + String(e.message).split("\n").slice(0, 6).join("\n     ")); }
}

(async () => {
  const db = await start();
  const stored = async (label) => (await db.prepare("SELECT COUNT(*) n FROM records WHERE type='entries' AND data ->> 'label' = ? AND data ->> 'deleted' = 0").bind(label).first()).n;
  const phone = await device(), laptop = await device();
  if (ONLY) for (const d of [phone, laptop]) { await signIn(d); await button(d, "Sync: up to date"); }

  await step("without signing in, nothing is sent and entries still save on the device", async () => {
    await add(phone, "Before sync"); await has(phone, "Before sync");
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM records").first()).n, 0);
  });
  await step("a wrong password says so and does not turn sync on", async () => {
    await signIn(phone, "wrong"); await phone.page.waitForFunction(() => document.getElementById("signinError").textContent === "Wrong password.");
    await phone.page.click("#signinCancel"); assert.equal(await phone.page.textContent("#connectDrive"), "Turn on sync");
  });
  await step("phone signs in; the entry made before that reaches the database", async () => {
    await signIn(phone); await button(phone, "Sync: up to date"); assert.equal(await stored("Before sync"), 1);
  });
  await step("laptop signs in and gets it, with no duplicated categories", async () => {
    await signIn(laptop); await button(laptop, "Sync: up to date"); await has(laptop, "Before sync");
    const names = await laptop.page.evaluate(() => JSON.parse(localStorage.getItem("hours-ledger-v2")).categories.map((c) => c.name));
    assert.equal(new Set(names).size, names.length);
  });
  await step("both devices add an entry at the same time; both end up with both", async () => {
    await Promise.all([add(phone, "From phone", "11:00", "12:00"), add(laptop, "From laptop", "13:00", "14:00")]);
    for (let i = 0; i < 100 && (await stored("From phone")) + (await stored("From laptop")) < 2; i++) await phone.page.waitForTimeout(100);
    await wake(phone); await wake(laptop); await has(phone, "From laptop"); await has(laptop, "From phone");
  });
  await step("an open laptop shows a phone entry by itself, with no tap or reload", async () => {
    const t = Date.now(); await add(phone, "Appears alone", "14:00", "15:00"); await has(laptop, "Appears alone", 40000);
    const took = Date.now() - t; console.log("     after " + took + " ms"); assert.ok(took < 10000, "took " + took + " ms, wanted under 10 s");
  });
  await step("offline: the entry is kept through a reload and sent when the connection returns, with no tap", async () => {
    net.down = true; await add(phone, "In the metro", "15:00", "16:00");
    await button(phone, "Sync: failed"); await phone.page.reload(); await has(phone, "In the metro");
    assert.equal(await stored("In the metro"), 0); net.down = false;
    for (let i = 0; i < 200 && !(await stored("In the metro")); i++) await phone.page.waitForTimeout(100);
    assert.equal(await stored("In the metro"), 1);
  });
  await step("the answer to a save gets lost: the entry is stored once, not twice", async () => {
    await button(phone, "Sync: up to date"); net.loseAnswer = true; await add(phone, "Answer lost", "16:00", "17:00");
    // Chrome may resend by itself (then the server refuses the copy and the app merges) or the app retries; either way: once
    await phone.page.waitForTimeout(9000); await button(phone, "Sync: up to date");
    assert.equal(net.loseAnswer, false); assert.equal(await stored("Answer lost"), 1);
    assert.equal(await phone.page.evaluate(() => localStorage.getItem("hours-ledger-unsynced-v1")), null);
  });
  await step("the laptop changes a category while the phone is saving the same one: refused, merged, both agree", async () => {
    await wake(laptop); await has(laptop, "Answer lost"); await button(laptop, "Sync: up to date");
    const cat = await db.prepare("SELECT id, rev, data FROM records WHERE type='categories' AND data ->> 'deleted' = 0 LIMIT 1").first();
    const cookie = (await laptop.ctx.cookies()).map((c) => c.name + "=" + c.value).join("; ");
    const rename = async (page, name) => { await unfold(page, "catsFold"); await page.fill(`#cats [data-cat="${cat.id}"] .nm`, name); };
    let other;
    net.beforeWrite = async () => {
      const d = { ...JSON.parse(cat.data), name: "Laptop name", updatedAt: new Date(Date.now() + 60000).toISOString(), updatedBy: "laptop-x" };
      other = await (await mf.dispatchFetch(base + "/api/records", { method: "POST", headers: { Cookie: cookie, Origin: base }, body: JSON.stringify({ records: [{ type: "categories", id: cat.id, base: cat.rev, data: d }] }) })).json();
    };
    await rename(phone.page, "Phone name"); await has(phone, "Laptop name");
    assert.equal(other.saved.length, 1);
    await button(phone, "Sync: up to date");
    const now = await db.prepare("SELECT data ->> 'name' n FROM records WHERE type='categories' AND id=?").bind(cat.id).first();
    assert.equal(now.n, "Laptop name");
  });
  await step("undo on the phone removes the entry on the laptop too, and it stays gone", async () => {
    await add(phone, "Mistake", "17:00", "18:00"); await has(laptop, "Mistake", 40000);
    await phone.page.keyboard.press("Control+z");
    for (let i = 0; i < 100 && (await stored("Mistake")); i++) await phone.page.waitForTimeout(100);
    await wake(laptop); await laptop.page.waitForFunction(() => !localStorage.getItem("hours-ledger-v2").includes("Mistake"), null, { timeout: 12000 });
    await phone.page.reload(); await button(phone, "Sync: up to date"); await phone.page.waitForTimeout(3000);
    assert.equal((await labels(phone)).includes("Mistake"), false); assert.equal(await stored("Mistake"), 0);
  });
  await step("the two devices hold exactly the same entries", async () => assert.deepEqual(await labels(phone), await labels(laptop)));
  await step("once in step, an idle device writes nothing", async () => {
    await phone.page.waitForTimeout(3000); const a = (await db.prepare("SELECT rev FROM counter").first()).rev;
    await phone.page.reload(); await laptop.page.reload(); await phone.page.waitForTimeout(5000);
    assert.equal((await db.prepare("SELECT rev FROM counter").first()).rev, a);
  });
  await step("still signed in after a reload; signed out by the server, it says so, keeps the entry, and signing in sends it", async () => {
    await db.prepare("DELETE FROM logins").run(); await add(phone, "While signed out", "18:00", "19:00");
    await button(phone, "Sync: sign in again"); await has(phone, "While signed out");
    // still folded after the reload: the heading itself says so, and a tap on it opens the sign-in
    assert.equal(await phone.page.isVisible("#connectDrive"), false); assert.equal(await phone.page.isVisible("#statusText"), true);
    assert.match(await phone.page.textContent("#statusText"), /sign in/i);
    await phone.page.click("#dataFold summary"); await phone.page.fill("#signinPassword", PASSWORD); await phone.page.click("#signinGo");
    await button(phone, "Sync: up to date"); assert.equal(await stored("While signed out"), 1);
  });
  await step("moving in: a full history opened on the laptop, then the phone's slightly different copy, ends as one complete log on both", async () => {
    const T = "2026-10-01T10:00:00.000Z", names = ["Studies", "Work / income", "Sleep", "Muay Thai", "Errands / Shower ", "Reading"];
    const cats = names.map((name, i) => ({ id: "old" + i, name, color: "#2B52A1", updatedAt: "2026-08-14T10:00:00.000Z", updatedBy: "old-laptop" }));
    const entry = (i, extra) => ({ id: "h" + i, label: "Old entry " + i, cat: "old" + (i % 6), start: (i % 20) * 60, end: (i % 20) * 60 + 60, updatedAt: T, updatedBy: "old-laptop", ...extra });
    const day = (i) => new Date(Date.UTC(2026, 5, 1) + Math.floor(i / 20) * 864e5).toISOString().slice(0, 10);
    const copy = (change) => {
      const s = { version: 2, settings: { startHour: 6, endHour: 24 }, categories: cats, entries: {}, weeklyVerdicts: { "2026-09-28": { old0: "keep" } },
        verdictMeta: { "2026-09-28|old0": { updatedAt: T, updatedBy: "old-laptop" } }, weekCloseouts: { "2026-09-28": { note: "good week", closedAt: T, updatedAt: T, updatedBy: "old-laptop" } },
        deletedEntries: {}, deletedCategories: {}, deletedVerdicts: {}, driveConnected: true };
      for (let i = 0; i < 1000; i++) s.deletedEntries["x" + i] = { id: "x" + i, date: day(i), updatedAt: T, updatedBy: "old-laptop", deletedAt: T };
      for (let i = 0; i < 2600; i++) { const e = change(i); if (e) (s.entries[day(i)] = s.entries[day(i)] || []).push(e); }
      return { name: "copy.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(s)) };
    };
    const open = async (d, file) => {
      await d.page.setInputFiles("#fileInput", file); await button(d, "Sync: disconnected after import — tap to turn on");
      await unfold(d.page, "dataFold"); await d.page.click("#connectDrive"); await button(d, "Sync: up to date", 30000);
    };
    if (!ONLY) { // the step above signed the laptop out on the server
      await wake(laptop); await button(laptop, "Sync: sign in again"); await signIn(laptop); await button(laptop, "Sync: up to date");
    }
    // entry 1 never reached the laptop; entry 2 was edited later on the phone; entry 3 never reached the phone
    await open(laptop, copy((i) => (i === 1 ? null : entry(i))));
    await open(phone, copy((i) => (i === 3 ? null : entry(i, i === 2 ? { label: "Edited on phone", updatedAt: "2026-10-02T10:00:00.000Z", updatedBy: "old-phone" } : {}))));
    await wake(laptop); await has(laptop, "Old entry 1", 20000);
    const a = await labels(laptop), old = a.filter((l) => /^Old entry /.test(l));
    assert.deepEqual(await labels(phone), a); assert.equal(old.length, 2599); assert.equal(new Set(old).size, 2599);
    for (const l of ["Old entry 1", "Old entry 3", "Edited on phone"]) assert.equal(a.filter((x) => x === l).length, 1, l);
    const state = await laptop.page.evaluate(() => JSON.parse(localStorage.getItem("hours-ledger-v2")));
    const ids = new Set(state.categories.map((c) => c.id)), key = state.categories.map((c) => c.name.trim().toLowerCase());
    assert.equal(new Set(key).size, key.length, "a category is doubled");
    assert.equal(Object.values(state.entries).flat().filter((e) => /^h\d{1,4}$/.test(e.id) && !ids.has(e.cat)).length, 0, "an old entry lost its category");
    assert.equal(state.weekCloseouts["2026-09-28"].note, "good week"); assert.equal(Object.values(state.weeklyVerdicts["2026-09-28"])[0], "keep");
  });
  await step("nothing was sent to Google except the fonts", async () => {
    assert.deepEqual([...phone.outside, ...laptop.outside].filter((u) => !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)), []);
  });

  await browser.close(); server.close(); await mf.dispose();
  console.log(failed ? failed + " FAILED" : "ALL PASSED"); process.exit(failed ? 1 : 0);
})();
