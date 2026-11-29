const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { createHash } = require("node:crypto");

initializeApp();

const REGION = "me-central1";
const ADMIN_UID = "0pBbrIWNTSNLk0MpWSbJilYVJKD2";
const db = getFirestore();

function sendError(res, status, code, message) {
  return res.status(status).json({ ok: false, error: code, message });
}

async function requireAdmin(req, res) {
  const header = req.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    sendError(res, 401, "AUTH_REQUIRED", "سجّل دخول المدير أولاً.");
    return false;
  }
  try {
    const decoded = await getAuth().verifyIdToken(match[1], true);
    if (decoded.uid !== ADMIN_UID) {
      sendError(res, 403, "ADMIN_ONLY", "هذه العملية مخصصة لمدير سنا نت.");
      return false;
    }
    req.sanaAdmin = decoded;
    return true;
  } catch (error) {
    sendError(res, 401, "INVALID_TOKEN", "انتهت جلسة الدخول؛ سجّل الدخول مجدداً.");
    return false;
  }
}

function validPoolId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

function cardDocumentId(card) {
  return createHash("sha256").update(card, "utf8").digest("hex");
}

exports.health = onRequest({ region: REGION, cors: true }, (req, res) => {
  if (req.method !== "GET") {
    res.set("Allow", "GET").status(405).json({ ok: false, error: "METHOD_NOT_ALLOWED" });
    return;
  }
  logger.info("SANA NET backend health check");
  res.status(200).json({
    ok: true,
    service: "SANA NET Cloud Functions",
    status: "ready",
    database: "firebase-admin-configured",
    routerIntegration: "not-configured",
  });
});

/**
 * Admin-only inventory API. Card codes are stored as documents addressed by
 * a one-way SHA-256 digest, preventing duplicate stock entries in one pool.
 * No router access is performed by these endpoints.
 */
exports.api = onRequest({ region: REGION, cors: true, maxInstances: 10 }, async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (!["GET", "POST"].includes(req.method)) {
    res.set("Allow", "GET, POST, OPTIONS");
    return sendError(res, 405, "METHOD_NOT_ALLOWED", "طريقة الطلب غير مدعومة.");
  }
  if (!(await requireAdmin(req, res))) return;

    const path = (req.path || "/").replace(/\/+$/, "") || "/";
  try {
    if (req.method === "GET" && path === "/admin/pools/summary") {
      const pools = await db.collection("sanaNet").doc("pools").listCollections();
      const result = {};
      for (const pool of pools) {
        const snap = await pool.where("status", "==", "available").count().get();
        result[pool.id] = snap.data().count;
      }
      return res.json({ ok: true, pools: result });
    }

    if (req.method === "GET" && path === "/admin/pools/cards") {
      const poolId = String(req.query.poolId || "");
      if (!validPoolId(poolId)) return sendError(res, 400, "INVALID_POOL", "معرّف المخزون غير صالح.");
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
      const snap = await db.collection("sanaNet").doc("pools").collection(poolId)
        .orderBy("createdAt", "desc").limit(limit).get();
      return res.json({
        ok: true,
        poolId,
        cards: snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
      });
    }

    if (req.method === "POST" && path === "/admin/pools/upload") {
      const poolId = req.body && req.body.poolId;
      const rawCards = req.body && req.body.cards;
      if (!validPoolId(poolId)) return sendError(res, 400, "INVALID_POOL", "معرّف المخزون غير صالح.");
      if (!Array.isArray(rawCards) || rawCards.length < 1 || rawCards.length > 500) {
        return sendError(res, 400, "INVALID_CARDS", "أرسل من 1 إلى 500 كرت في كل دفعة.");
      }
      const cards = [...new Set(rawCards.map((v) => String(v).trim()).filter((v) => v.length > 0))];
      if (!cards.length || cards.some((card) => card.length > 128)) {
        return sendError(res, 400, "INVALID_CARD_CODE", "تأكد من أرقام الكروت؛ الحد الأقصى 128 حرفاً.");
      }
      const collection = db.collection("sanaNet").doc("pools").collection(poolId);
      let added = 0;
      let duplicates = 0;
      for (const card of cards) {
        const ref = collection.doc(cardDocumentId(card));
        const outcome = await db.runTransaction(async (tx) => {
          const matching = await tx.get(collection.where("card", "==", card).limit(1));
          if (!matching.empty) return "duplicate";
          const existing = await tx.get(ref);
          if (existing.exists) return "duplicate";
          tx.create(ref, {
            card,
            status: "available",
            createdAt: FieldValue.serverTimestamp(),
            createdBy: req.sanaAdmin.uid,
            source: "admin-api",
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
        source: "cloud-api",
        createdBy: req.sanaAdmin.uid,
        createdAt: FieldValue.serverTimestamp(),
      });
      return res.status(200).json({ ok: true, poolId, received: cards.length, added, duplicates });
    }

    return sendError(res, 404, "NOT_FOUND", "المسار المطلوب غير موجود.");
  } catch (error) {
    logger.error("SANA NET API request failed", error);
    return sendError(res, 500, "INTERNAL_ERROR", "تعذر إكمال العملية. راجع سجلات Cloud Functions.");
  }
});
