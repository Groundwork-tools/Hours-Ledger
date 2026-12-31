/* The Hours Ledger server: stores records and says who may read them. It never merges.
   Merging stays in app.js (mergeRecords), where its tests are.

   The one rule it enforces (hard rule 7): a record is only overwritten by a device that has
   seen the version it is replacing. Every write names the rev it was based on; if the stored
   rev is different, that record is refused and the device has to pull and merge first.

   POST /api/login    {password}            -> sets the login cookie
   POST /api/logout
   GET  /api/changes?since=REV              -> {records:[{type,id,rev,data}], rev, more}
   POST /api/records  {records:[{type,id,base,data}]} -> {saved:[{type,id,rev}], refused:[{type,id}]} */

const TYPES = new Set(["entries", "categories", "verdicts", "closeouts", "dayHighlights", "sessions"]);
const PAGE = 1000;            // records per pull
const MAX_WRITE = 500;        // records per push
const MAX_RECORD = 20000;     // characters of JSON
const MAX_BODY = 4000000;     // characters of JSON
const DAY = 86400;
const LOGIN_DAYS = 400;       // the longest a browser keeps a cookie; renewed while in use
const FAIL_WINDOW = 900;      // seconds
const FAIL_PER_IP = 10;
const FAIL_TOTAL = 100;
const COOKIE = "__Host-hl";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS ? env.ASSETS.fetch(request) : json({ error: "not found" }, 404);
    try {
      return await api(request, env, url);
    } catch (e) {
      console.error(e);
      return json({ error: "server error" }, 500);
    }
  },
};

async function api(request, env, url) {
  const route = request.method + " " + url.pathname;
  if (request.method === "POST") {
    // another website can't make this browser write or sign in here
    if (request.headers.get("Origin") !== url.origin) return json({ error: "wrong origin" }, 403);
  }
  if (route === "POST /api/login") return login(request, env);

  const session = await readLogin(request, env);
  if (!session) return json({ error: "not signed in" }, 401);

  let res;
  if (route === "GET /api/changes") res = await changes(url, env);
  else if (route === "POST /api/records") res = await write(request, env);
  else if (route === "POST /api/logout") {
    await env.DB.prepare("DELETE FROM logins WHERE token_hash = ?").bind(session.hash).run();
    return json({ ok: true }, 200, cookie("", 0));
  } else return json({ error: "not found" }, 404);

  if (session.renew) res.headers.append("Set-Cookie", cookie(session.token, LOGIN_DAYS * DAY));
  return res;
}

/* ---------- sign-in ---------- */
/* One guess limit for every place that takes the password: this sign-in and the page that
   lets Claude in (claude.js). Returns null when the password is right. */
export async function refusePassword(given, request, env) {
  if (!env.APP_PASSWORD || env.APP_PASSWORD.length < 12) return { error: "no password set on the server", status: 503 };
  const now = seconds(), ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const fails = await env.DB.prepare(
    "SELECT COUNT(*) AS total, COALESCE(SUM(ip = ?1), 0) AS mine FROM login_failures WHERE at > ?2"
  ).bind(ip, now - FAIL_WINDOW).first();
  if (fails.mine >= FAIL_PER_IP || fails.total >= FAIL_TOTAL) return { error: "too many attempts", status: 429 };
  if (await sameText(given, env.APP_PASSWORD)) return null;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM login_failures WHERE at <= ?").bind(now - FAIL_WINDOW),
    env.DB.prepare("INSERT INTO login_failures (at, ip) VALUES (?, ?)").bind(now, ip),
  ]);
  return { error: "wrong password", status: 401 };
}

async function login(request, env) {
  const body = await readJson(request, 2000);
  const refused = await refusePassword(body && typeof body.password === "string" ? body.password : "", request, env);
  if (refused) return json({ error: refused.error }, refused.status);
  const now = seconds();
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM logins WHERE seen_at <= ?").bind(now - LOGIN_DAYS * DAY),
    env.DB.prepare("INSERT INTO logins (token_hash, created_at, seen_at) VALUES (?, ?, ?)").bind(await sha256(token), now, now),
  ]);
  return json({ ok: true }, 200, cookie(token, LOGIN_DAYS * DAY));
}

async function readLogin(request, env) {
  const m = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)__Host-hl=([0-9a-f]{64})(?:;|$)/);
  if (!m) return null;
  const hash = await sha256(m[1]), now = seconds();
  const row = await env.DB.prepare("SELECT seen_at FROM logins WHERE token_hash = ?").bind(hash).first();
  if (!row || row.seen_at <= now - LOGIN_DAYS * DAY) return null;
  const renew = row.seen_at < now - DAY; // at most one write a day per device
  if (renew) await env.DB.prepare("UPDATE logins SET seen_at = ? WHERE token_hash = ?").bind(now, hash).run();
  return { token: m[1], hash, renew };
}

function cookie(value, maxAge) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

/* ---------- records ---------- */
async function changes(url, env) {
  const since = Number(url.searchParams.get("since") || 0);
  if (!Number.isSafeInteger(since) || since < 0) return json({ error: "bad since" }, 400);
  const { results } = await env.DB.prepare(
    "SELECT type, id, rev, data FROM records WHERE rev > ? ORDER BY rev LIMIT ?"
  ).bind(since, PAGE + 1).all();
  const more = results.length > PAGE;
  const page = more ? results.slice(0, PAGE) : results;
  return json({
    records: page.map((r) => ({ type: r.type, id: r.id, rev: r.rev, data: JSON.parse(r.data) })),
    rev: page.length ? page[page.length - 1].rev : since,
    more,
  });
}

async function write(request, env) {
  const body = await readJson(request, MAX_BODY);
  const records = body && body.records;
  if (!Array.isArray(records) || !records.length || records.length > MAX_WRITE) return json({ error: `send 1 to ${MAX_WRITE} records` }, 400);
  const seen = new Set(), rows = [];
  for (const r of records) {
    const bad = whyBad(r, seen);
    if (bad) return json({ error: bad }, 400); // all or nothing: nothing has been written yet
    rows.push({ t: r.type, i: r.id, b: r.base, d: JSON.stringify(r.data) });
  }
  /* One transaction, and D1 runs one write at a time, so nothing can slip in between the
     check of `base` and the write. */
  const out = await env.DB.batch([
    env.DB.prepare("SELECT rev FROM counter"),
    env.DB.prepare(
      `INSERT INTO records (type, id, rev, data, received_at)
       SELECT j.value ->> 't', j.value ->> 'i', (SELECT rev FROM counter) + j.key + 1, j.value ->> 'd', ?2
       FROM json_each(?1) AS j
       LEFT JOIN records AS r ON r.type = j.value ->> 't' AND r.id = j.value ->> 'i'
       WHERE COALESCE(r.rev, 0) = j.value ->> 'b'
       ON CONFLICT (type, id) DO UPDATE SET rev = excluded.rev, data = excluded.data, received_at = excluded.received_at`
    ).bind(JSON.stringify(rows), new Date().toISOString()),
    env.DB.prepare("SELECT type, id, rev FROM records WHERE rev > (SELECT rev FROM counter) ORDER BY rev"),
    env.DB.prepare("UPDATE counter SET rev = rev + ?").bind(rows.length),
  ]);
  const saved = out[2].results, ok = new Set(saved.map((r) => r.type + "\n" + r.id));
  return json({ saved, refused: rows.filter((r) => !ok.has(r.t + "\n" + r.i)).map((r) => ({ type: r.t, id: r.i })) });
}

function whyBad(r, seen) {
  if (!r || typeof r !== "object") return "a record is not an object";
  if (!TYPES.has(r.type)) return "unknown record type";
  if (typeof r.id !== "string" || !r.id || r.id.length > 200) return "bad record id";
  if (!Number.isSafeInteger(r.base) || r.base < 0) return "bad base";
  const d = r.data;
  if (!d || typeof d !== "object" || Array.isArray(d) || d.id !== r.id) return "record data does not match its id";
  if (typeof d.updatedAt !== "string" || !Number.isFinite(Date.parse(d.updatedAt)) || typeof d.updatedBy !== "string") return "record has no edit stamp";
  if (typeof d.deleted !== "boolean") return "record does not say whether it is deleted";
  if (JSON.stringify(d).length > MAX_RECORD) return "record too large";
  const key = r.type + "\n" + r.id;
  if (seen.has(key)) return "same record twice";
  seen.add(key);
  return null;
}

/* ---------- small helpers ---------- */
function json(body, status = 200, setCookie) {
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
  if (setCookie) headers.append("Set-Cookie", setCookie);
  return new Response(JSON.stringify(body), { status, headers });
}
async function readJson(request, max) {
  const text = await request.text();
  if (text.length > max) return null;
  try { return JSON.parse(text); } catch { return null; }
}
const seconds = () => Math.floor(Date.now() / 1000);
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
async function digest(text) { return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))); }
async function sha256(text) { return hex(await digest(text)); }
async function sameText(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
