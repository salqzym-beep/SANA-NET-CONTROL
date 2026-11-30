/**
 * SANA NET customer services.
 * All balances and rewards are server-owned; clients can never submit a balance.
 */
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { createHmac, timingSafeEqual, createHash } = require("node:crypto");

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
      const [customerSnap, settingsSnap, piggyClaimsSnap] = await Promise.all([customerRef.get(), settingsRef.get(), db.collection("sanaNet").doc("customerClaims").collection("items").where("customerId", "==", session.sub).limit(10).get()]);
      if (!customerSnap.exists || customerSnap.data().status !== "active") return reply(res, 403, { ok: false, error: "CUSTOMER_INACTIVE" });
      const settings = settingsSnap.exists ? (settingsSnap.data().settings || {}) : {};
      if (settings["test-mode"] !== false) return reply(res, 503, { ok: false, error: "SERVICE_DISABLED", message: "الخدمات الفعلية غير مفعلة من لوحة التحكم." });
      const data = customerSnap.data();
      const packages = Array.isArray(settings.loyaltyPackages) ? settings.loyaltyPackages : [];
      const progress = data.loyaltyProgress && typeof data.loyaltyProgress === "object" ? data.loyaltyProgress : {};
      const loyalty = settings.features && settings.features.loyalty ? packages.map(p => ({
        id: p.id, name: p.name, current: Math.max(0, Number(progress[p.id] && progress[p.id].current) || 0),
        target: Math.max(1, Math.floor(Number(p.targetCount) || 1)),
        rewards: Math.max(0, Number(progress[p.id] && progress[p.id].rewards) || 0)
      })) : [];
      let wheel = { eligible: false, spunForCurrentCard: true };
      const cardHash = String(data.latestCardHash || "");
      const activePackage = packages.find(p => p && p.id === data.latestPackageId);
      if (settings.features && settings.features.luckyWheel && cardHash && activePackage && activePackage.wheelEligible) {
        const playId = createHash("sha256").update(session.sub + ":" + cardHash).digest("hex");
        const playSnap = await db.collection("sanaNet").doc("wheelPlays").collection("items").doc(playId).get();
        wheel = { eligible: true, spunForCurrentCard: playSnap.exists, packageName: activePackage.name || "" };
      }
      const walletSnap = settings.features && settings.features.wallet
        ? await db.collection("sanaNet").doc("walletCards").collection("items").where("customerId", "==", session.sub).limit(20).get()
        : null;
      return reply(res, 200, {
        ok: true, customerId: session.sub,
        piggyMB: Math.max(0, Number(data.piggyMB) || 0),
        piggyBank: {
          currentMB: Math.max(0, Number(data.piggyMB) || 0),
          tiers: settings.features && settings.features.piggyBank && Array.isArray(settings.piggyTiers)
            ? settings.piggyTiers.map(t => ({ id: t.id, label: t.label, mb: Number(t.mb) || 0 })) : []
        },
        walletCards: walletSnap ? walletSnap.docs.filter(d => d.data().status === "saved").sort((a,b) => (a.data().createdAt && a.data().createdAt.toMillis ? a.data().createdAt.toMillis() : 0) - (b.data().createdAt && b.data().createdAt.toMillis ? b.data().createdAt.toMillis() : 0)).map(d => ({ id: d.id, cardCode: d.data().cardCode })) : [],
        piggyRequests: piggyClaimsSnap.docs.map(d => ({ id: d.id, requestId: d.data().requestId || d.id, tierId: d.data().tierId || "", status: d.data().status || "pending", cardCode: d.data().status === "approved" ? (d.data().card || "") : "", createdAt: d.data().createdAt && d.data().createdAt.toMillis ? d.data().createdAt.toMillis() : 0 })).sort((a,b) => b.createdAt-a.createdAt).slice(0,5),
        loyalty, wheel,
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

    if (action === "wallet-save" || action === "wallet-claim" || action === "wallet-remove") {
      const featuresSnap = await settingsRef.get();
      const settings = featuresSnap.exists ? (featuresSnap.data().settings || {}) : {};
      if (settings["test-mode"] !== false || !(settings.features && settings.features.wallet)) {
        return reply(res, 403, { ok: false, error: "WALLET_DISABLED", message: "المحفظة غير مفعلة من لوحة التحكم." });
      }
      const walletCollection = db.collection("sanaNet").doc("walletCards").collection("items");
      const maxCards = Math.max(1, Math.min(5, Math.floor(Number(settings.maxWalletCards) || 2)));
      if (action === "wallet-save") {
        const cardCode = String(body.cardCode || "").trim();
        if (cardCode.length < 4 || cardCode.length > 128) return reply(res, 400, { ok: false, error: "INVALID_CARD_CODE", message: "رقم الكرت غير صالح." });
        const stockRef = db.collection("sanaNet").doc("pools").collection("wallet_cards").doc(createHash("sha256").update(cardCode).digest("hex"));
        const walletRef = walletCollection.doc(session.sub + "_" + createHash("sha256").update(cardCode).digest("hex"));
        const outcome = await db.runTransaction(async tx => {
          const [customerSnap, stockSnap, walletSnap, customerWallet] = await Promise.all([
            tx.get(customerRef), tx.get(stockRef), tx.get(walletRef),
            tx.get(walletCollection.where("customerId", "==", session.sub).limit(20))
          ]);
          if (!customerSnap.exists || customerSnap.data().status !== "active") throw new Error("CUSTOMER_INACTIVE");
          if (walletSnap.exists) throw new Error("WALLET_DUPLICATE");
          const count = customerWallet.docs.filter(d => d.data().status === "saved").length;
          if (count >= maxCards) throw new Error("WALLET_FULL");
          if (!stockSnap.exists || stockSnap.data().status !== "available" || stockSnap.data().card !== cardCode) throw new Error("WALLET_CARD_NOT_AVAILABLE");
          tx.update(stockRef, { status: "reserved", reservedTo: session.sub, reservedAt: FieldValue.serverTimestamp() });
          tx.create(walletRef, { customerId: session.sub, cardCode, stockId: stockRef.id, status: "saved", createdAt: FieldValue.serverTimestamp() });
          return { saved: true, count: count + 1 };
        });
        return reply(res, 200, { ok: true, ...outcome, message: "تم حفظ الكرت في المحفظة." });
      }
      const walletCode = String(body.walletCode || "").trim();
      if (walletCode.length < 4 || walletCode.length > 128) return reply(res, 400, { ok: false, error: "INVALID_WALLET_CARD", message: "بيانات كرت المحفظة غير صالحة." });
      const walletId = session.sub + "_" + createHash("sha256").update(walletCode).digest("hex");
      const walletRef = walletCollection.doc(walletId);
      const outcome = await db.runTransaction(async tx => {
        const walletSnap = await tx.get(walletRef);
        if (!walletSnap.exists || walletSnap.data().customerId !== session.sub || walletSnap.data().status !== "saved") throw new Error("WALLET_CARD_NOT_FOUND");
        const item = walletSnap.data();
        const stockRef = db.collection("sanaNet").doc("pools").collection("wallet_cards").doc(item.stockId);
        const stockSnap = await tx.get(stockRef);
        if (action === "wallet-claim") {
          if (!stockSnap.exists || stockSnap.data().status !== "reserved" || stockSnap.data().reservedTo !== session.sub) throw new Error("WALLET_STOCK_MISMATCH");
          tx.update(walletRef, { status: "used", usedAt: FieldValue.serverTimestamp() });
          tx.update(stockRef, { status: "issued", issuedTo: session.sub, issuedAt: FieldValue.serverTimestamp() });
          return { cardCode: item.cardCode };
        }
        if (stockSnap.exists && stockSnap.data().status === "reserved" && stockSnap.data().reservedTo === session.sub) {
          tx.update(stockRef, { status: "available", reservedTo: FieldValue.delete(), reservedAt: FieldValue.delete() });
        }
        tx.update(walletRef, { status: "removed", removedAt: FieldValue.serverTimestamp() });
        return { removed: true };
      });
      return reply(res, 200, { ok: true, ...outcome, message: action === "wallet-claim" ? "تم تجهيز الكرت للاستخدام." : "تم حذف الكرت من المحفظة." });
    }

    if (action === "wheel-spin") {
      const settingsSnap = await settingsRef.get();
      const settings = settingsSnap.exists ? (settingsSnap.data().settings || {}) : {};
      if (settings["test-mode"] !== false || !(settings.features && settings.features.luckyWheel)) {
        return reply(res, 403, { ok: false, error: "WHEEL_DISABLED", message: "عجلة الحظ غير مفعلة من لوحة التحكم." });
      }
      const dailyKey = new Date().toISOString().slice(0, 10);
      const customerDailyId = createHash("sha256").update(session.sub + ":" + dailyKey).digest("hex");
      const customerSnap = await customerRef.get();
      if (!customerSnap.exists || customerSnap.data().status !== "active") return reply(res, 403, { ok: false, error: "CUSTOMER_INACTIVE" });
      const customerData = customerSnap.data();
      const cardHash = String(customerData.latestCardHash || "");
      const pkg = (Array.isArray(settings.loyaltyPackages) ? settings.loyaltyPackages : []).find(p => p && p.id === customerData.latestPackageId && p.wheelEligible);
      if (!cardHash || !pkg) return reply(res, 403, { ok: false, error: "WHEEL_NOT_ELIGIBLE", message: "الباقة الحالية غير مؤهلة لعجلة الحظ." });
      const playId = createHash("sha256").update(session.sub + ":" + cardHash).digest("hex");
      const playRef = db.collection("sanaNet").doc("wheelPlays").collection("items").doc(playId);
      const dailyRef = db.collection("sanaNet").doc("wheelDaily").collection("items").doc(dailyKey);
      const stock = db.collection("sanaNet").doc("pools").collection("wheel_prizes");
      const winRate = Math.max(0, Math.min(100, Number(settings.wheel && settings.wheel.winRate) || 0));
      const maxWinners = Math.max(1, Math.floor(Number(settings.wheel && settings.wheel.maxDailyWinners) || 1));
      const wantsWin = Math.random() * 100 < winRate;
      const result = await db.runTransaction(async tx => {
        const [freshCustomer, existingPlay, dailySnap, stockSnap] = await Promise.all([
          tx.get(customerRef), tx.get(playRef), tx.get(dailyRef),
          wantsWin ? tx.get(stock.where("status", "==", "available").limit(1)) : Promise.resolve(null)
        ]);
        if (!freshCustomer.exists || freshCustomer.data().status !== "active") throw new Error("CUSTOMER_INACTIVE");
        if (String(freshCustomer.data().latestCardHash || "") !== cardHash) throw new Error("WHEEL_CARD_CHANGED");
        if (existingPlay.exists) throw new Error("WHEEL_ALREADY_USED");
        const winners = Math.max(0, Number(dailySnap.exists && dailySnap.data().winners) || 0);
        const canWin = wantsWin && winners < maxWinners && stockSnap && !stockSnap.empty;
        const prizeDoc = canWin ? stockSnap.docs[0] : null;
        const prizeCode = prizeDoc && prizeDoc.data().card;
        if (canWin && (typeof prizeCode !== "string" || !prizeCode.trim())) throw new Error("INVALID_STOCK_CARD");
        tx.create(playRef, {
          customerId: session.sub, cardHash, packageId: pkg.id, win: !!canWin,
          prizeCard: canWin ? prizeCode : null, createdAt: FieldValue.serverTimestamp(), day: dailyKey
        });
        if (canWin) {
          tx.update(prizeDoc.ref, { status: "issued", issuedTo: session.sub, issuedAt: FieldValue.serverTimestamp(), issuedBy: "customer-wheel", playId });
          tx.set(dailyRef, { winners: winners + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          tx.create(db.collection("sanaNet").doc("customerLedger").collection("items").doc("wheel_" + playId), {
            customerId: session.sub, type: "wheel_prize", packageId: pkg.id, card: prizeCode,
            createdAt: FieldValue.serverTimestamp()
          });
          tx.create(db.collection("sanaNet").doc("notifications").collection("items").doc("wheel_" + playId), {
            title: "فائز جديد في عجلة الحظ", message: "تم صرف كرت جائزة من عجلة الحظ.",
            details: pkg.name || pkg.id, type: "success", customerId: session.sub,
            createdAt: FieldValue.serverTimestamp(), source: "customer-api"
          });
        } else if (!dailySnap.exists) {
          tx.create(dailyRef, { winners: 0, updatedAt: FieldValue.serverTimestamp() });
        }
        return { win: !!canWin, prizeLabel: canWin ? (pkg.name || "جائزة") : "حظاً أوفر في المرة القادمة", cardCode: canWin ? prizeCode : null };
      });
      return reply(res, 200, { ok: true, ...result, message: result.win ? "مبروك! تم صرف جائزتك." : "لم يحالفك الحظ هذه المرة." });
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
      const result = await db.runTransaction(async tx => {
        const [customerSnap, claimSnap, pendingSnap] = await Promise.all([
          tx.get(customerRef), tx.get(claimRef),
          tx.get(db.collection("sanaNet").doc("customerClaims").collection("items").where("customerId", "==", session.sub).limit(20))
        ]);
        if (!customerSnap.exists || customerSnap.data().status !== "active") throw new Error("CUSTOMER_INACTIVE");
        if (claimSnap.exists) {
          const existing = claimSnap.data();
          return { duplicate: true, status: existing.status || "pending", requestId, tierId: existing.tierId };
        }
        const pending = pendingSnap.docs.find(doc => doc.data().status === "pending");
        if (pending) return { duplicate: true, status: "pending", requestId: pending.data().requestId || pending.id, tierId: pending.data().tierId };
        const balance = Math.max(0, Number(customerSnap.data().piggyMB) || 0);
        if (balance < requiredMB) throw new Error("INSUFFICIENT_PIGGY_BALANCE");
        tx.create(claimRef, {
          customerId: session.sub, type: "piggy_bank", tierId, requiredMB,
          status: "pending", requestId, createdAt: FieldValue.serverTimestamp()
        });
        tx.create(db.collection("sanaNet").doc("notifications").collection("items").doc("piggy_request_" + session.sub + "_" + requestId), {
          title: "طلب استلام من الحصالة",
          message: "يوجد طلب جديد لاستلام باقة من رصيد الحصالة بانتظار موافقة المدير.",
          details: tier.label || tierId, type: "info", customerId: session.sub,
          createdAt: FieldValue.serverTimestamp(), source: "customer-api"
        });
        return { duplicate: false, status: "pending", requestId, tierId, balanceMB: balance };
      });
      return reply(res, 200, {
        ok: true, ...result,
        message: result.duplicate
          ? (result.status === "approved" ? "تمت الموافقة على هذا الطلب سابقاً." : "طلبك مسجل بالفعل وبانتظار مراجعة الإدارة.")
          : "تم إرسال طلبك إلى لوحة التحكم. سيتم صرف الكرت بعد موافقة الإدارة."
      });
    }

    return reply(res, 404, { ok: false, error: "UNKNOWN_ACTION" });
  } catch (error) {
    const code = error && error.message;
    const known = {
      CUSTOMER_INACTIVE: [403, "حساب المستخدم غير نشط."],
      INSUFFICIENT_PIGGY_BALANCE: [409, "رصيد الحصالة غير كافٍ."],
      WALLET_DUPLICATE: [409, "هذا الكرت محفوظ بالفعل في المحفظة."],
      WALLET_FULL: [409, "المحفظة وصلت إلى الحد الأقصى للكروت."],
      WALLET_CARD_NOT_AVAILABLE: [409, "الكرت غير موجود في مخزون المحفظة أو تم استخدامه."],
      WALLET_CARD_NOT_FOUND: [404, "الكرت غير موجود في محفظتك."],
      WALLET_STOCK_MISMATCH: [409, "تعذر التحقق من حالة الكرت في المخزون."],
      OUT_OF_STOCK: [409, "لا يوجد مخزون متاح لهذه الفئة."],
      INVALID_STOCK_CARD: [409, "بيانات الكرت في المخزون غير سليمة."]
    };
    if (known[code]) return reply(res, known[code][0], { ok: false, error: code, message: known[code][1] });
    console.error("SANA customer API failed:", code || error);
    return reply(res, 500, { ok: false, error: "INTERNAL_ERROR", message: "تعذر تنفيذ طلب المستخدم." });
  }
};
