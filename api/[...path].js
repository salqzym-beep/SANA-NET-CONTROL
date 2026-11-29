const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");

const ADMIN_UID = "0pBbrIWNTSNLk0MpWSbJilYVJKD";

function getAdminApp() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON environment variable");
  let serviceAccount;
  try {
    serviceAccount = JSON.parse(raw);
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON must contain valid JSON");
  }
  if (serviceAccount.private_key) {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, "\n");
  }
  return initializeApp({
    credential: cert(serviceAccount),
    projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id
  });
}

function reply(res, status, body) {
  return res.status(status).json(body);
}

function validRouterId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{3,64}$/.test(value);
}

function validPoolId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method === "OPTIONS") {
    res.setHeader("Allow", "GET, POST, OPTIONS");
    return res.status(204).end();
  }

  const queryPath = Array.isArray(req.query.path)
    ? req.query.path.join("/")
    : String(req.query.path || "");
  const urlPath = String(req.url || "").split("?")[0];
  const routePath = queryPath || urlPath.replace(/^\/api\/?/, "");
  const path = "/" + routePath.replace(/^\/+|\/+$/g, "");

  if (path === "/health" && req.method === "GET") {
    return reply(res, 200, {
      ok: true,
      service: "SANA NET Vercel API",
      status: "ready",
      database: "firebase-admin",
      routerIntegration: "outbound-agent-heartbeat"
    });
  }

  if (!["GET", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST, OPTIONS");
    return reply(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED", message: "طريقة الطلب غير مدعومة." });
  }

  try {
    const app = getAdminApp();
    const db = getFirestore(app);
    const authHeader = req.headers.authorization || "";

    if (req.method === "POST" && path === "/router-agent/heartbeat") {
      const routerTokenMatch = authHeader.match(/^Bearer\\s+(.+)$/i);
      const body = req.body || {};
      const routerId = String(body.routerId || "");
      if (!routerTokenMatch || !validRouterId(routerId)) return reply(res, 401, { ok: false, error: "ROUTER_AUTH_REQUIRED" });
      const routerRef = db.collection("sanaNet").doc("routers").collection("items").doc(routerId);
      const routerSnap = await routerRef.get();
      if (!routerSnap.exists || routerSnap.data().status === "disabled") return reply(res, 401, { ok: false, error: "ROUTER_NOT_REGISTERED" });
      const expectedHash = Buffer.from(String(routerSnap.data().tokenHash || ""), "hex");
      const suppliedHash = Buffer.from(createHash("sha256").update(routerTokenMatch[1]).digest("hex"), "hex");
      if (expectedHash.length !== suppliedHash.length || !timingSafeEqual(expectedHash, suppliedHash)) return reply(res, 401, { ok: false, error: "INVALID_ROUTER_TOKEN" });
      await routerRef.update({ lastSeenAt: FieldValue.serverTimestamp(), lastVersion: String(body.version || "").slice(0, 40), lastHeartbeatAt: FieldValue.serverTimestamp(), connectionStatus: "online" });
      return reply(res, 200, { ok: true, routerId, connected: true, command: null });
    }

    const tokenMatch = authHeader.match(/^Bearer\\s+(.+)$/i);
    const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) {
      return reply(res, 401, { ok: false, error: "AUTH_REQUIRED", message: "سجّل دخول المدير أولاً." });
    }

    let decoded;
    try {
      decoded = await getAuth(app).verifyIdToken(tokenMatch[1], true);
    } catch {
      return reply(res, 401, { ok: false, error: "INVALID_TOKEN", message: "انتهت جلسة الدخول؛ سجّل الدخول مجدداً." });
    }
    if (decoded.uid !== ADMIN_UID) {
      return reply(res, 403, { ok: false, error: "ADMIN_ONLY", message: "هذه العملية مخصصة لمدير سنا نت." });
    }

    const db = getFirestore(app);

    if (req.method === "POST" && path === "/admin/routers/register") {
      const routerId = String((req.body && req.body.routerId) || "").trim();
      const routerName = String((req.body && req.body.name) || "").trim();
      if (!validRouterId(routerId) || !routerName || routerName.length > 80) return reply(res, 400, { ok: false, error: "INVALID_ROUTER" });
      const routerRef = db.collection("sanaNet").doc("routers").collection("items").doc(routerId);
      if ((await routerRef.get()).exists) return reply(res, 409, { ok: false, error: "ROUTER_EXISTS" });
      const routerToken = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(routerToken).digest("hex");
      await routerRef.create({ routerId, name: routerName, tokenHash, status: "active", connectionStatus: "offline", createdAt: FieldValue.serverTimestamp(), createdBy: decoded.uid });
      return reply(res, 201, { ok: true, routerId, name: routerName, routerToken, warning: "احفظ المفتاح الآن؛ لن يظهر مرة أخرى." });
    }

    if (req.method === "GET" && path === "/admin/routers") {
      const snap = await db.collection("sanaNet").doc("routers").collection("items").limit(100).get();
      return reply(res, 200, { ok: true, routers: snap.docs.map(doc => {
        const data = doc.data();
        return { routerId: doc.id, name: data.name || doc.id, status: data.status || "active", connectionStatus: data.connectionStatus || "offline", lastVersion: data.lastVersion || null, lastSeenAt: data.lastSeenAt || null };
      }) });
    }

    if (req.method === "GET" && path === "/admin/pools/summary") {
      const pools = await db.collection("sanaNet").doc("pools").listCollections();
      const result = {};
      for (const pool of pools) {
        const totalSnap = await pool.count().get();
        const availableSnap = await pool.where("status", "==", "available").count().get();
        const total = totalSnap.data().count;
        const available = availableSnap.data().count;
        result[pool.id] = { total, available, unavailable: Math.max(0, total - available) };
      }
      return reply(res, 200, { ok: true, pools: result });
    }

    if (req.method === "GET" && path === "/admin/pools/cards") {
      const poolId = String(req.query.poolId || "");
      if (!validPoolId(poolId)) {
        return reply(res, 400, { ok: false, error: "INVALID_POOL", message: "معرّف المخزون غير صالح." });
      }
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
      const snap = await db.collection("sanaNet").doc("pools").collection(poolId)
        .orderBy("createdAt", "desc").limit(limit).get();
      return reply(res, 200, {
        ok: true,
        poolId,
        cards: snap.docs.map(doc => ({ id: doc.id, ...doc.data() }))
      });
    }

    if (req.method === "POST" && path === "/admin/pools/upload") {
      const poolId = req.body && req.body.poolId;
      const rawCards = req.body && req.body.cards;
      if (!validPoolId(poolId)) {
        return reply(res, 400, { ok: false, error: "INVALID_POOL", message: "معرّف المخزون غير صالح." });
      }
      if (!Array.isArray(rawCards) || rawCards.length < 1 || rawCards.length > 500) {
        return reply(res, 400, { ok: false, error: "INVALID_CARDS", message: "أرسل من 1 إلى 500 كرت في كل دفعة." });
      }

      const cards = [...new Set(rawCards.map(value => String(value).trim()).filter(Boolean))];
      if (!cards.length || cards.some(card => card.length > 128)) {
        return reply(res, 400, { ok: false, error: "INVALID_CARD_CODE", message: "تأكد من أرقام الكروت؛ الحد الأقصى 128 حرفاً." });
      }

      const collection = db.collection("sanaNet").doc("pools").collection(poolId);
      let added = 0;
      let duplicates = 0;
      for (const card of cards) {
        const id = createHash("sha256").update(card, "utf8").digest("hex");
        const ref = collection.doc(id);
        const outcome = await db.runTransaction(async transaction => {
          const matching = await transaction.get(collection.where("card", "==", card).limit(1));
          if (!matching.empty) return "duplicate";
          const existing = await transaction.get(ref);
          if (existing.exists) return "duplicate";
          transaction.create(ref, {
            card,
            status: "available",
            createdAt: FieldValue.serverTimestamp(),
            createdBy: decoded.uid,
            source: "vercel-api"
          });
          return "added";
        });
        if (outcome === "added") added += 1;
        else duplicates += 1;
      }

      await db.collection("sanaNet").doc("notifications").collection("items").add({
        title: "تم شحن مخزون الكروت",
        message: `أضيف ${added} كرت إلى مخزون ${poolId}.`,
        details: `المكرر أو الموجود مسبقاً: ${duplicates}`,
        type: "success",
        source: "vercel-api",
        createdBy: decoded.uid,
        createdAt: FieldValue.serverTimestamp()
      });

      return reply(res, 200, { ok: true, poolId, received: cards.length, added, duplicates });
    }

    return reply(res, 404, { ok: false, error: "NOT_FOUND", message: "المسار المطلوب غير موجود." });
  } catch (error) {
    console.error("SANA NET Vercel API error:", error && error.message ? error.message : error);
    return reply(res, 500, {
      ok: false,
      error: "INTERNAL_ERROR",
      message: "تعذر إكمال العملية. تحقق من إعدادات Firebase في Vercel."
    });
  }
};
