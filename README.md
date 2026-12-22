# QueueFlow

Multi-tenant live queue management backend for clinics and salons (Node.js, Express 5, MongoDB / Mongoose 9, Socket.io v4, Zod 4, JWT).

## Project Structure

- `server/API_CONTRACT.md` — REST endpoints, Socket.io real-time contract, error envelope, and Mongoose schemas
- `server/src/` — Express app, models, services, middleware, routes, controllers, and Socket.io server
- `server/scripts/` — One-off maintenance scripts (`sync-indexes.js`)
- `server/tests/` — Unit and MongoDB Atlas integration tests (`node --test` + `supertest` + `socket.io-client`)
- `server/.env.example` — Required environment variables template

## Setup & Commands

```bash
cd server
npm install
cp .env.example .env   # fill MONGODB_URI, MONGODB_TEST_URI (must end in _test), JWT_SECRET (>=32 chars), TRUST_PROXY_HOPS (1 behind one proxy)
npm run dev            # starts server on PORT (default 5000)
npm test               # runs unit and Atlas _test integration tests sequentially
```

> **Phone number format:** `customerPhone` is optional. Local formats starting with `0` (such as `03xx`) are rejected by validation; the frontend must send international format (e.g. `+923001112233` or `923001112233`), which the backend canonicalizes to `+<digits>`.

> **Index note:** When upgrading existing databases after schema index changes, run `node scripts/sync-indexes.js` from `server/` so MongoDB replaces superseded indexes on `Ticket`.

## Known Limitations

- **Waiting cap soft overshoot:** The 200-waiting-ticket cap checks `countDocuments` before incrementing `Counter` (to avoid burning token numbers on rejected joins), so concurrent requests arriving at 199 waiting tickets can briefly overshoot 200 (accepted for MVP).
- **Token number gaps:** `Counter.$inc` is atomic and never rolled back; rejected ticket writes, cancellations, or `no_show` transitions leave gaps in `tokenNumber`.
- **Local midnight rollover:** `dateKey` flips at `00:00` in `Business.timezone` (default `Asia/Karachi`). Any tickets still `waiting` or `serving` past local midnight are cancelled on the first request of the new day (late-night clinics/salons cannot span across midnight in one session).
- **Per-slug rate limit exhaustion:** The per-slug public join rate limit counts all join attempts (including invalid `joinCode` attempts), so repeated bad join attempts against one slug can briefly block legitimate customers on that slug.
- **Business deactivation & active sockets:** Deactivating a staff user disconnects `user:<userId>` sockets immediately, but deactivating a `Business` does not yet force-disconnect sockets because no business-deactivation endpoint exists.
- **WebSocket connections without `Origin`:** `allowRequest` enforces `CORS_ORIGIN` whenever an `Origin` header is present on polling or WebSocket upgrades, and allows requests without an `Origin` header (non-browser clients carry no ambient credentials; staff auth still requires a valid JWT).
- **Out-of-order socket updates:** Under concurrent queue mutations, real-time `ticket:updated` events may arrive out of order on clients; payloads include `serverTime`, and clients should treat REST snapshots (`GET /api/queue/tickets` or public board/ticket endpoints) as authoritative on reconnect or timestamp regression.
