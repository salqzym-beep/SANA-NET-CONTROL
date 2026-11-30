const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const ADMIN_UID = "0pBbrIWNTSNLk0MpWSbJilYVJKD2";

function getApp() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON");
  const serviceAccount = JSON.parse(raw);
  if (serviceAccount.private_key) {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, "\n");
  }
  return initializeApp({
    credential: cert(serviceAccount),
    projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id
  });
}

async function requireAdmin(req) {
  const match = String(req.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
  if (!match) return { error: { status: 401, body: { ok: false, error: "AUTH_REQUIRED", message: "سجّل دخول المدير أولاً." } } };
  const app = getApp();
  let decoded;
  try {
    decoded = await getAuth(app).verifyIdToken(match[1], true);
  } catch {
    return { error: { status: 401, body: { ok: false, error: "INVALID_TOKEN", message: "انتهت جلسة الدخول؛ سجّل الدخول مجدداً." } } };
  }
  if (decoded.uid !== ADMIN_UID) {
    return { error: { status: 403, body: { ok: false, error: "ADMIN_ONLY", message: "هذه العملية مخصصة لمدير سنا نت." } } };
  }
  return { app, db: getFirestore(app), decoded };
}

function validPoolId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

module.exports = { requireAdmin, validPoolId, FieldValue };
