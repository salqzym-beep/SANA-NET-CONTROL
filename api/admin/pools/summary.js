const { requireAdmin } = require("../../../lib/admin-pools");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, OPTIONS");
    return res.status(req.method === "OPTIONS" ? 204 : 405).end();
  }
  try {
    const auth = await requireAdmin(req);
    if (auth.error) return res.status(auth.error.status).json(auth.error.body);
    const pools = await auth.db.collection("sanaNet").doc("pools").listCollections();
    const result = {};
    for (const pool of pools) {
      const [totalSnap, availableSnap] = await Promise.all([
        pool.count().get(),
        pool.where("status", "==", "available").count().get()
      ]);
      const total = totalSnap.data().count;
      const available = availableSnap.data().count;
      result[pool.id] = { total, available, unavailable: Math.max(0, total - available) };
    }
    return res.status(200).json({ ok: true, pools: result });
  } catch (error) {
    console.error("SANA NET pool summary error:", error && error.message ? error.message : error);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR", message: "تعذر قراءة المخزون. تحقق من إعدادات Firebase في Vercel." });
  }
};
