/**
 * SANA NET trusted customer identity + event ledger.
 * Router events are accepted only with a server-side shared secret.
 * This endpoint does not emulate MikroTik events or issue reward cards.
 */
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { createHash, timingSafeEqual, createHmac } = require("node:crypto");

function app() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Missing Firebase service account");
  const serviceAccount = JSON.parse(raw);
  if (serviceAccount.private_key) serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, "\n");
  return initializeApp({ credential: cert(serviceAccount), projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id });
}
function hash(value) { return createHash("sha256").update(String(value), "utf8").digest("hex"); }
function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && timingSafeEqual(left, right);
}
function send(res, status, body) { return res.status(status).json(body); }
function issueSession(customerId) {
  const secret = process.env.SANA_CUSTOMER_SESSION_SECRET;
  if (!secret || secret.length < 32) return null;
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ sub: customerId, aud: "sana-net-customer", iat: now, exp: now + 60 * 60 * 24 * 30 })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return payload + "." + signature;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") return send(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });

  const secret = process.env.SANA_ROUTER_EVENT_SECRET;
  if (!secret || secret.length < 32) return send(res, 503, { ok: false, error: "ROUTER_EVENT_NOT_CONFIGURED", message: "يلزم إعداد مفتاح أحداث الراوتر بطول 32 حرفاً على الأقل في الخادم." });
  const timestamp = String(req.headers["x-sana-timestamp"] || "");
  const suppliedSignature = String(req.headers["x-sana-signature"] || "");
  const timestampNumber = Number(timestamp);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!/^[0-9]{10}$/.test(timestamp) || !Number.isFinite(timestampNumber) ||
      Math.abs(nowSeconds - timestampNumber) > 300) {
    return send(res, 401, { ok: false, error: "STALE_ROUTER_EVENT", message: "توقيت طلب الراوتر غير صالح أو انتهت صلاحيته." });
  }
  const body = req.body || {};
  const canonicalBody = JSON.stringify(body);
  const expectedSignature = createHmac("sha256", secret)
    .update(timestamp + "." + canonicalBody, "utf8").digest("hex");
  if (!safeEqual(suppliedSignature.toLowerCase(), expectedSignature)) {
    return send(res, 401, { ok: false, error: "INVALID_ROUTER_SIGNATURE" });
  }
  const eventId = String(body.eventId || "").trim();
  const transactionId = String(body.transactionId || "").trim();
  const routerId = String(body.routerId || "").trim();
  const cardCode = String(body.cardCode || "").trim();
  const eventType = String(body.eventType || "").trim();
  const linkedCustomerId = String(body.customerId || "").trim();
  const packageId = String(body.packageId || "").trim();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(eventId) ||
      !/^[a-zA-Z0-9_-]{4,128}$/.test(transactionId) ||
      !/^[a-zA-Z0-9_-]{2,80}$/.test(routerId) ||
      cardCode.length < 4 || cardCode.length > 128 ||
      eventType !== "card_charged") {
    return send(res, 400, { ok: false, error: "INVALID_ROUTER_EVENT", message: "بيانات حدث الشحن غير مكتملة أو غير صالحة." });
  }

  try {
    const db = getFirestore(app());
    const eventRef = db.collection("sanaNet").doc("routerEvents").collection("items").doc(hash(eventId));
    const transactionRef = db.collection("sanaNet").doc("routerTransactions").collection("items").doc(hash(routerId + ":" + transactionId));
    const cardHash = hash(cardCode);
    const cardRef = db.collection("sanaNet").doc("customerCards").collection("items").doc(cardHash);
    const requestedCustomerRef = linkedCustomerId ? db.collection("sanaNet").doc("customers").collection("items").doc(linkedCustomerId) : null;
    const settingsRef = db.collection("sanaNet").doc("publicSettings");
    const result = await db.runTransaction(async tx => {
      const reads = [tx.get(eventRef), tx.get(transactionRef), tx.get(cardRef), tx.get(settingsRef)];
      if (requestedCustomerRef) reads.push(tx.get(requestedCustomerRef));
      const [eventSnap, transactionSnap, cardSnap, settingsSnap, requestedCustomerSnap] = await Promise.all(reads);
      if (eventSnap.exists || transactionSnap.exists) return { duplicate: true, customerId: cardSnap.exists ? cardSnap.data().customerId : null, piggyAddedMB: 0 };

      let customerId;
      let isFirstCard = false;
      if (cardSnap.exists) {
        customerId = cardSnap.data().customerId;
      } else {
        // The first genuinely charged card becomes the permanent account anchor.
        customerId = "cus_" + cardHash;
        isFirstCard = true;
      }
      const customerRef = db.collection("sanaNet").doc("customers").collection("items").doc(customerId);
      const customerSnap = requestedCustomerRef && requestedCustomerRef.id === customerId
        ? requestedCustomerSnap
        : await tx.get(customerRef);
      const settings = settingsSnap.exists ? (settingsSnap.data().settings || {}) : {};
      const loyalty = Array.isArray(settings.loyaltyPackages) ? settings.loyaltyPackages : [];
      const matchedPackage = loyalty.find(item => item && item.id === packageId);
      const piggyEnabled = settings["test-mode"] === false && settings.features && settings.features.piggyBank === true;
      const piggyAddedMB = piggyEnabled && matchedPackage && Number.isFinite(Number(matchedPackage.piggyAddMB))
        ? Math.max(0, Math.floor(Number(matchedPackage.piggyAddMB))) : 0;
      if (!customerSnap.exists && !isFirstCard) {
        throw new Error("CUSTOMER_IDENTITY_NOT_FOUND");
      }
      const currentPiggyMB = customerSnap.exists ? Math.max(0, Number(customerSnap.data().piggyMB) || 0) : 0;
      const currentCustomerData = customerSnap.exists ? customerSnap.data() : {};
      const progress = currentCustomerData.loyaltyProgress && typeof currentCustomerData.loyaltyProgress === "object"
        ? { ...currentCustomerData.loyaltyProgress } : {};
      const loyaltyEnabled = settings["test-mode"] === false && settings.features && settings.features.loyalty === true;
      let loyaltyReward = null;
      if (loyaltyEnabled && matchedPackage && Number.isFinite(Number(matchedPackage.targetCount)) && Number(matchedPackage.targetCount) > 0) {
        const current = Math.max(0, Number(progress[packageId] && progress[packageId].current) || 0);
        const target = Math.max(1, Math.floor(Number(matchedPackage.targetCount)));
        const next = current + 1;
        if (next >= target) {
          const rewardPool = db.collection("sanaNet").doc("pools").collection("loyalty_" + packageId);
          const rewardSnap = await tx.get(rewardPool.where("status", "==", "available").limit(1));
          if (!rewardSnap.empty) {
            const rewardDoc = rewardSnap.docs[0];
            const rewardCard = rewardDoc.data().card;
            if (typeof rewardCard === "string" && rewardCard.trim()) {
              loyaltyReward = { ref: rewardDoc.ref, card: rewardCard };
              progress[packageId] = { current: 0, rewards: Math.max(0, Number(progress[packageId] && progress[packageId].rewards) || 0) + 1 };
            } else {
              progress[packageId] = { current: target, rewards: Math.max(0, Number(progress[packageId] && progress[packageId].rewards) || 0) };
            }
          } else {
            progress[packageId] = { current: target, rewards: Math.max(0, Number(progress[packageId] && progress[packageId].rewards) || 0) };
          }
        } else {
          progress[packageId] = { current: next, rewards: Math.max(0, Number(progress[packageId] && progress[packageId].rewards) || 0) };
        }
      }

      const customerUpdate = {
        latestCardHash: cardHash,
        latestPackageId: packageId || null,
        lastChargeAt: FieldValue.serverTimestamp(),
        loyaltyProgress: progress,
        updatedAt: FieldValue.serverTimestamp()
      };
      if (isFirstCard) {
        tx.create(customerRef, {
          customerId,
          firstCardHash: cardHash,
          identityType: "first_charged_card",
          piggyMB: piggyAddedMB,
          ...customerUpdate,
          createdAt: FieldValue.serverTimestamp(),
          status: "active"
        });
      } else {
        if (piggyAddedMB > 0) customerUpdate.piggyMB = currentPiggyMB + piggyAddedMB;
        tx.update(customerRef, customerUpdate);
      }
      if (loyaltyReward) {
        tx.update(loyaltyReward.ref, {
          status: "issued", issuedTo: customerId, issuedAt: FieldValue.serverTimestamp(),
          issuedBy: "loyalty-auto", sourceEventId: eventId
        });
        tx.create(db.collection("sanaNet").doc("customerLedger").collection("items").doc("loyalty_" + hash(eventId)), {
          customerId, type: "loyalty_reward", packageId, card: loyaltyReward.card,
          eventId, createdAt: FieldValue.serverTimestamp()
        });
        tx.create(db.collection("sanaNet").doc("notifications").collection("items").doc("loyalty_" + hash(eventId)), {
          title: "تم إصدار كرت ولاء مجاني",
          message: "اكتمل عدد الشحنات المطلوبة وتم صرف كرت مجاني تلقائياً.",
          details: matchedPackage.name || packageId, type: "success", customerId,
          card: loyaltyReward.card, createdAt: FieldValue.serverTimestamp(), source: "router-event"
        });
      }

      tx.set(cardRef, {
        cardHash,
        customerId,
        routerId,
        packageId: packageId || null,
        firstCharged: isFirstCard,
        linkedAt: FieldValue.serverTimestamp(),
        lastChargeTransactionId: transactionId
      });
      tx.create(eventRef, {
        eventId,
        transactionId,
        routerId,
        eventType,
        cardHash,
        customerId,
        createdAt: FieldValue.serverTimestamp(),
        processed: true,
        packageId: packageId || null,
        piggyAddedMB
      });
      tx.create(transactionRef, {
        transactionId,
        routerId,
        eventId,
        cardHash,
        customerId,
        createdAt: FieldValue.serverTimestamp()
      });
      tx.create(db.collection("sanaNet").doc("audit").collection("items").doc(hash("router:" + routerId + ":" + transactionId)), {
        action: "trusted_card_charge_recorded",
        customerId,
        cardHash,
        routerId,
        transactionId,
        createdAt: FieldValue.serverTimestamp()
      });
      return { duplicate: false, customerId, firstCard: isFirstCard, piggyAddedMB };
    });

    return send(res, 200, {
      ok: true,
      duplicate: result.duplicate,
      customerId: result.customerId,
      firstCard: result.firstCard === true,
      piggyAddedMB: result.piggyAddedMB || 0,
      customerSession: result.customerId ? issueSession(result.customerId) : null,
      message: result.duplicate ? "تم التعرف على العملية المكررة دون إعادة تنفيذها." : "تم تسجيل حدث الشحن الموثوق وربط الكرت بهوية المستخدم."
    });
  } catch (error) {
    console.error("SANA trusted router event failed:", error && error.message ? error.message : error);
    return send(res, 500, { ok: false, error: "INTERNAL_ERROR", message: "تعذر تسجيل حدث الشحن." });
  }
};
