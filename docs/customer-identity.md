# SANA NET customer identity and transaction safety

## Trusted router event

`POST /api/router-event` is a server-to-server endpoint. It accepts only signed events using the server-only `SANA_ROUTER_EVENT_SECRET` (minimum 32 characters).

Required headers:
- `x-sana-timestamp`: Unix timestamp in seconds; maximum clock difference is five minutes.
- `x-sana-signature`: lowercase or uppercase hex HMAC-SHA256 of the exact canonical request string `<timestamp>.<JSON.stringify(requestBody)>`.

The router integration must serialize the JSON body consistently, calculate the HMAC using the shared secret, and send it over HTTPS. The secret must never be embedded in hotspot JavaScript, config.js, or public Firestore settings.

Required JSON:
```json
{
  "eventId": "unique-router-event-id",
  "transactionId": "unique-charge-transaction-id",
  "routerId": "stable-router-id",
  "cardCode": "actual-card-credential",
  "eventType": "card_charged",
  "packageId": "admin-configured-package-id"
}
```

For a later card linked to an existing customer, a trusted router-side integration may send `customerId` only after it has authenticated the existing customer. Never let the browser choose this value.

## Identity and idempotency
- The first card in a verified charge event anchors the customer identity (`cus_` plus SHA-256 of the first card credential).
- Subsequent cards are linked only by a trusted event carrying an existing customer ID; a card already linked elsewhere is not silently reassigned.
- Event ID and router transaction ID are independently idempotent.
- The customer-card mapping, router event, transaction ledger and audit entry are written atomically.
- The raw card used for identity is not stored in the identity ledger; only its SHA-256 hash is stored there.
- A duplicate event never credits the piggy bank again.

## Piggy bank rules
- A charge credits piggy MB only when the admin-published settings have test mode off, the piggy-bank feature enabled, and the event's package ID matches an admin-configured loyalty package with a positive `piggyAddMB`.
- The browser cannot submit a balance, an MB amount, or a package credit.
- Claiming a piggy tier reads the required MB amount from admin-published settings, checks the server-side balance and available stock, and atomically debits the balance, marks one stock card issued, writes a ledger entry and notification.
- A repeated claim request ID returns the original claim instead of issuing another card.
- Customer API sessions are signed with `SANA_CUSTOMER_SESSION_SECRET` (minimum 32 characters), separate from the router event secret.

## Required server environment variables
- `FIREBASE_SERVICE_ACCOUNT_JSON`
- `FIREBASE_PROJECT_ID`
- `SANA_ROUTER_EVENT_SECRET`
- `SANA_CUSTOMER_SESSION_SECRET`

Never expose any of these values in client-side files or public Firestore settings.

## Integration status and go-live gate
The server receiver, customer API, and transaction safeguards are implemented in the repository branch. They are not live until the environment variables are configured and the router integration sends real, signed charge events. The customer session returned by the trusted router event must be delivered to the authenticated customer's browser through a protected router/captive-portal handoff; do not expose the event endpoint or its secret to the public hotspot page.

Until the real router handoff and a live end-to-end test are complete, keep customer rewards disabled in the admin panel. Do not simulate successful charges or customer sessions.
