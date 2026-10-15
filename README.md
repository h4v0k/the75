# the75: Magic: The Gathering deck builder

Build, price and share 60-card Magic decks with sideboards (Standard, Pioneer, Modern, Legacy, Vintage, Pauper, Premodern). Pick the exact printing of every card with its own art, check legality, see MTGO and paper tournament results, and buy the exact printings on TCGplayer.

Live at the Worker named `the75` on Cloudflare, deployed from this repo on every push to `main`.

## How it fits together

| Part | Where |
|---|---|
| Site (React, built with esbuild) | `src/`, built by `build.mjs` into `dist/` |
| Card database (every printing, legality, prices) | `scripts/cards.mjs` downloads Scryfall's daily bulk file during each build and writes trimmed JSON into `dist/data/v/<version>/` |
| Accounts, decks, comments, reports | `worker/index.js` on Cloudflare D1 (database `the75`). Tables are created automatically from `worker/schema.js` |
| Tournament results | Read straight from MetaScout's public data (`src/lib/metascout.ts`) |
| Daily refresh | `.github/workflows/daily-cards.yml` pushes a date stamp each morning so Cloudflare rebuilds with fresh prices |

## Google sign-in (optional)

Email and password sign-in works out of the box. To add "Continue with Google", create an OAuth client (Web application) in Google Cloud with the redirect URI `https://<your domain>/api/auth/google/callback`, then add two Worker secrets in Cloudflare (Workers → the75 → Settings → Variables and Secrets): `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

## Admin

Make an account an admin with this D1 query: `UPDATE users SET is_admin = 1 WHERE username = '<name>'`. Admins see reports from the footer form at `/admin` and can feature decks.

## Local development

```
node scripts/cards.mjs --file tests/fixtures/bulk-sample.json   # small sample card data
node build.mjs
node --experimental-sqlite tests/serve.mjs                       # http://localhost:8787
node tests/unit.mjs && node --experimental-sqlite tests/api.test.mjs
node tests/smoke.mjs                                             # browser test against the preview
```

Card data and images © Wizards of the Coast, provided by Scryfall. the75 is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy.
