// Marketplace + Admin server
// Single Express app serving:
//   /            -> public/index.html (главная как было, точь-в-точь)
//   /shop        -> public/shop.html  (маркетплейс)
//   /admin       -> public/admin.html (админ-панель, требует логин)
//   /api/*       -> JSON API
// All config is in config.json. No DB, only JSON files in /data.

const fs   = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const multer  = require("multer");

const ROOT = __dirname;
const CONFIG_PATH = path.join(ROOT, "config.json");
const DATA_DIR = path.join(ROOT, "data");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const DEPOSITS_FILE = path.join(DATA_DIR, "deposits.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function loadJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    console.error("Failed to read", file, e.message);
    return fallback;
  }
}
function saveJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

const config = loadJson(CONFIG_PATH, null);
if (!config) {
  console.error("config.json missing or invalid");
  process.exit(1);
}

let products = loadJson(PRODUCTS_FILE, []);
let users    = loadJson(USERS_FILE, {});      // { userKey: {balanceUsd, history:[]} }
let deposits = loadJson(DEPOSITS_FILE, []);   // requests created by users
let orders   = loadJson(ORDERS_FILE, []);

function persistProducts() { saveJson(PRODUCTS_FILE, products); }
function persistUsers()    { saveJson(USERS_FILE, users); }
function persistDeposits() { saveJson(DEPOSITS_FILE, deposits); }
function persistOrders()   { saveJson(ORDERS_FILE, orders); }

// =============== Telegram ===============
function tgSend(text, extra = {}) {
  const tg = config.telegram || {};
  if (!tg.botToken || !tg.adminChatId || tg.botToken.startsWith("PASTE")) {
    return Promise.resolve({ ok: false, skipped: true });
  }
  const payload = JSON.stringify({
    chat_id: tg.adminChatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...extra,
  });
  return new Promise((resolve) => {
    const req = https.request({
      method: "POST",
      hostname: "api.telegram.org",
      path: `/bot${tg.botToken}/sendMessage`,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
      },
    }, (res) => {
      let buf = "";
      res.on("data", (d) => buf += d);
      res.on("end", () => {
        try { resolve(JSON.parse(buf)); } catch { resolve({ ok: false, raw: buf }); }
      });
    });
    req.on("error", (e) => resolve({ ok: false, error: e.message }));
    req.write(payload);
    req.end();
  });
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// =============== Express ===============
const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: config.admin.sessionSecret || "dev-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", maxAge: 7 * 24 * 3600 * 1000 },
}));

// Static public assets
app.use("/uploads", express.static(UPLOADS_DIR, { maxAge: "1d" }));
app.use(express.static(path.join(ROOT, "public"), { extensions: ["html"] }));

// User identification by anonymous cookie (no Google required for balance)
app.use((req, res, next) => {
  let uid = req.cookies?.uid;
  if (!uid && req.headers.cookie) {
    const m = req.headers.cookie.match(/(?:^|;\s*)uid=([^;]+)/);
    if (m) uid = decodeURIComponent(m[1]);
  }
  if (!uid) {
    uid = "u_" + crypto.randomBytes(8).toString("hex");
    res.setHeader("Set-Cookie",
      `uid=${encodeURIComponent(uid)}; Path=/; Max-Age=${60*60*24*365*2}; SameSite=Lax`);
  }
  req.uid = uid;
  if (!users[uid]) {
    users[uid] = { balanceUsd: 0, createdAt: Date.now(), history: [] };
    persistUsers();
  }
  next();
});

// =============== Public API ===============
app.get("/api/config-public", (req, res) => {
  res.json({
    payments: {
      minUsd: config.payments.minUsd,
      tonWallet: config.payments.tonWallet,
      tonRateApi: config.payments.tonRateApi,
      rateInfoUrl: config.payments.rateInfoUrl,
      manualMethods: config.payments.manualMethods,
    },
    warnings: config.warnings,
  });
});

app.get("/api/me", (req, res) => {
  const u = users[req.uid] || { balanceUsd: 0, history: [] };
  res.json({ uid: req.uid, balanceUsd: u.balanceUsd, history: u.history.slice(-20) });
});

app.get("/api/products", (req, res) => {
  res.json(products);
});

// Visit-notify (called on page load)
app.post("/api/visit", async (req, res) => {
  if (!config.telegram.notifyOnVisit) return res.json({ ok: true, skipped: true });
  const b = req.body || {};
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").toString().split(",")[0].trim();
  const ua = req.headers["user-agent"] || "";
  const ref = req.headers["referer"] || b.referrer || "—";
  const u = users[req.uid] || {};
  const txt =
`🟢 <b>Открыта страница</b>
Page: <code>${escapeHtml(b.page || "/")}</code>
UID: <code>${escapeHtml(req.uid)}</code>
Balance: <b>$${(u.balanceUsd||0).toFixed(2)}</b>
URL: ${escapeHtml(b.url || "")}
Referrer: ${escapeHtml(ref)}
IP: <code>${escapeHtml(ip)}</code>
UA: ${escapeHtml(ua)}
Lang: ${escapeHtml(b.lang || "")}
Screen: ${escapeHtml(b.screen || "")}
TZ: ${escapeHtml(b.tz || "")}
Platform: ${escapeHtml(b.platform || "")}
Time: ${new Date().toISOString()}`;
  tgSend(txt).catch(() => {});
  res.json({ ok: true });
});

// User-initiated manual deposit (RUB / UAH)
app.post("/api/deposit-request", async (req, res) => {
  const { methodId, amountUsd, contact, note } = req.body || {};
  const m = (config.payments.manualMethods || []).find(x => x.id === methodId);
  if (!m) return res.status(400).json({ ok: false, error: "method_unknown" });
  const amt = Number(amountUsd);
  if (!Number.isFinite(amt) || amt <= 0)
    return res.status(400).json({ ok: false, error: "bad_amount" });

  const dep = {
    id: "d_" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
    uid: req.uid,
    method: m.id,
    methodLabel: m.label,
    currency: m.currency,
    amountUsd: amt,
    contact: String(contact || "").slice(0, 200),
    note: String(note || "").slice(0, 500),
    status: "pending",
    createdAt: Date.now(),
  };
  deposits.push(dep);
  persistDeposits();

  if (config.telegram.notifyOnDeposit) {
    tgSend(
`💸 <b>Заявка на пополнение</b>
ID: <code>${dep.id}</code>
UID: <code>${dep.uid}</code>
Метод: ${escapeHtml(dep.methodLabel)} (${dep.currency})
Сумма: <b>$${dep.amountUsd.toFixed(2)}</b>
Контакт: ${escapeHtml(dep.contact)}
Заметка: ${escapeHtml(dep.note)}`).catch(()=>{});
  }
  res.json({ ok: true, deposit: dep, instructions: m.instructions });
});

// User confirms TON payment (client side after sending tx)
app.post("/api/ton-paid", async (req, res) => {
  const { amountUsd, txHash, city, zip, productId } = req.body || {};
  const min = Number(config.payments.minUsd) || 15;
  const amt = Number(amountUsd);
  if (!Number.isFinite(amt) || amt < min)
    return res.status(400).json({ ok: false, error: `min_${min}` });
  if (!city || !zip)
    return res.status(400).json({ ok: false, error: "city_zip_required" });

  const order = {
    id: "o_" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
    uid: req.uid,
    type: productId ? "purchase" : "deposit",
    productId: productId || null,
    amountUsd: amt,
    txHash: String(txHash || "").slice(0, 200),
    city: String(city).slice(0, 200),
    zip: String(zip).slice(0, 50),
    status: "awaiting_admin",
    createdAt: Date.now(),
  };
  orders.push(order);
  persistOrders();

  if (config.telegram.notifyOnPurchase) {
    const product = productId ? products.find(p => p.id === productId) : null;
    tgSend(
`🟣 <b>TON оплата (заявка)</b>
ID: <code>${order.id}</code>
UID: <code>${order.uid}</code>
Тип: ${order.type}
Товар: ${escapeHtml(product?.title || "-")}
Сумма: <b>$${order.amountUsd.toFixed(2)}</b>
TX: <code>${escapeHtml(order.txHash)}</code>
Город: ${escapeHtml(order.city)}
Индекс: ${escapeHtml(order.zip)}`).catch(()=>{});
  }
  res.json({ ok: true, order });
});

// =============== Admin ===============
function requireAdmin(req, res, next) {
  if (req.session?.admin) return next();
  return res.status(401).json({ ok: false, error: "auth_required" });
}

app.post("/api/admin/login", (req, res) => {
  const { username, password } = req.body || {};
  if (username === config.admin.username && password === config.admin.password) {
    req.session.admin = true;
    return res.json({ ok: true });
  }
  res.status(401).json({ ok: false, error: "bad_credentials" });
});

app.post("/api/admin/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get("/api/admin/whoami", (req, res) => {
  res.json({ admin: !!req.session?.admin });
});

app.get("/api/admin/users", requireAdmin, (req, res) => {
  res.json(users);
});

app.post("/api/admin/users/:uid/balance", requireAdmin, (req, res) => {
  const uid = req.params.uid;
  const { delta, set, reason } = req.body || {};
  if (!users[uid]) users[uid] = { balanceUsd: 0, history: [] };
  if (typeof set === "number") users[uid].balanceUsd = Number(set);
  else if (typeof delta === "number") users[uid].balanceUsd = (users[uid].balanceUsd || 0) + Number(delta);
  users[uid].history = users[uid].history || [];
  users[uid].history.push({ ts: Date.now(), delta, set, reason: String(reason || "admin") });
  persistUsers();
  res.json({ ok: true, user: users[uid] });
});

app.get("/api/admin/deposits", requireAdmin, (req, res) => {
  res.json(deposits);
});

app.post("/api/admin/deposits/:id/approve", requireAdmin, (req, res) => {
  const dep = deposits.find(d => d.id === req.params.id);
  if (!dep) return res.status(404).json({ ok: false });
  dep.status = "approved";
  if (!users[dep.uid]) users[dep.uid] = { balanceUsd: 0, history: [] };
  users[dep.uid].balanceUsd = (users[dep.uid].balanceUsd || 0) + Number(dep.amountUsd);
  users[dep.uid].history = users[dep.uid].history || [];
  users[dep.uid].history.push({ ts: Date.now(), delta: Number(dep.amountUsd), reason: `deposit ${dep.id}` });
  persistDeposits(); persistUsers();
  res.json({ ok: true });
});

app.post("/api/admin/deposits/:id/reject", requireAdmin, (req, res) => {
  const dep = deposits.find(d => d.id === req.params.id);
  if (!dep) return res.status(404).json({ ok: false });
  dep.status = "rejected";
  persistDeposits();
  res.json({ ok: true });
});

app.get("/api/admin/orders", requireAdmin, (req, res) => {
  res.json(orders);
});

app.post("/api/admin/orders/:id/status", requireAdmin, (req, res) => {
  const o = orders.find(x => x.id === req.params.id);
  if (!o) return res.status(404).json({ ok: false });
  o.status = String(req.body.status || "done").slice(0, 40);
  persistOrders();
  res.json({ ok: true });
});

// Products CRUD with image upload
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOADS_DIR),
    filename: (req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-40);
      cb(null, Date.now() + "_" + crypto.randomBytes(3).toString("hex") + "_" + safe);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
});

app.get("/api/admin/products", requireAdmin, (req, res) => {
  res.json(products);
});

app.post("/api/admin/products", requireAdmin, upload.single("image"), (req, res) => {
  const { title, description, priceUsd } = req.body;
  if (!title || !priceUsd) return res.status(400).json({ ok: false, error: "title_price_required" });
  const p = {
    id: "p_" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex"),
    title: String(title).slice(0, 200),
    description: String(description || "").slice(0, 4000),
    priceUsd: Number(priceUsd),
    image: req.file ? "/uploads/" + req.file.filename : null,
    createdAt: Date.now(),
  };
  products.push(p);
  persistProducts();
  res.json({ ok: true, product: p });
});

app.put("/api/admin/products/:id", requireAdmin, upload.single("image"), (req, res) => {
  const p = products.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ ok: false });
  if (req.body.title)       p.title = String(req.body.title).slice(0, 200);
  if (req.body.description) p.description = String(req.body.description).slice(0, 4000);
  if (req.body.priceUsd)    p.priceUsd = Number(req.body.priceUsd);
  if (req.file)             p.image = "/uploads/" + req.file.filename;
  persistProducts();
  res.json({ ok: true, product: p });
});

app.delete("/api/admin/products/:id", requireAdmin, (req, res) => {
  const i = products.findIndex(x => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ ok: false });
  products.splice(i, 1);
  persistProducts();
  res.json({ ok: true });
});

// =============== Routes ===============
app.get("/", (req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));
app.get("/shop", (req, res) => res.sendFile(path.join(ROOT, "public", "shop.html")));
app.get("/admin", (req, res) => res.sendFile(path.join(ROOT, "public", "admin.html")));

const PORT = config.server.port || 8787;
const HOST = config.server.host || "127.0.0.1";
http.createServer(app).listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
