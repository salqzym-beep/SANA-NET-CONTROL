const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { initializeApp } = require("firebase-admin/app");

initializeApp();

/**
 * Basic backend health endpoint.
 * RouterOS operations must be implemented server-side after the router
 * connection method and credentials are configured. Never expose router
 * credentials or MikroTik API access directly in browser code.
 */
exports.health = onRequest(
  {
    region: "me-central1",
    cors: true,
  },
  (req, res) => {
    if (req.method !== "GET") {
      res.set("Allow", "GET").status(405).json({
        ok: false,
        error: "METHOD_NOT_ALLOWED",
      });
      return;
    }

    logger.info("SANA NET backend health check");
    res.status(200).json({
      ok: true,
      service: "SANA NET Cloud Functions",
      status: "ready",
      routerIntegration: "not-configured",
    });
  }
);
