# QueueFlow

Multi-tenant live queue management backend for clinics and salons (Node.js, Express 5, MongoDB / Mongoose 9, Zod 4, JWT).

## Project Structure

- `server/API_CONTRACT.md` — REST endpoints, Socket.io real-time contract, error envelope, and Mongoose schemas
- `server/src/` — Express app, models, services, middleware, routes, and controllers
- `server/tests/` — Unit and MongoDB Atlas integration tests (`node --test` + `supertest`)
- `server/.env.example` — Required environment variables template

## Setup & Commands

```bash
cd server
npm install
cp .env.example .env   # fill MONGODB_URI, MONGODB_TEST_URI (must end in _test), JWT_SECRET (>=32 chars)
npm run dev            # starts server on PORT (default 5000)
npm test               # runs unit and Atlas _test integration tests sequentially
```

> **Note:** When upgrading existing databases after schema index changes, run `Ticket.syncIndexes()` (or drop the superseded index) so MongoDB replaces older unique indexes with the current `{ businessId, dateKey, customerPhone }` partial unique index.

## Known Limitations

- **Waiting cap soft overshoot:** The 200-waiting-ticket cap checks `countDocuments` before incrementing `Counter` (to avoid burning token numbers on rejected joins), so concurrent requests arriving at 199 waiting tickets can briefly overshoot 200.
- **Token number gaps:** `Counter.$inc` is atomic and never rolled back; rejected ticket writes, cancellations, or `no_show` transitions leave gaps in `tokenNumber`.
- **Local midnight rollover:** `dateKey` flips at `00:00` in `Business.timezone` (default `Asia/Karachi`). Any tickets still `waiting` or `serving` past local midnight are cancelled on the first request of the new day (late-night clinics/salons cannot span across midnight in one session).
- **Out-of-order socket updates:** Under concurrent queue mutations, real-time `ticket:updated` events may arrive out of order on clients; Phase 3 payloads include `serverTime`, and clients should treat REST snapshots (`GET /api/queue/tickets` or public board/ticket endpoints) as authoritative on reconnect or timestamp regression.
