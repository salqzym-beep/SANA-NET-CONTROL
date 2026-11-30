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
      routerIntegration: "router-initiated-cloud-heartbeat"
    });
  }

  if (!["GET", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST, OPTIONS");
    return reply(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED", message: "طريقة الطلب غير مدعومة." });
  }

  try {
    const app = getAdminApp();
    if (req.method === "GET" && path === "/router/heartbeat") {
      const expected = process.env.SANA_ROUTER_TOKEN || "";
      const supplied = String(req.headers["x-router-token"] || "");
      const routerId = String(req.query.routerId || "");
      if (!expected || supplied.length !== expected.length ||
          !require("node:crypto").timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
        return reply(res, 401, { ok: false, error: "ROUTER_AUTH_FAILED" });
      }
      if (!/^[a-zA-Z0-9_-]{8,80}$/.test(routerId)) return reply(res, 400, { ok: false, error: "INVALID_ROUTER_ID" });
      const db = getFirestore(app);
      const ref = db.collection("sanaNet").doc("routers").collection("items").doc(routerId);
      const snap = await ref.get();
      if (!snap.exists || snap.data().enabled === false) return reply(res, 404, { ok: false, error: "ROUTER_NOT_REGISTERED" });
      await ref.set({ connectionStatus: "online", lastSeen: FieldValue.serverTimestamp(), lastHeartbeatAt: FieldValue.serverTimestamp() }, { merge: true });
      return reply(res, 200, { ok: true, status: "online", routerId });
    }
    const authHeader = req.headers.authorization || "";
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

    if (req.method === "GET" && path === "/admin/routers/setup-script") {
      const authHeader = req.headers.authorization || "";
      const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      if (!tokenMatch) return reply(res, 401, { ok: false, error: "AUTH_REQUIRED" });
      let setupUser;
      try { setupUser = await getAuth(app).verifyIdToken(tokenMatch[1], true); }
      catch { return reply(res, 401, { ok: false, error: "INVALID_TOKEN" }); }
      if (setupUser.uid !== ADMIN_UID) return reply(res, 403, { ok: false, error: "ADMIN_ONLY" });
      const routerId = String(req.query.id || "");
      const secret = process.env.SANA_ROUTER_TOKEN || "";
      if (!secret) return reply(res, 503, { ok: false, error: "ROUTER_BRIDGE_NOT_CONFIGURED", message: "مفتاح الربط غير مضبوط في بيئة Vercel." });
      if (!/^[a-zA-Z0-9_-]{8,80}$/.test(routerId)) return reply(res, 400, { ok: false, error: "INVALID_ROUTER_ID" });
      const routerRef = db.collection("sanaNet").doc("routers").collection("items").doc(routerId);
      const routerSnap = await routerRef.get();
      if (!routerSnap.exists || routerSnap.data().enabled === false) return reply(res, 404, { ok: false, error: "ROUTER_NOT_REGISTERED" });
      const deploymentHost = process.env.VERCEL_ENV === "production" ? "https://sana-net-control.vercel.app" : (process.env.VERCEL_URL ? "https://" + process.env.VERCEL_URL : "https://sana-net-control.vercel.app");
      const endpoint = deploymentHost + "/api/router/heartbeat?routerId=" + encodeURIComponent(routerId);
      const source = [
        '# SANA NET - RouterOS 6.49+ outbound cloud link',
        '/system script remove [find name="sana-net-cloud-link"]',
        '/system scheduler remove [find name="sana-net-cloud-link"]',
        '/system script add name="sana-net-cloud-link" policy=read,ftp,test source="/tool fetch url=\\\"' + endpoint + '\\\" http-method=get http-header-field=\\\"X-Router-Token:' + secret + '\\\" keep-result=no"',
        '/system scheduler add name="sana-net-cloud-link" start-time=startup interval=30s on-event="/system script run sana-net-cloud-link" policy=read,write,policy,ftp,test',
        '/system script run sana-net-cloud-link'
      ].join("\r\n");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="sana-net-cloud-link.rsc"');
      return res.status(200).send(source);
    }

    if (req.method === "GET" && path === "/admin/routers") {
      const snap = await db.collection("sanaNet").doc("routers").collection("items").orderBy("createdAt", "desc").get();
      return reply(res, 200, { ok: true, routers: snap.docs.map(doc => {
        const d = doc.data();
        return { id:doc.id, name:d.name, host:d.host, port:d.port, username:d.username||"", notes:d.notes||"",
          enabled:d.enabled!==false, connectionStatus:d.connectionStatus||"not-connected", lastSeen:d.lastSeen||null, createdAt:d.createdAt||null, updatedAt:d.updatedAt||null };
      }) });
    }
    if (req.method === "POST" && path === "/admin/routers") {
      const body=req.body||{}, id=body.id?String(body.id):require("node:crypto").randomUUID();
      const name=String(body.name||"").trim(), host=String(body.host||"").trim();
      const username=String(body.username||"").trim(), notes=String(body.notes||"").trim();
      const port=Number(body.port||8728), enabled=body.enabled!==false;
      if(!/^[a-zA-Z0-9_-]{8,80}$/.test(id)||!name||name.length>80||!host||host.length>253||/[\\s/]/.test(host)||
         !Number.isInteger(port)||port<1||port>65535||username.length>64||notes.length>240)
        return reply(res,400,{ok:false,error:"INVALID_ROUTER",message:"تحقق من اسم الراوتر والعنوان والمنفذ والحقول المدخلة."});
      const ref=db.collection("sanaNet").doc("routers").collection("items").doc(id), old=await ref.get();
      const record={name,host,port,username,notes,enabled,connectionStatus:old.exists?(old.data().connectionStatus||"not-connected"):"not-tested",updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid};
      if(!old.exists){record.createdAt=FieldValue.serverTimestamp();record.createdBy=decoded.uid;}
      await ref.set(record,{merge:true});
      return reply(res,200,{ok:true,id,message:"تم حفظ بيانات الراوتر. بانتظار تنفيذ ملف الربط وظهور أول إشارة اتصال."});
    }
    if (req.method === "POST" && path === "/admin/routers/delete") {
      const id=String((req.body&&req.body.id)||"");
      if(!/^[a-zA-Z0-9_-]{8,80}$/.test(id)) return reply(res,400,{ok:false,error:"INVALID_ROUTER_ID",message:"معرّف الراوتر غير صالح."});
      const ref=db.collection("sanaNet").doc("routers").collection("items").doc(id), old=await ref.get();
      if(!old.exists) return reply(res,404,{ok:false,error:"ROUTER_NOT_FOUND",message:"الراوتر غير موجود."});
      await ref.delete(); return reply(res,200,{ok:true,id});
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
