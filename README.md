# RestroFlow

RestroFlow is a restaurant operations platform. Guests scan a QR code on the table to order. The kitchen sees every order on a live board and prints kitchen tickets (KOTs). Staff take counter, phone and Zomato/Swiggy orders at a point of sale and collect payments. The owner gets sales reports and an Excel export, and manages the menu, tables, QR codes and staff.

It is a full-stack TypeScript app: React + Vite in the browser, Express + Prisma + PostgreSQL on the server. It is deployed on Vercel with Neon Postgres and Upstash Redis.

**Live demo: [restro-flow-two.vercel.app/demo](https://restro-flow-two.vercel.app/demo).** Choose a role. No sign-up is needed. The demo is a shared sample restaurant with a month of orders, it comes with a 3-minute "What to try" guide, and it resets every night.

> This repository is a portfolio copy of a private, deployed codebase, shared for review. Built by Harshit Chugh. All rights reserved (see [LICENSE](LICENSE)).

![Live demo page: choose a role and what to try](docs/screenshots/demo.jpg)

## Screenshots

| Owner dashboard | Sales & analytics |
| --- | --- |
| ![Owner dashboard](docs/screenshots/admin-overview.jpg) | ![Sales and analytics](docs/screenshots/admin-sales.jpg) |
| **Kitchen order board** | **Floor & tables** |
| ![Kitchen order board](docs/screenshots/staff-kitchen.jpg) | ![Floor and tables](docs/screenshots/staff-tables.jpg) |
| **Point of sale** | **Menu management** |
| ![Point of sale](docs/screenshots/staff-pos.jpg) | ![Menu management](docs/screenshots/admin-menu.jpg) |

<img src="docs/screenshots/guest-menu.jpg" alt="Guest QR menu on a phone" width="300">

## What it does

**Guests (no account)**
- Scan the table's QR code, browse the menu (veg / non-veg filters, search, add-ons) and place an order.
- Track the order live, with a daily token number. "My orders" keeps the history on that phone.
- Optional UPI payment link: per-app buttons and a saveable QR code. Staff confirm the money arrived.

**Kitchen**
- Live kitchen board, updated as orders change.
- Kitchen order tickets with daily numbers. A kitchen device can act as a print station: each ticket prints automatically, exactly once, with reprints marked DUPLICATE.
- An order bell for new orders.

**Waiters, cashiers, managers**
- One-tap status buttons: accept, start preparing, ready to serve, mark served, complete.
- Live floor plan: each table shows new, preparing, ready, served-and-unpaid, paid or empty.
- Point of sale for counter, phone, Zomato and Swiggy orders. Platform orders keep the platform's order number and can be marked prepaid.
- Record cash, UPI or card payments. Today's cash and online totals are shown on the dashboard.
- Managers can also add tables and print QR codes.

**Restaurant owner (admin)**
- Dashboard and sales reports: daily and weekly sales, busiest hours, best and worst sellers, sales by channel, and cash vs online money collected.
- **Export to Excel** builds a 9-sheet workbook in the browser.
- Menu management with categories, add-ons and per-branch availability.
- **Import from photo**: an AI vision model (Gemini or OpenAI) reads a photo of a printed menu into dishes. The admin reviews them before anything is saved.
- Tables and QR codes, staff accounts with roles and branches, and a log of who entered each Zomato/Swiggy order.
- QR orders can be accepted automatically or one by one by staff.

**RestroFlow owner (private page, not linked anywhere on the site)**
- Add a client restaurant and its owner. The owner gets a "Thank you for joining RestroFlow" email with a set-password link that works once and expires after 48 hours.
- Resend the welcome email, or pause or resume a client. While a client is paused, nobody from it can sign in and QR ordering is off. Nothing is deleted.
- Rebuild the live demo.

**Accounts**
- "Forgot password" sends a reset link that works once and expires after 30 minutes. Using it signs the account out everywhere.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    G[Guest QR menu]
    S[Staff portal]
    A[Admin portal]
    P[Owner page]
  end
  subgraph Vercel
    FE[React SPA<br/>static files]
    API[Express API<br/>serverless function]
    CRON[Nightly cron<br/>demo reset]
  end
  G & S & A & P --> FE
  FE -- /api, cookies --> API
  CRON --> API
  API --> PG[(Neon PostgreSQL<br/>Prisma)]
  API --> RD[(Upstash Redis<br/>rate limits)]
  API --> AI[Gemini / OpenAI<br/>menu photos]
  API --> SMTP[SMTP<br/>welcome & reset emails]
```

- **One repo, two apps.** `src/` is the React frontend. `backend/` is the API. `api/index.js` exposes the Express app to Vercel, so the frontend and API share one domain and session cookies stay first-party.
- **Live updates.** Staff screens subscribe to order changes from the server and refresh on their own.
- **Money** is stored as integer paise. Prices and totals are recomputed on the server, never trusted from the browser.

## Security

- Sessions use HTTP-only cookies: a short-lived access token plus a rotating refresh token, with replay detection. Passwords are hashed with Argon2id.
- **Scoped permissions.** Every request is checked against the user's roles in that restaurant and branch. A role held somewhere else never grants access. Admin and staff portals are separate.
- **Tenant isolation** is covered by its own test file: one restaurant can never read or change another's data.
- **Rate limits** are shared through Redis and fail closed in production. They cover login, refresh, forgot-password, demo sign-in, public menus, QR scans and menu-photo AI calls.
- **One-time links.** Only SHA-256 hashes of email links are stored. The token travels in the URL fragment, so it never reaches server logs, and "forgot password" never reveals whether an email exists.
- **Guest orders** use idempotency tokens, so a double tap can't create two orders. Order status changes use optimistic locking.
- **Demo locks.** In the demo, staff accounts, branches, restaurant details, the UPI ID and the paid AI import are locked. Demo accounts use `example.com` addresses and never receive email.

## Tech stack

| Area | Tools |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 6, React Router 6, Tailwind CSS 4, Recharts, Lucide icons, ExcelJS, qrcode |
| Backend | Node.js, Express 4, Prisma 6, PostgreSQL, Zod, Argon2, JSON Web Tokens, Nodemailer, ioredis + express-rate-limit |
| AI | Google Gemini (default) or OpenAI vision for menu photos |
| Hosting | Vercel (static site + serverless API + cron), Neon Postgres, Upstash Redis |
| Tests | Vitest + Supertest: 22 test files, 384 tests |

## Project layout

```
src/                     React app
  pages/                 admin, staff, kitchen, pos, customer, platform, password pages
  components/            shared UI (table board, KOT print station, payments...)
  context/               auth, restaurant, orders, menu, tables
  utils/api.ts           typed API client
backend/
  src/modules/           one folder per feature (orders, kots, menu, tables, qr, reports,
                         staff, platform, demo, menu-import, public-menu, ...)
  src/services/          auth, permissions, email, one-time password links
  prisma/                schema, migrations, RBAC seed, bootstrap scripts
  tests/                 API and database tests (local test database only)
api/index.js             Vercel entry for the Express app
vercel.json              build, rewrites and the nightly demo reset
```

## Running it locally

Requirements: Node.js 20.19+ or 22.12+, and a PostgreSQL database (local, Docker or a free Neon database).

```sh
npm run install:all                     # frontend + backend dependencies
cp backend/.env.example backend/.env    # then set DATABASE_URL, JWT_SECRET...
npm run db:migrate:deploy --prefix backend
npm run db:seed --prefix backend        # roles and permissions only
```

Start the API and the website in two terminals:

```sh
npm run dev --prefix backend            # API on http://localhost:5000
npm run dev                             # website on http://localhost:5173
```

To see data quickly, set `DEMO_ENABLED=true` in `backend/.env` and press **Try RestroFlow** on the home page. To create a real first restaurant administrator, use `npm run db:bootstrap-admin --prefix backend` (it runs as a dry run first). To create the RestroFlow owner account, use `npm run db:platform-admin --prefix backend`. That script emails the owner a set-password link.

### Settings (`backend/.env`)

| Name | Needed | What it is |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string (pooled on Neon) |
| `DIRECT_URL` | migrations on Neon | Direct (non-pooled) connection string |
| `JWT_SECRET` | yes in production | 32+ random characters |
| `FRONTEND_URL` | yes in production | Exact site address, e.g. `https://restroflow.example`. Used for CORS and email links |
| `REDIS_URL` | yes in production | `rediss://` URL for shared rate limits (Upstash) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | for emails | Welcome and reset emails (e.g. Gmail with an app password) |
| `GEMINI_API_KEY` or `OPENAI_API_KEY` | optional | Turns on "Import from photo" |
| `DEMO_ENABLED` | optional | `true` shows the **Try RestroFlow** button and the `/demo` page |
| `CRON_SECRET` | with the demo | 16+ random characters. Lets Vercel Cron rebuild the demo nightly |
| `PUBLIC_URL` | optional | Base address printed in QR codes (defaults to `FRONTEND_URL`) |

The website itself needs no settings when it is served from the same domain as the API. For a separate API host, set `VITE_API_BASE_URL`.

## Tests

```sh
cd backend
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/restroflow_test npx vitest run
```

The database tests refuse to run against anything except `localhost` or `127.0.0.1`, so a hosted database can't be wiped by accident. Emails are captured in memory during tests and never sent. Tests that don't need a database (rate-limit store, AI adapters, argument parsing) run without one.

## Deployment (Vercel)

1. Import the repository in Vercel. `vercel.json` already sets the build, the `/api` rewrite, the Singapore region and the nightly cron.
2. Add the settings above under **Settings → Environment Variables**.
3. Before deploying a change that adds a migration, apply it: `npx prisma migrate deploy` from `backend/`, with `DATABASE_URL` set to the direct Neon URL.
4. On the Hobby plan, Vercel runs the demo reset once a day, at some point in the scheduled hour (20:00 to 21:00 UTC, about 1:30 to 2:30 AM IST). The owner page also has a **Rebuild demo now** button.
