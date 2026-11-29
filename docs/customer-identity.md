# SANA NET customer identity and duplicate protection

## Trusted event endpoint

`POST /api/router-event` accepts only server-to-server events signed with the Vercel environment variable `SANA_ROUTER_EVENT_SECRET`.

Required header:
`x-sana-router-secret: <secret>`

Required JSON:
```json
{
  "eventId": "unique-router-event-id",
  "transactionId": "unique-charge-transaction-id",
  "routerId": "stable-router-id",
  "cardCode": "actual-card-credential",
  "eventType": "card_charged"
}
```

For a later card belonging to an existing customer, the trusted router integration may additionally send `customerId: cus_<first-card-hash>`. The customer must exist and the card must not already belong to another customer.

## Guarantees
- The first card reported by an authenticated router charge event anchors the permanent customer ID (`cus_` + SHA-256 of that card).
- Later cards can be linked only through a trusted event carrying the existing customer ID.
- Event ID and router transaction ID are independently idempotent. Replays return `duplicate: true` and do not repeat writes.
- Card credentials are stored only as SHA-256 hashes in the identity ledger.
- Customer-card mapping, event ledger, transaction ledger, and audit entry are written in one Firestore transaction.
- The endpoint does not issue rewards or invent card codes.

## Required deployment configuration

Set `SANA_ROUTER_EVENT_SECRET` as a server-only Vercel environment variable. Never put it in browser code, `config.js`, or public Firestore settings.

## Integration status

This is the secure server-side receiver and identity ledger. It is not active until MikroTik/router integration sends real charge events. Do not simulate this endpoint from the public hotspot page. Customer-facing wallet, piggy-bank, loyalty, and wheel operations must remain disabled until a separately authenticated customer session and authoritative charge source are connected.