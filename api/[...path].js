const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { createHash } = require("node:crypto");

const ADMIN_UID = "0pBbrIWNTSNLk0MpWSbJilYVJKD2";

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
      routerIntegration: "outbound-agent-preview"
    });
  }

  if (!["GET", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST, OPTIONS");
    return reply(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED", message: "طريقة الطلب غير مدعومة." });
  }

  try {
    const app = getAdminApp();
    const db = getFirestore(app);
    const isRouterAgent = path.startsWith("/router/agent/");
    let decoded = null;
    if (!isRouterAgent) {
      const authHeader = req.headers.authorization || "";
      const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      if (!tokenMatch) {
        return reply(res, 401, { ok: false, error: "AUTH_REQUIRED", message: "سجّل دخول المدير أولاً." });
      }
      try {
        decoded = await getAuth(app).verifyIdToken(tokenMatch[1], true);
      } catch {
        return reply(res, 401, { ok: false, error: "INVALID_TOKEN", message: "انتهت جلسة الدخول؛ سجّل الدخول مجدداً." });
      }
      if (decoded.uid !== ADMIN_UID) {
        return reply(res, 403, { ok: false, error: "ADMIN_ONLY", message: "هذه العملية مخصصة لمدير سنا نت." });
      }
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


    // Router agent channel: outbound polling works behind NAT/CGNAT.
    // Configure SANA_ROUTER_TOKEN as a Vercel server-only environment variable.
    if (path.startsWith("/router/agent/")) {
      const configuredToken = process.env.SANA_ROUTER_TOKEN || "";
      const suppliedToken = String(req.headers["x-sana-router-token"] || "");
      if (!configuredToken || suppliedToken.length < 32 || suppliedToken !== configuredToken) {
        return reply(res, 401, { ok: false, error: "ROUTER_AUTH_FAILED" });
      }
      const routerId = "SANA-NET";
      const routerRef = db.collection("sanaNet").doc("routers").collection("devices").doc(routerId);

      // RouterOS 6 friendly plain-text protocol: no JSON response parser required on the router.
      if (req.method === "POST" && path === "/router/agent/ros/heartbeat") {
        const body = req.body || {};
        await routerRef.set({
          online: true,
          lastSeenAt: FieldValue.serverTimestamp(),
          version: String(body.version || "RouterOS 6").slice(0, 40),
          identity: String(body.identity || routerId).slice(0, 80),
          resource: {
            uptime: String(body.uptime || "").slice(0, 80),
            cpuLoad: Number.isFinite(Number(body.cpuLoad)) ? Number(body.cpuLoad) : null,
            freeMemory: Number.isFinite(Number(body.freeMemory)) ? Number(body.freeMemory) : null
          }
        }, { merge: true });
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        return res.status(200).send("OK");
      }
      if (req.method === "GET" && path === "/router/agent/ros/next") {
        const commandsRef = db.collection("sanaNet").doc("routerCommands").collection(routerId);
        const snap = await commandsRef.where("status", "==", "queued").orderBy("createdAt", "asc").limit(1).get();
        let claimed = null;
        if (!snap.empty) {
          const doc = snap.docs[0];
          claimed = await db.runTransaction(async tx => {
            const fresh = await tx.get(doc.ref);
            if (!fresh.exists || fresh.data().status !== "queued") return null;
            tx.update(doc.ref, { status: "claimed", claimedAt: FieldValue.serverTimestamp(), attempts: FieldValue.increment(1) });
            const p = fresh.data().payload || {};
            return [doc.id, fresh.data().action, p.username || "", p.password || "", p.profile || "", p.server || "", p.comment || ""]
              .map(value => String(value).replace(/[|\\r\\n]/g, " ")).join("|");
          });
        }
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        return res.status(200).send(claimed || "NONE");
      }
      if (req.method === "POST" && path === "/router/agent/ros/result") {
        const body = req.body || {};
        const commandId = String(body.commandId || "");
        if (!/^[a-zA-Z0-9_-]{8,120}$/.test(commandId)) {
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          return res.status(400).send("INVALID_COMMAND_ID");
        }
        const commandRef = db.collection("sanaNet").doc("routerCommands").collection(routerId).doc(commandId);
        const updated = await db.runTransaction(async tx => {
          const current = await tx.get(commandRef);
          if (!current.exists || current.data().status !== "claimed") return false;
          tx.update(commandRef, {
            status: body.ok === true ? "completed" : "failed",
            result: String(body.result || "").slice(0, 2000),
            completedAt: FieldValue.serverTimestamp()
          });
          return true;
        });
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        return res.status(updated ? 200 : 409).send(updated ? "OK" : "COMMAND_NOT_CLAIMED");
      }
      if (req.method === "POST" && path === "/router/agent/heartbeat") {
        const body = req.body || {};
        const safe = {
          online: true,
          lastSeenAt: FieldValue.serverTimestamp(),
          version: String(body.version || "unknown").slice(0, 40),
          identity: String(body.identity || routerId).slice(0, 80),
          resource: {
            uptime: String((body.resource || {}).uptime || "").slice(0, 80),
            cpuLoad: Number.isFinite(Number((body.resource || {}).cpuLoad)) ? Number((body.resource || {}).cpuLoad) : null,
            freeMemory: Number.isFinite(Number((body.resource || {}).freeMemory)) ? Number((body.resource || {}).freeMemory) : null
          }
        };
        await routerRef.set(safe, { merge: true });
        return reply(res, 200, { ok: true, routerId, serverTime: new Date().toISOString() });
      }
      if (req.method === "GET" && path === "/router/agent/next") {
        const commandsRef = db.collection("sanaNet").doc("routerCommands").collection(routerId);
        const snap = await commandsRef.where("status", "==", "queued").orderBy("createdAt", "asc").limit(1).get();
        if (snap.empty) return reply(res, 200, { ok: true, command: null });
        const doc = snap.docs[0];
        const claimed = await db.runTransaction(async tx => {
          const fresh = await tx.get(doc.ref);
          if (!fresh.exists || fresh.data().status !== "queued") return null;
          tx.update(doc.ref, { status: "claimed", claimedAt: FieldValue.serverTimestamp(), attempts: FieldValue.increment(1) });
          return { id: doc.id, action: fresh.data().action, payload: fresh.data().payload || {} };
        });
        return reply(res, 200, { ok: true, command: claimed });
      }
      if (req.method === "POST" && path === "/router/agent/result") {
        const body = req.body || {};
        const commandId = String(body.commandId || "");
        if (!/^[a-zA-Z0-9_-]{8,120}$/.test(commandId)) return reply(res, 400, { ok: false, error: "INVALID_COMMAND_ID" });
        const commandRef = db.collection("sanaNet").doc("routerCommands").collection(routerId).doc(commandId);
        const updated = await db.runTransaction(async tx => {
          const current = await tx.get(commandRef);
          if (!current.exists || current.data().status !== "claimed") return false;
          tx.update(commandRef, {
            status: body.ok === true ? "completed" : "failed",
            result: String(body.result || "").slice(0, 2000),
            completedAt: FieldValue.serverTimestamp()
          });
          return true;
        });
        if (!updated) return reply(res, 409, { ok: false, error: "COMMAND_NOT_CLAIMED" });
        return reply(res, 200, { ok: true });
      }
      return reply(res, 404, { ok: false, error: "ROUTER_AGENT_ROUTE_NOT_FOUND" });
    }

    if (path === "/admin/router/commands" && req.method === "GET") {
      const snap = await db.collection("sanaNet").doc("routerCommands").collection("SANA-NET")
        .orderBy("createdAt", "desc").limit(30).get();
      return reply(res, 200, { ok: true, commands: snap.docs.map(doc => ({ id: doc.id, ...doc.data() })) });
    }

    if (path === "/admin/router/status" && req.method === "GET") {
      const snap = await db.collection("sanaNet").doc("routers").collection("devices").doc("SANA-NET").get();
      return reply(res, 200, { ok: true, router: snap.exists ? { id: "SANA-NET", ...snap.data() } : null });
    }

    if (path === "/admin/router/commands" && req.method === "POST") {
      const body = req.body || {};
      const allowed = new Set(["get-resource", "get-interfaces", "get-hotspot-active", "get-hotspot-users", "disconnect-hotspot-user", "create-hotspot-user", "disable-hotspot-user", "enable-hotspot-user"]);
      const action = String(body.action || "");
      if (!allowed.has(action)) return reply(res, 400, { ok: false, error: "UNSUPPORTED_ROUTER_ACTION" });
      const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
      const cleanPayload = {};
      for (const key of ["username", "password", "profile", "server", "comment"]) {
        if (payload[key] !== undefined) cleanPayload[key] = String(payload[key]).slice(0, 128);
      }
      if (["disconnect-hotspot-user", "disable-hotspot-user", "enable-hotspot-user"].includes(action) && !cleanPayload.username) {
        return reply(res, 400, { ok: false, error: "USERNAME_REQUIRED" });
      }
      if (action === "create-hotspot-user" && (!cleanPayload.username || !cleanPayload.password)) {
        return reply(res, 400, { ok: false, error: "USERNAME_AND_PASSWORD_REQUIRED" });
      }
      const ref = await db.collection("sanaNet").doc("routerCommands").collection("SANA-NET").add({
        action, payload: cleanPayload, status: "queued",
        createdAt: FieldValue.serverTimestamp(), createdBy: decoded.uid
      });
      return reply(res, 202, { ok: true, commandId: ref.id, status: "queued" });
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
