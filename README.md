# Aisle — multi-surface Point of Sale

A grocery POS with four surfaces on one MongoDB database:

| Surface | Port | Who | Status |
|---|---|---|---|
| **Cashier terminal** (`apps/cashier`) | 3001 | Till operators: scan, bill, pay, QR handoff | Built and tested |
| **Admin portal** (`apps/admin`) | 3002 | Owner, managers, cashiers, stock clerks — each sees their own tools | Built and tested |
| **Shopper API** (`apps/shop`) | 3000 | The JSON API the phone app talks to (`/api/v1/*`) | Built and tested |
| **Shopper app** (`apps/mobile`, Expo SDK 57) | Expo Go | Customers: search, shelf location on a store map, live price and stock, nutrition, scan-to-add, cart with offers, QR express checkout, past orders | Built and tested |

## What is done

- **`packages/core`**: the domain logic, with no framework and no I/O. It covers integer-paise money, the GST engine (tax-inclusive back-out, CGST/SGST/IGST split, GSTIN checksum), the bill engine (bill discounts allocated across lines, cash round-off, MRP ceiling, expiry warnings), promotions (BOGO, bundles, thresholds, stacking), loyalty, EAN/UPC check digits with in-store weighed labels, HMAC-signed single-use cart QR tokens, UPI intents and the Open Food Facts enrichment client. **35 tests pass**, including a fuzz test of 500 random bills that all balance to the paisa.
- **`packages/db`**: the MongoDB data layer, verified end-to-end against a live MongoDB 8 replica set by `npm run db:check` (40/40 pass). It contains:
  - `$jsonSchema` validators on 30 collections
  - ~70 indexes, each annotated with the query it serves
  - 5 views
  - an idempotent migration runner
  - a transactional checkout (stock decrement with FEFO batches, append-only stock ledger, gapless bill numbers, idempotency keys, supervisor approvals), plus void, held bills, shifts and the cash drawer
  - inventory (goods receipt, adjustments, wastage, stock reconciliation)
  - analytics, including a `$merge` materialised daily rollup and the QR-impact chart
  - real-time updates from change streams over SSE
  - Argon2id auth with lockout, shopper OTP login and rate limits
- **Seed data**: 400 **real** Indian products from Open Food Facts / Open Beauty Facts, with real barcodes, photos and nutrition (`scripts/build-catalog.mjs`). Prices are synthetic. The seed generates 90 days of history through the real bill engine.
- **`packages/ui`**: design tokens for the three surfaces (WCAG-checked), plus Button, Dialog, Sheet, Tabs, Stat, Sparkline, AnimatedNumber, DietMark (FSSAI veg dot) and NutriScore.

## Run it

**1. Start MongoDB.** Keep this window open; Ctrl+C stops it.

```bash
npm run db:local     # no Docker: runs .mongo/bin/mongod.exe as replica set rs0
```

Or, if Docker Desktop works on your machine: `npm run db:up`. That also starts Redis and Mongo Express at http://localhost:8081.

**2. In a second window, build and fill the database** (only needed once, or to reset):

```bash
npm run db:migrate   # 33 collections, 71 indexes, 5 views
npm run db:seed      # 400 real products, ~7,000 bills, 90 days of history
```

**3. Check it:**

```bash
npm test -w @aisle/core   # 35 unit tests: money, GST, bills, barcodes, QR tokens, promotions
npm run db:check          # 40 end-to-end checks against the live database
```

`db:check` runs the real shopper → QR → till → payment flow, a two-tills race for the last unit, a void, and the integrity proofs. It doubles as a viva demo.

**Browse the data:** MongoDB Compass (free GUI) → connect to `mongodb://127.0.0.1:27017/?directConnection=true` → database `aisle`.

### The shopper app on your phone (Expo Go, SDK 57)

The phone and the computer must be on the **same Wi-Fi**. Install **Expo Go** from the Play Store or App Store.

```bash
npm run dev:shop     # the shopper API on 0.0.0.0:3000; allow it through Windows Firewall (Private networks) when asked
npm run dev:mobile   # starts Metro and prints a QR code
```

Scan that QR with Expo Go (Android) or the Camera app (iPhone). The app finds the API by itself: it uses the same computer Metro is served from, on port 3000. If it shows "Can't reach the store", open **Account → App settings** and type `http://<your PC's LAN IP>:3000`. The page at http://localhost:3000 lists your LAN IPs.

**Express checkout demo:**

1. In the app, add a few items. You can use **Search**, or the **Scan** tab with real product barcodes.
2. Open **Cart → Check out at the counter**. A QR appears.
3. On the cashier terminal (http://localhost:3001), open a shift and scan that QR. You can also paste its text into the scan box.
4. The phone flips to **"Scanned! Pay at the counter"**.
5. Take payment at the till. The phone shows **"Paid. Thank you!"** with the bill number.

To try it without a phone, run `npx expo start --web` in `apps/mobile`. The app also runs in a browser at http://localhost:8081, but the camera scanner needs a real device.

## Deploy (GitHub + Netlify + MongoDB Atlas)

Netlify runs the web apps, but it can't reach a MongoDB on your laptop. The database has to live in the cloud: use **MongoDB Atlas**. Its free M0 tier is a replica set, so transactions work.

**1. Database (Atlas):**

1. Create a free M0 cluster.
2. Under **Database Access**, add a database user.
3. Under **Network Access**, allow `0.0.0.0/0`. Netlify has no fixed IP address.
4. Copy the connection string (`mongodb+srv://…`).
5. Fill the cloud database from your PC once:

```powershell
$env:MONGODB_URI="mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority"
npm run db:migrate
npm run db:seed
```

**2. Code (GitHub):**

1. Create an empty **private** repository on github.com.
2. Push this folder to it. `.env` and `.mongo/` are git-ignored, so no secrets go up.

**3. Sites (Netlify):** Go to **Add new site → Import from GitHub** and pick the repo. Create one Netlify site per app:

| Site | Base directory | Package directory | Extra env vars |
|---|---|---|---|
| Admin portal | *(empty)* | `apps/admin` | none |
| Cashier terminal | *(empty)* | `apps/cashier` | none |
| Shopper API | *(empty)* | `apps/shop` | none |
| Shopper web app (optional) | `apps/mobile` | *(empty)* | `EXPO_PUBLIC_API_URL` = the Shopper API site's URL |

Each app folder has a `netlify.toml` with the build command and publish folder. Netlify detects Next.js by itself.

Give the three Next.js sites the **same** values for:
- `MONGODB_URI`
- `MONGODB_DB=aisle`
- `AUTH_SECRET`
- `CART_TOKEN_SECRET`

Copy the two secrets from your local `.env`. The cashier and the shopper API must share `CART_TOKEN_SECRET`, or the cashier can't read the shopper's checkout QR codes.

**Phone app against the deployed API:** create `apps/mobile/.env` containing `EXPO_PUBLIC_API_URL=https://<your-shop-site>.netlify.app`, then run `npx expo start`. The phone no longer needs to be on your Wi-Fi.

**Live updates:** Netlify stops a function after about 10 seconds. Because of that, the live price/sales stream ends itself every 8 s and the browser reconnects 1 s later. Set `SSE_MAX_SECONDS` to change that limit.

**Warning:** the demo staff passwords are in this README. Keep the repository private. Before sharing a public link, change the owner and manager passwords on the Staff page.

## Who can do what

| | Owner | Manager | Cashier | Stock clerk |
|---|---|---|---|---|
| Sales statistics (today, month, trends) | ✓ incl. profit | ✓ | — | — |
| Low stock, top sellers, expiry, dead stock | ✓ | ✓ | — | stock only |
| Add a product by barcode (auto-filled from Open Food Facts) | goes live | goes live | **sent for approval** | **sent for approval** |
| Verify / reject requested products | ✓ | ✓ | — | — |
| Create, pause, end offers | ✓ | ✓ | — | — |
| Counters: who worked which till, drawer variance | ✓ | ✓ | — | — |
| Add staff | managers + everyone | cashiers, clerks | — | — |

Cashiers can also request a product straight from the till: scan an unknown barcode and press **Ask manager to add it**.

Run the portal with `npm run dev:admin` and open http://localhost:3002.

## Demo accounts

These are development seed data only. They are defined in `packages/db/src/seed/run.ts` (`DEMO_STAFF`).

| Role | Login | Password | Till PIN |
|---|---|---|---|
| Owner | owner@aisle.store | AisleOwner#2026 | 1357 |
| Manager | manager@aisle.store | AisleManager#2026 | 2468 |
| Cashier | EMP-2001 / EMP-2002 / EMP-2003 | AisleTill#2026 | — |
| Stock clerk | stock@aisle.store | AisleStock#2026 | — |

Demo shopper phone: `9876543210`. Outside production, the OTP is shown on screen.

## Why MongoDB, explained in DBMS terms

| SQL concept | Where it lives here |
|---|---|
| CHECK / NOT NULL / ENUM | `packages/db/src/collections/validators.ts` |
| Indexes and query plans | `packages/db/src/indexes/index.ts` (ESR rule, partial, TTL, text, 2dsphere) |
| Views / materialised views | `packages/db/src/pipelines/views.ts`, `refreshDailyRollup()` |
| ACID transactions | `completeSale()` in `services/checkout.ts` |
| Triggers / NOTIFY | change streams in `realtime.ts` |
| Integrity proof | `reconcileStock()`: the ledger sum always equals on-hand stock |
