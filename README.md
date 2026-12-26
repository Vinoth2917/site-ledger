# Site Ledger — Site Accounts Register

A single-page web app for a civil engineer to track money and materials across
every client's project — Labour, Material, Supplier and Client accounts, all
linked together, with real Google login and live cloud sync.

No install, no build step, no server to maintain. One HTML file, hosted for
free on GitHub Pages, backed by a free Firebase project for login + storage.

---

## What it does

- **Daily Entry** — one page, five sections (Client, Labour, Material, Supplier,
  Engineer). Pick a client at the top and everything else you fill in that
  same save automatically links to that client's project — no repeated
  selection needed.
- **Every section keeps its own ledger** — Labour (Mason, Centring, Concrete…),
  Material (Cement, Steel, Sand…), Supplier (named suppliers), Client (each
  client gets two accounts — see naming note below), and Engineer (the
  engineer's own running total of everything paid out, plus personal expenses).
- **Automatic linking** — any Labour/Material/Supplier entry automatically
  mirrors into the Engineer account (since that money came out of the
  engineer's own pocket), and optionally into a client's project cost, and
  (for Material) optionally into a specific supplier's ledger.
- **Client account naming** — for a client named "Sampath":
  - **"Sampath"** = Engineer Selavu (project cost — what the engineer spent
    on that client's project, mostly filled in automatically via linking)
  - **"Sampath 2"** = Client Selavu (direct payments to/from the client)
- **Charts on every page** — Credit vs Debit donut chart, plus a "where the
  money went" category-breakdown chart on Engineer and client-project pages.
- **Date filter everywhere** — defaults to today's entries; switch to any
  other date, or "All dates" to see the full chronological history.
- **Print & PDF** — every page has a Print button that produces a clean,
  letterheaded statement (business name/contact you set once in Profile).
- **Excel (.xlsx) export + PDF** — full workbook export (one sheet per account) and printable PDF reports at any time.
- **Real login, real cloud sync** — sign in with Google, data lives in
  Firestore under your account, syncs across any device, works offline and
  catches up when back online.

## Setup (one-time, ~20 minutes)

This app needs two free accounts to run with real login:

1. **Firebase** (Google's backend) — for login and the database.
2. **GitHub Pages** — to host the file, since Google Sign-In requires a real
   web address (it won't work on a file you just double-click).

Full step-by-step instructions, including the exact security rules to paste
in, are in **`Firebase_Setup_Guide.txt`** in this repo. Follow it once; after
that, using the app is just opening the link and signing in.

## Database storage and migration

New ledgers use a scalable Firestore layout: `siteLedgerV2/{uid}` stores small ledger metadata and profile fields, with accounts in `accounts/{accountId}` and individual transactions in `transactions/{transactionId}`. The original `siteLedgers/{uid}` document is retained as a recovery copy after migration.

Existing users see a **Back up & migrate database** action. The app downloads a JSON backup, copies records in bounded batches, reads the new collections back, compares the normalized data, and only then marks V2 as active. If a migration is interrupted, the old ledger remains untouched and the copy can be resumed. Publish the updated rules from `firestore.rules` before deploying this app version or running a migration.

The client currently loads the full transaction collection for summaries and cross-ledger calculations. Per-transaction documents remove the single-document size ceiling, but very large histories will still need query pagination or precomputed summaries to reduce reads and browser memory.

## Files in this project

| File | Purpose |
|---|---|
| `index.html` | The application — this is the file hosted by GitHub Pages |
| `firestore.rules` | Owner-only rules for both the legacy and expanded Firestore paths |
| `Firebase_Setup_Guide.txt` | Firebase setup, rules and migration instructions |
| `PROJECT_NOTES.md` | Technical write-up of the data model and application behavior |
| `tests/ledger.test.cjs` | Financial and migration regression tests |
| `.github/workflows/qa.yml` | Automated regression checks |
| `README.md` | This file |

## Hosting deployment

The repository also includes a GitHub Pages deployment workflow. After the approved changes are merged to `main`, a push to `main` publishes only `index.html` to GitHub Pages. It does not deploy this QA branch. Before the first deployment, an administrator must open **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.

Expected site address for this repository: `https://siteledgersupport16-prog.github.io/site-ledger/`. This URL is not active until Pages is enabled and a successful deployment completes. Add `siteledgersupport16-prog.github.io` to Firebase Authentication's authorized domains before Google Sign-In is tested on the hosted site.

## Making changes later

The whole app is one HTML file — open it in any text editor. If you (or an
AI assistant) need to understand how it's built before changing anything,
read **`PROJECT_NOTES.md`** first — it explains the data model, the linking
logic, and a few non-obvious design decisions that aren't visible just from
reading the code.

After any edit, remember: your Firebase config (the six values near the top
of the script) needs to already be in the file before you upload it — a
fresh copy of the file won't have it.


## Quality checks

The repository includes a dependency-free Node.js regression suite for financial
arithmetic, date balances, linked-entry integrity, backup identifier validation,
concurrent merge behavior, V2 document round-trips, linked-group batch planning,
and large-history serialization.

Run the full suite locally with Java JDK 25+ and Node.js 22+:

```sh
npm install
npm test
```

The suite runs the Node regression tests plus Firestore owner-isolation tests
against the local Firebase Emulator Suite. It never connects to the production
Firebase project. GitHub Actions runs the ledger, Firestore Emulator, and browser smoke suites
on pushes to `main` and `qa/**`, and pull requests targeting `main`. The Pages
workflow deploys only after a push to `main`.
