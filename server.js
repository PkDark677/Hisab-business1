const express = require("express");
const { Pool } = require("pg");
const crypto = require("crypto");
const {
  ACCOUNTS, sumBalances, makeSimplePosting, makeShamPosting,
  makeLoanPosting, makeExchangePosting
} = require("./ledger");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

const schema = `
CREATE TABLE IF NOT EXISTS opening_balances (
  account TEXT PRIMARY KEY,
  amount NUMERIC(20,2) NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS postings (
  id BIGSERIAL PRIMARY KEY,
  transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  account TEXT NOT NULL,
  amount NUMERIC(20,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS postings_account_idx ON postings(account);
CREATE INDEX IF NOT EXISTS transactions_created_idx ON transactions(created_at DESC);
`;

async function initDb() {
  await pool.query(schema);
  for (const a of ACCOUNTS) {
    await pool.query("INSERT INTO opening_balances(account, amount) VALUES($1,0) ON CONFLICT(account) DO NOTHING", [a]);
  }
  await pool.query("INSERT INTO settings(key,value) VALUES('usd_syp_rate','0') ON CONFLICT(key) DO NOTHING");
  await pool.query("INSERT INTO settings(key,value) VALUES('setup_completed','false') ON CONFLICT(key) DO NOTHING");
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

function auth(req, res, next) {
  if (req.path === "/api/health") return next();
  const expected = process.env.APP_PASSWORD;
  if (!expected) return res.status(503).json({ error: "APP_PASSWORD is not configured. Set it in Render environment variables." });
  const header = req.headers.authorization || "";
  const token = header.startsWith("Basic ") ? header.slice(6) : "";
  let supplied = "";
  try { supplied = Buffer.from(token, "base64").toString("utf8").split(":").slice(1).join(":"); } catch {}
  if (!safeEqual(supplied, expected)) {
    res.set("WWW-Authenticate", 'Basic realm="Hisab Business", charset="UTF-8"');
    return res.status(401).send("Authentication required");
  }
  next();
}
app.use(auth);
app.use(express.static("public"));

async function getState() {
  const [openingRows, postingRows, settingRows, txRows] = await Promise.all([
    pool.query("SELECT account, amount FROM opening_balances"),
    pool.query("SELECT account, amount FROM postings"),
    pool.query("SELECT key, value FROM settings"),
    pool.query(`SELECT t.id,t.kind,t.title,t.note,t.details,t.created_at,
      COALESCE(json_agg(json_build_object('account',p.account,'amount',p.amount))
      FILTER (WHERE p.id IS NOT NULL),'[]') AS postings
      FROM transactions t LEFT JOIN postings p ON p.transaction_id=t.id
      GROUP BY t.id ORDER BY t.created_at DESC LIMIT 300`)
  ]);
  const opening = Object.fromEntries(openingRows.rows.map(r => [r.account, Number(r.amount)]));
  const postings = postingRows.rows.map(r => ({ account: r.account, amount: Number(r.amount) }));
  const settings = Object.fromEntries(settingRows.rows.map(r => [r.key, r.value]));
  return {
    balances: sumBalances(opening, postings),
    opening,
    settings,
    transactions: txRows.rows.map(r => ({ ...r, id: Number(r.id), postings: r.postings.map(p => ({...p, amount: Number(p.amount)})) }))
  };
}

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.get("/api/bootstrap", async (_req, res, next) => {
  try {
    const state = await getState();
    const count = await pool.query("SELECT COUNT(*)::int AS n FROM transactions");
    const hasSetup = state.settings.setup_completed === "true" || count.rows[0].n > 0;
    res.json({ ...state, hasSetup });
  } catch (e) { next(e); }
});

app.post("/api/setup", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const values = req.body || {};
    await client.query("BEGIN");
    const count = await client.query("SELECT COUNT(*)::int AS n FROM transactions");
    const existing = await client.query("SELECT COUNT(*)::int AS n FROM opening_balances WHERE amount <> 0");
    if (count.rows[0].n || existing.rows[0].n) throw new Error("تم إعداد الأرصدة مسبقاً");
    for (const a of ACCOUNTS) {
      const n = Number(values[a] || 0);
      if (!Number.isFinite(n) || n < 0) throw new Error("قيمة الرصيد غير صحيحة");
      await client.query("UPDATE opening_balances SET amount=$1 WHERE account=$2", [n, a]);
    }
    await client.query("UPDATE settings SET value='true' WHERE key='setup_completed'");
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (e) { await client.query("ROLLBACK"); res.status(400).json({ error: e.message }); }
  finally { client.release(); }
});

app.put("/api/settings/rate", async (req, res, next) => {
  try {
    const rate = Number(req.body.rate);
    if (!Number.isFinite(rate) || rate <= 0) return res.status(400).json({ error: "سعر الصرف يجب أن يكون أكبر من صفر" });
    await pool.query("INSERT INTO settings(key,value) VALUES('usd_syp_rate',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", [String(rate)]);
    res.json({ ok: true, rate });
  } catch (e) { next(e); }
});

function validateText(v, max = 180) {
  const s = String(v || "").trim();
  if (s.length > max) throw new Error("النص طويل جداً");
  return s;
}

async function insertTransaction(client, { kind, title, note, details, postings }) {
  const t = await client.query(
    "INSERT INTO transactions(kind,title,note,details) VALUES($1,$2,$3,$4) RETURNING id",
    [kind, title, note, details || {}]
  );
  for (const p of postings) {
    if (!ACCOUNTS.includes(p.account) || !Number.isFinite(Number(p.amount))) throw new Error("قيد مالي غير صحيح");
    await client.query("INSERT INTO postings(transaction_id,account,amount) VALUES($1,$2,$3)", [t.rows[0].id, p.account, p.amount]);
  }
  return t.rows[0].id;
}

app.post("/api/transactions", async (req, res) => {
  const client = await pool.connect();
  try {
    const b = req.body || {};
    const kind = validateText(b.kind, 40);
    const title = validateText(b.title, 120);
    const note = validateText(b.note, 500);
    if (!title) throw new Error("أدخل وصف العملية");
    let postings;
    if (kind === "sham") {
      postings = makeShamPosting({ amount: b.amount, currency: b.currency, direction: b.direction });
    } else if (kind === "loan") {
      postings = makeLoanPosting({ amount: b.amount, currency: b.currency, direction: b.direction });
    } else if (kind === "exchange") {
      postings = makeExchangePosting(b);
    } else {
      postings = makeSimplePosting({ amount: b.amount, currency: b.currency, wallet: b.wallet || "cash", direction: b.direction });
    }
    await client.query("BEGIN");
    const id = await insertTransaction(client, { kind, title, note, details: b.details || {}, postings });
    await client.query("COMMIT");
    res.json({ ok: true, id });
  } catch (e) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: e.message || "تعذر حفظ العملية" });
  } finally { client.release(); }
});

app.put("/api/transactions/:id", async (req, res) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id), b = req.body || {};
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("رقم العملية غير صحيح");
    const kind = validateText(b.kind, 40), title = validateText(b.title, 120), note = validateText(b.note, 500);
    if (!title) throw new Error("أدخل وصف العملية");
    let postings;
    if (kind === "sham") postings = makeShamPosting({ amount: b.amount, currency: b.currency, direction: b.direction });
    else if (kind === "loan") postings = makeLoanPosting({ amount: b.amount, currency: b.currency, direction: b.direction });
    else if (kind === "exchange") postings = makeExchangePosting(b);
    else postings = makeSimplePosting({ amount: b.amount, currency: b.currency, wallet: b.wallet || "cash", direction: b.direction });
    await client.query("BEGIN");
    const exists = await client.query("SELECT id FROM transactions WHERE id=$1 FOR UPDATE", [id]);
    if (!exists.rowCount) throw new Error("العملية غير موجودة");
    await client.query("UPDATE transactions SET kind=$1,title=$2,note=$3,details=$4,updated_at=NOW() WHERE id=$5", [kind,title,note,b.details || {},id]);
    await client.query("DELETE FROM postings WHERE transaction_id=$1", [id]);
    for (const p of postings) await client.query("INSERT INTO postings(transaction_id,account,amount) VALUES($1,$2,$3)", [id,p.account,p.amount]);
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK");
    res.status(400).json({ error: e.message || "تعذر تعديل العملية" });
  } finally { client.release(); }
});

app.delete("/api/transactions/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: "رقم العملية غير صحيح" });
    const result = await pool.query("DELETE FROM transactions WHERE id=$1", [id]);
    if (!result.rowCount) return res.status(404).json({ error: "العملية غير موجودة" });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: "تعذر حذف العملية" }); }
});

app.get("/api/transactions", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").slice(0,100);
    const rows = await pool.query(
      `SELECT t.id,t.kind,t.title,t.note,t.details,t.created_at,
       COALESCE(json_agg(json_build_object('account',p.account,'amount',p.amount))
       FILTER (WHERE p.id IS NOT NULL),'[]') AS postings
       FROM transactions t LEFT JOIN postings p ON p.transaction_id=t.id
       WHERE ($1='' OR t.title ILIKE '%'||$1||'%' OR t.note ILIKE '%'||$1||'%')
       GROUP BY t.id ORDER BY t.created_at DESC LIMIT 300`, [q]
    );
    res.json(rows.rows.map(r => ({...r,id:Number(r.id),postings:r.postings.map(p=>({...p,amount:Number(p.amount)}))})));
  } catch (e) { next(e); }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "حدث خطأ في الخادم. تحقق من إعدادات قاعدة البيانات." });
});

const port = Number(process.env.PORT || 3000);
initDb().then(() => app.listen(port, () => console.log(`Hisab Business listening on ${port}`)))
  .catch(err => { console.error("Database initialization failed:", err); process.exit(1); });

module.exports = app;
