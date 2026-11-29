const { createHash } = require("node:crypto");
const { requireAdmin, validPoolId, FieldValue } = require("../../../lib/admin-pools");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(req.method === "OPTIONS" ? 204 : 405).end();
  }
  try {
    const auth = await requireAdmin(req);
    if (auth.error) return res.status(auth.error.status).json(auth.error.body);
    const poolId = req.body && req.body.poolId;
    const rawCards = req.body && req.body.cards;
    if (!validPoolId(poolId)) {
      return res.status(400).json({ ok: false, error: "INVALID_POOL", message: "معرّف المخزون غير صالح." });
    }
    if (!Array.isArray(rawCards) || rawCards.length < 1 || rawCards.length > 500) {
      return res.status(400).json({ ok: false, error: "INVALID_CARDS", message: "أرسل من 1 إلى 500 كرت في كل دفعة." });
    }
    const cards = [...new Set(rawCards.map(value => String(value).trim()).filter(Boolean))];
    if (!cards.length || cards.some(card => card.length > 128)) {
      return res.status(400).json({ ok: false, error: "INVALID_CARD_CODE", message: "تأكد من أرقام الكروت؛ الحد الأقصى 128 حرفاً." });
    }
    const collection = auth.db.collection("sanaNet").doc("pools").collection(poolId);
    let added = 0;
    let duplicates = 0;
    for (const card of cards) {
      const id = createHash("sha256").update(card, "utf8").digest("hex");
      const ref = collection.doc(id);
      const outcome = await auth.db.runTransaction(async transaction => {
        const matching = await transaction.get(collection.where("card", "==", card).limit(1));
        if (!matching.empty) return "duplicate";
        const existing = await transaction.get(ref);
        if (existing.exists) return "duplicate";
        transaction.create(ref, {
          card,
          status: "available",
          createdAt: FieldValue.serverTimestamp(),
          createdBy: auth.decoded.uid,
          source: "vercel-api"
        });
        return "added";
      });
      if (outcome === "added") added += 1;
      else duplicates += 1;
    }
    await auth.db.collection("sanaNet").doc("notifications").collection("items").add({
      title: "تم شحن مخزون الكروت",
      message: `أضيف ${added} كرت إلى مخزون ${poolId}.`,
      details: `المكرر أو الموجود مسبقاً: ${duplicates}`,
      type: "success",
      source: "vercel-api",
      createdBy: auth.decoded.uid,
      createdAt: FieldValue.serverTimestamp()
    });
    return res.status(200).json({ ok: true, poolId, received: cards.length, added, duplicates });
  } catch (error) {
    console.error("SANA NET pool upload error:", error && error.message ? error.message : error);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR", message: "تعذر رفع المخزون. تحقق من إعدادات Firebase في Vercel." });
  }
};
