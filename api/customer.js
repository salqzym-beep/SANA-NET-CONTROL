/**
 * SANA NET customer services.
 * All balances and rewards are server-owned; clients can never submit a balance.
 */
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { createHmac, timingSafeEqual } = require("node:crypto");

function getApp() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Missing Firebase service account");
  const serviceAccount = JSON.parse(raw);
  if (serviceAccount.private_key) serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, "\n");
  return initializeApp({ credential: cert(serviceAccount), projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id });
}
function reply(res, status, body) { return res.status(status).json(body); }
function verifySession(token) {
  const secret = process.env.SANA_CUSTOMER_SESSION_SECRET;
  if (!secret || secret.length < 32 || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const expected = createHmac("sha256", secret).update(parts[0]).digest();
  let actual;
  try { actual = Buffer.from(parts[1], "base64url"); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); } catch { return null; }
  const now = Math.floor(Date.now() / 1000);
  if (!payload || payload.aud !== "sana-net-customer" || typeof payload.sub !== "string" ||
      !payload.sub.startsWith("cus_") || !Number.isFinite(payload.exp) || payload.exp <= now ||
      !Number.isFinite(payload.iat) || payload.iat > now + 60) return null;
  return payload;
}
function validId(value) { return typeof value === "string" && /^[a-zA-Z0-9_-]{8,128}$/.test(value); }

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") return reply(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });

  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const session = verifySession(token);
  if (!session) return reply(res, 401, { ok: false, error: "CUSTOMER_AUTH_REQUIRED", message: "يلزم تسجيل دخول موثوق عبر كرت الشبكة المشحون." });

  try {
    const db = getFirestore(getApp());
    const customerRef = db.collection("sanaNet").doc("customers").collection("items").doc(session.sub);
    const settingsRef = db.collection("sanaNet").doc("publicSettings");
    const body = req.body || {};
    const action = String(body.action || "");

    if (action === "dashboard") {
      const [customerSnap, settingsSnap] = await Promise.all([customerRef.get(), settingsRef.get()]);
      if (!customerSnap.exists || customerSnap.data().status !== "active") return reply(res, 403, { ok: false, error: "CUSTOMER_INACTIVE" });
      const settings = settingsSnap.exists ? (settingsSnap.data().settings || {}) : {};
      if (settings["test-mode"] !== false) return reply(res, 503, { ok: false, error: "SERVICE_DISABLED", message: "الخدمات الفعلية غير مفعلة من لوحة التحكم." });
      const data = customerSnap.data();
      return reply(res, 200, {
        ok: true,
        customerId: session.sub,
        piggyMB: Math.max(0, Number(data.piggyMB) || 0),
        piggyBank: {
          currentMB: Math.max(0, Number(data.piggyMB) || 0),
          tiers: settings.features && settings.features.piggyBank && Array.isArray(settings.piggyTiers)
            ? settings.piggyTiers.map(t => ({ id: t.id, label: t.label, mb: Number(t.mb) || 0 })) : []
        },
        walletCards: [],
        loyalty: [],
        wheel: { eligible: false, spunForCurrentCard: true },
        features: {
          wallet: !!(settings.features && settings.features.wallet),
          piggyBank: !!(settings.features && settings.features.piggyBank),
          loyalty: !!(settings.features && settings.features.loyalty),
          luckyWheel: !!(settings.features && settings.features.luckyWheel),
          emergency: !!(settings.features && settings.features.emergency)
        },
        piggyTiers: settings.features && settings.features.piggyBank && Array.isArray(settings.piggyTiers)
          ? settings.piggyTiers.map(t => ({ id: t.id, label: t.label, mb: Number(t.mb) || 0 })) : []
      });
    }

    if (action === "piggy-claim") {
      const tierId = String(body.tierId || "");
      const requestId = String(body.requestId || "");
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(tierId) || !validId(requestId)) {
        return reply(res, 400, { ok: false, error: "INVALID_REQUEST", message: "بيانات صرف الحصالة غير صالحة." });
      }
      const settingsSnap = await settingsRef.get();
      const settings = settingsSnap.exists ? (settingsSnap.data().settings || {}) : {};
      if (settings["test-mode"] !== false || !(settings.features && settings.features.piggyBank)) {
        return reply(res, 403, { ok: false, error: "PIGGY_DISABLED", message: "الحصالة غير مفعلة من لوحة التحكم." });
      }
      const tiers = Array.isArray(settings.piggyTiers) ? settings.piggyTiers : [];
      const tier = tiers.find(item => item && item.id === tierId);
      const requiredMB = tier ? Math.floor(Number(tier.mb)) : 0;
      if (!tier || !Number.isSafeInteger(requiredMB) || requiredMB <= 0) {
        return reply(res, 400, { ok: false, error: "INVALID_TIER", message: "هذه الفئة غير معتمدة في لوحة التحكم." });
      }

      const claimRef = db.collection("sanaNet").doc("customerClaims").collection("items").doc(session.sub + "_" + requestId);
      const poolRef = db.collection("sanaNet").doc("pools").collection(tierId);
      const result = await db.runTransaction(async tx => {
        const [customerSnap, claimSnap, stockSnap] = await Promise.all([
          tx.get(customerRef), tx.get(claimRef), tx.get(poolRef.where("status", "==", "available").limit(1))
        ]);
        if (!customerSnap.exists || customerSnap.data().status !== "active") throw new Error("CUSTOMER_INACTIVE");
        if (claimSnap.exists) return { duplicate: true, card: claimSnap.data().card || null };
        const balance = Math.max(0, Number(customerSnap.data().piggyMB) || 0);
        if (balance < requiredMB) throw new Error("INSUFFICIENT_PIGGY_BALANCE");
        if (stockSnap.empty) throw new Error("OUT_OF_STOCK");
        const stockDoc = stockSnap.docs[0];
        const card = stockDoc.data().card;
        if (typeof card !== "string" || !card) throw new Error("INVALID_STOCK_CARD");
        tx.update(customerRef, { piggyMB: balance - requiredMB, updatedAt: FieldValue.serverTimestamp() });
        tx.update(stockDoc.ref, {
          status: "issued", issuedTo: session.sub, issuedAt: FieldValue.serverTimestamp(),
          issuedBy: "piggy-bank", claimRequestId: requestId
        });
        tx.create(claimRef, {
          customerId: session.sub, type: "piggy_bank", tierId, requiredMB,
          card, stockId: stockDoc.id, createdAt: FieldValue.serverTimestamp()
        });
        tx.create(db.collection("sanaNet").doc("customerLedger").collection("items").doc("piggy_" + session.sub + "_" + requestId), {
          customerId: session.sub, type: "piggy_claim", deltaMB: -requiredMB,
          balanceAfterMB: balance - requiredMB, tierId, requestId,
          createdAt: FieldValue.serverTimestamp()
        });
        tx.create(db.collection("sanaNet").doc("notifications").collection("items").doc("piggy_" + session.sub + "_" + requestId), {
          title: "صرف من الحصالة", message: "تم صرف باقة من رصيد الحصالة.",
          details: tier.label || tierId, type: "success", customerId: session.sub,
          createdAt: FieldValue.serverTimestamp(), source: "customer-api"
        });
        return { duplicate: false, card, balanceAfterMB: balance - requiredMB };
      });
      return reply(res, 200, { ok: true, ...result, message: result.duplicate ? "هذه العملية سبق تنفيذها." : "تم الصرف بنجاح." });
    }

    return reply(res, 404, { ok: false, error: "UNKNOWN_ACTION" });
  } catch (error) {
    const code = error && error.message;
    const known = {
      CUSTOMER_INACTIVE: [403, "حساب المستخدم غير نشط."],
      INSUFFICIENT_PIGGY_BALANCE: [409, "رصيد الحصالة غير كافٍ."],
      OUT_OF_STOCK: [409, "لا يوجد مخزون متاح لهذه الفئة."],
      INVALID_STOCK_CARD: [409, "بيانات الكرت في المخزون غير سليمة."]
    };
    if (known[code]) return reply(res, known[code][0], { ok: false, error: code, message: known[code][1] });
    console.error("SANA customer API failed:", code || error);
    return reply(res, 500, { ok: false, error: "INTERNAL_ERROR", message: "تعذر تنفيذ طلب المستخدم." });
  }
};
