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

## the75 Desktop

`desktop/` is a Windows and macOS app (Tauri) with your decks ready to copy for MTGO, Arena and the rental services, and
a match and draft tracker for MTGO and MTG Arena that reads the logs the games write. It links to an account with a code
approved at `/desktop/link`; `/api/desktop/*` (`worker/desktop.js`) gives it a device token that can only read the
account's decks and sync tracked matches and drafts. Linked computers are listed in Settings. See `desktop/README.md`.

## Search engines and link previews

The app draws its pages in the browser, so on its own every URL would look the same to a crawler. The Worker fixes that for the pages people search for (`worker/seo.js`): the metagame (`/meta?format=`), archetypes, events and tournament lists get a real title, description, canonical link and breadcrumb JSON-LD, plus a plain HTML version of the page inside `#root` that React replaces as soon as it starts. The data comes from MetaScout's public tables, cached at the edge for 10 minutes; if MetaScout is down the normal app page is served. Missing archetypes, events and lists answer 404. Tool and list pages (`/decks`, `/cards`, `/events`, `/formats`, `/tools/*`) get a fixed title and description, and public decks get theirs from D1.

Card pages (`/cards/<oracle id>`) are pre-rendered from small per-card files the build writes (`scripts/seo-cards.mjs`, into `dist/data/seo/`): name, cost, type, rules text, legality, cheapest price and the tournament archetypes that play the card, read from MetaScout once per build (the build still succeeds without it). The cards tournament decks play go in a fourth sitemap, `/sitemap-cards.xml`, a static file from the same step.

Three sitemaps, all listed in `robots.txt`: `/sitemap.xml` (site pages and public decks), `/sitemap-meta.xml` (format meta pages and every archetype with 2+ results in 60 days) and `/sitemap-events.xml` (events from the last 120 days and Top 8 lists from the last 60). Each is cached at the edge for an hour.

## Embeds

Public decks and the metagame can be shown on other sites: `/embed/decks/<id>` and `/embed/meta/<format>` (`worker/embed.js`) are small standalone pages with no scripts, framable by any site (`frame-ancestors *`), with every link opening the75 in a new tab tagged `utm_source=embed`. `?theme=light` suits light pages. A private or deleted deck shows a short "private" note. The deck page's Export window gives public decks a copy-paste snippet: the iframe plus a plain link under it. `/embed/` is kept out of search results (`robots.txt`).

## Weekly meta reports

Every Monday at 06:00 UTC (the cron in `wrangler.jsonc`) the Worker writes one report per format from MetaScout's snapshots into D1 (`meta_reports`, `worker/reports.js`): the last seven days' top decks, risers and fallers, new archetypes, new cards, spicy tech, the biggest events and their winners, and a short plain-English summary. If the cron hasn't run, the first visit to `/reports` that week writes any missing ones. Each report has a permanent page at `/reports/<format>/<Monday's date>` (`/reports/<format>/latest` is the newest), pre-rendered for search engines and drawn by the app (`src/pages/Reports.tsx`). RSS: `/reports/feed.xml` for all formats and `/reports/<format>/feed.xml` for one, for feed readers, Discord webhooks and social scheduling tools. Dated reports are in `/sitemap.xml`.

## Competitive calendar

`/calendar` (`src/pages/Calendar.tsx`) is the big-event schedule, paper and online: Pro Tours, Worlds, the Limited Championship, Regional Championships, Magic Spotlights, MTGO Showcase Qualifiers/Opens/Champions Showcases (and Super Qualifiers once announced), Arena Qualifier Weekends and Championships, RCQ season windows, set releases, Standard rotation and B&R dates. Filters for type, platform and format, a list or month view, countdowns, `.ics` downloads per event or for the whole filtered list, and Results / Live standings links once an event shows up in MetaScout. It's separate from the Event locator (`/tools/events`, local RCQs and Store Championships); RCQ seasons link there.

The schedule is hand-curated in `src/lib/calendar-data.js` from Wizards' announcements, one entry per event with its source link. Plain JS so the Worker pre-renders the same list (and schema.org Events) for search engines. To update, edit that file; `tests/unit.mjs` checks the entries and that `ROTATION_DATE` matches `NEXT_ROTATION` in `src/lib/rotation.ts`.

## Importing decks from other sites

`/import` moves a player's decks in from other deck builders, three ways, and shows every deck for review before saving (Commander decks are skipped, formats are taken from the other site or guessed from card legality, and decks already imported from the same place are flagged):

- **A profile:** every public deck on an Archidekt (or Moxfield, see below) account.
- **Deck links:** Archidekt, MTGGoldfish, TappedOut, Scryfall and TCGplayer deck links, read by the Worker (`worker/importers.js`) from fixed API hosts only.
- **Files:** exported text lists, MTGO `.dek` files and deck CSVs, read in the browser (`src/lib/importers.ts`). This is the route for any site that blocks the Worker.

Moxfield's terms don't allow reading decks without permission, so Moxfield links and profiles stay off until you have an approved user agent from support@moxfield.com. Add it as a Worker secret named `MOXFIELD_USER_AGENT` and they turn on; until then the page walks people through exporting files from Moxfield.

## Deck images

Every deck page has an **Image** button that draws a shareable PNG of the deck in the browser (`src/lib/deckimage.ts`, no libraries), with every card in its chosen printing: stacked columns or a grid, grouped by type, color or mana value, duplicates shown once with a count, foils with a sheen, sideboard, mana curve, colors, optional price and a headline (e.g. "1st · Pioneer Challenge"). Sizes: Wide (fits the deck), Instagram 4:5 (2160 × 2700) and Story 9:16 (1440 × 2560). Download, copy or share it from the phone's share sheet. Public decks show their link in the footer; private decks show only the75.gg.

Card images load straight from Scryfall. If a browser won't let a canvas read them back, the image is redrawn from `/api/img/<size>/<printing id>`, a same-origin copy the Worker fetches from cards.scryfall.io only and caches at the edge.

## Mana base optimizer

Every deck page has a **Mana** button (anyone viewing the deck can open it; it only recommends, nothing in the deck changes). It answers how many lands to play, how many sources of each color, and which lands.

- **Color targets** (`src/lib/mana.ts`): an exact computation of Frank Karsten's 2022 model (*How Many Sources Do You Need to Consistently Cast Your Spells? A 2022 Update*, and his `HowManySources2022Update.py`): London mulligan with his keep rules, on the play, conditional on hitting land drops, (89 + mana value)% to cast on curve. It reproduces his published 40/60/80/99-card and 20/25/30-land tables (112 of 114 cells exactly, the other two off by one where his simulation has noise), and is computed for the deck's own land count. His adjustments are applied: gold cards +1 per color plus a combined target, hybrid uses either color when the lands make both, alternative costs at the printed cost, only untapped lands count for one-drop permanents on turn one, fetches count for each color they can find (capped at 2× the fetchable lands, and only untapped targets for turn one), Pathways and basic-only fetches count 2/3 when three-plus colors have heavy targets, spell/land MDFCs count 0.4 land / 0.8 source (mythic 0.75 / 1), mana creatures half a source for 2+ mana spells if castable on turn one. Beyond the article: a Verge's second color counts by the exact chance of holding a matching typed land; lands whose colored mana costs something or is conditional count 0.25–0.5; one-ofs get a soft target (60%) so splash colors keep sources. Not modeled: mana rocks, ramp spells, Treasures and cantrips as partial sources, snow mana, {2/W} pips. Mana values above 7 are capped at 7, as in his tables.
- **Land count**: when the deck matches an archetype in MetaScout's data (≥ 50% weighted card overlap), it starts from that archetype's average and moves by Karsten's slopes (1.90 per point of average mana value, −0.28 per cheap card draw/ramp spell, MDFC credit). Otherwise Karsten's formula: 19.59 + 1.90 × average mana value − 0.28 × cheap draw/ramp.
- **Lands** (`src/lib/lands.ts` reads each land's rules text: enters tapped/untapped and when, fetch targets, life cost, utility): chosen to meet every target, then keep tapped lands under Karsten's guidance (≈3 for aggro with one-drops, ≈9 for slower decks), preferring what winning lists of the matched archetype play, then lower life cost. Mechanics shift the choice: landfall/delirium favors fetches, domain favors typed lands, Blood Moon favors basics, artifact synergies favor artifact lands. Costs that are never paid (a color with no sources in the deck or its archetype) are ignored, as Karsten advises.
- **Validation**: `.github/workflows/mana-validate.yml` (manual; push to the `mana-probe` branch) runs the optimizer on recent top-8 lists from every MetaScout format and writes a comparison to the `mana-data` branch: land count vs. the pro list, land overlap vs. the archetype's own consensus, and how often each meets the color targets.

## Standard rotation preview

Standard deck pages and tournament lists (Challenges, events, an archetype's featured list) have a **Show cards rotating out** checkbox (off by default, one setting remembered in the browser for all of them; `src/components/deck/Rotation.tsx`) that marks every card leaving Standard at the next rotation with a small ↻ Rotating tag, plus a count of how many of the 75 go. A card rotates when none of its printings is in a premier or core set released since the cutoff, or in a set kept on purpose (Foundations), so reprints are handled. The rotation date, the new set and the cutoff live in `src/lib/rotation.ts` (`NEXT_ROTATION`): update it once a year when Wizards announces the next rotation. After the date the checkbox hides itself. With it on, a card's window on the deck page also says when it rotates. Spicy picks (cards few recent lists of the deck's matched archetype play) work the same way: a **Show spicy picks** checkbox above the list, off by default, shown only when the deck closely matches an archetype.

## Deck registration sheets

Every deck page has a **Registration sheet** button that fills in the DCI deck registration sheet (same layout, US Letter): name and Wizards Account from Settings (private, only returned to the account owner), deck name, designer, every card and both totals. Event, location and card order are remembered in the browser. It builds a real one-page PDF (`src/lib/dcipdf.ts`, no libraries) so it prints at true size with no browser margins. The on-screen preview is `src/components/deck/RegSheet.tsx` and `src/styles/regsheet.css`.

## Toolbox

The toolbox menu (top bar) holds small player tools, each a page under `/tools/` with its math in a pure, unit-tested file in `src/lib/`:

- **Top 8 draw calculator** (`/tools/top8`, `top8.ts`) and **Event locator** (`/tools/events`).
- **Rounds and cut table** (`/tools/rounds`, `swisscut.ts`): recommended Swiss rounds (MTR Appendix E) and which records make the cut, optionally with safe last-round draws.
- **Guess the deck** (`/tools/guess`, `guessdeck.ts`): cards seen → likely archetypes, ranked by meta share times how often each archetype's recent lists play those cards (MetaScout data), with the cards to expect next.
- **Life counter** (`/tools/life`): life, poison and energy for two players, a storm count, history and undo, kept in the browser.
- **Ocelot Pride calculator** (`/tools/ocelot`, `ocelot.ts`): end-step tokens trigger by trigger, with ascend, the city's blessing and token doublers.

## Set previews

`/previews` lists the sets in preview season, and `/previews/<set>` shows each one's officially previewed cards, newest first. Each card shows who previewed it and when, with filters by color, type and rarity. Variant printings are tucked under their card. Every hour (cron `17 * * * *`), `worker/previews.js` reads Scryfall's sets that release within 150 days or released in the last 30, plus the cards in them. Once a set is more than 30 days past release, its cards and images are deleted. It copies the cards and their images into a separate D1 database (binding `PREVIEWS`), so the gallery doesn't depend on Scryfall at page load. Until a card's image has been copied, its image link redirects to Scryfall. Only official previews are included: no leaks and no uploads.

## Rulings and price history

- **Rulings**: `scripts/cards.mjs` also downloads Scryfall's rulings file and writes `r/<xx>.json` next to the printings. Card pages and card popups show them in a collapsed section that loads on first open.
- **Price history**: a cron trigger (`wrangler.jsonc`, every 2 minutes) runs `worker/prices.js`, which copies the day's shipped prices (`p/<xx>.json`) into a separate D1 database, `the75-prices` (binding `PRICES`), four files per run until all 256 are done. Daily rows are kept for 90 days, then one per week. `GET /api/prices/<oracle id>/<printing id>` serves a printing's history to the chart on the card page. History starts the day this is deployed.

## Comprehensive Rules

`scripts/rules.mjs` runs in the build. It finds the current plain-text Comprehensive Rules on magic.wizards.com/en/rules and downloads it (`--file cr.txt` or `CR_URL=…` use another copy). A copy is also stored in the repository at `data-src/comprehensive-rules.txt`. The build uses whichever version is newer, so a failed download still ships the rules. The daily workflow (`.github/workflows/daily-cards.yml`) runs `node scripts/rules.mjs --refresh`, which replaces the stored copy only when Wizards publishes a newer version that parses cleanly. The build writes `rules.json` (contents, rules with their examples, glossary) and `rules-kw.json` (keyword and keyword-action names to rule numbers). `/rules?doc=cr` shows the contents, `/rules/<number>` shows that rule's chapter with every rule reference linked, and `/rules/glossary` shows the glossary. Every page names the effective date and links the official text. Card pages link their keywords to the rules. If no copy can be read, the build still passes and `/rules` links to Wizards instead.

## Tournament policy

`scripts/policy.mjs` runs in the build and turns the stored copies of Judging at Regular REL (JAR), the Magic Tournament Rules (MTR) and the Infraction Procedure Guide (IPG) into `policy.json`. The copies are in `data-src/policy/`: each original PDF, its text from `pdftotext -layout`, and `sources.json` with the URL each came from. The build never downloads anything, so it doesn't need poppler. The daily workflow runs `node scripts/policy.mjs --refresh`, which finds each PDF on wpn.wizards.com (the JAR through the judge program's page), converts it, and replaces a stored copy only when the download is a newer version that parses cleanly. The parser follows each document's contents list to find its sections; the JAR, which has no numbering, is split at its headings. `/policy/<doc>` shows a whole document and `/policy/<doc>/<section>` scrolls to a section. Section references, IPG infraction names and Comprehensive Rules numbers in the text are links.

`/rules` (Rules documents, in the toolbox) is one page for all four documents: a picker chooses the Comprehensive Rules, the JAR, the MTR, the IPG or all of them, and the search covers whichever is picked, grouped by document (`702.19`, `MTR 4.2` or `ipg 2.1` jump to a rule or section). `/policy` opens the same page.

**Judge review of the rules assistant's test sets.** `worker/judgeset.js` holds the test questions with proposed answers and their rule citations; set 2, in `worker/judgeset-policy.js`, covers tournament policy at Competitive REL only (no Regular or Professional REL) and cites `/policy` sections. An admin picks a set and makes a private review link on the Admin page. A judge opens `/judge/<link>` without an account, gives each answer a verdict (correct, needs a fix, wrong or not sure) with a corrected answer and notes, and every answer saves as they go. The Admin page shows progress and downloads the answers as CSV. Answers are stored in the `judge_reviews` and `judge_answers` tables, and `/judge/` isn't indexed.

**Rules assistant core and scoring.** `worker/rulesai.js` answers a rules question from the stored documents: it finds the rules the question needs (named rules, glossary terms and keyword matches), lets the model look up or search for more, and checks every quote the answer makes word for word against the stored text. Gameplay questions use the Comprehensive Rules; policy questions are Competitive REL only and carry the whole IPG (cached between questions) plus the Tournament Rules. Two setups are defined: `expensive` (Opus 5.5 answers everything) and `hybrid` (Sonnet 5.5 answers, and Opus 5.5 rechecks only when a quote fails or confidence is low). Verified answers are cached in `rules_answers` by question and document versions, so a rules update makes older answers stale. Nothing calls it from the site yet. `node scripts/rules-eval.mjs --reviews a.csv,b.csv` scores the setups against the judges' answers (the review downloads from Admin): it prints a cost estimate and sends nothing without `--yes`; `--dry` runs the whole harness against a fake model for free. Results go to `rules-eval/scorecard.md` and `results.json`. The judges' reviews it scores against are kept in `data-src/judge-reviews/` (Mitchell's set 1 counts every question as correct, as havok confirmed). The Rules assistant scorecard workflow runs it on GitHub with an `ANTHROPIC_API_KEY` repository secret, when started by hand or by a push to the `rules-eval-run` branch, and commits the scorecard back to that branch.

## Google sign-in (optional)

Email and password sign-in works out of the box. To add "Continue with Google", create an OAuth client (Web application) in Google Cloud with the redirect URI `https://<your domain>/api/auth/google/callback`, then add two Worker secrets in Cloudflare (Workers → the75 → Settings → Variables and Secrets): `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

## Email (optional)

Password reset ("Forgot password?") and email confirmation send mail from `noreply@the75.gg` through [Resend](https://resend.com) (`worker/mail.js`, no libraries). Add two Worker secrets in Cloudflare (Workers → the75 → Settings → Variables and Secrets):

- `RESEND_API_KEY`: a Resend API key with sending access to the75.gg (the domain must be verified in Resend)
- `MAIL_FROM`: `noreply@the75.gg`

Google Workspace SMTP also works instead of Resend: set `SMTP_USER` (the sending Workspace user) and `SMTP_PASS` (its app password) rather than `RESEND_API_KEY`, with `MAIL_FROM` as a "Send mail as" alias of that user.

Daily budgets fit Resend's free plan (100 a day): 60 for reset links and "password changed" notices, 30 for sign-up confirmations.

Until `MAIL_FROM` and a sender are set, the email features stay hidden and nothing is sent. Links in emails always point at https://the75.gg. Reset links last an hour and confirmation links a day; both are single use and stored only as SHA-256 hashes. A reset signs the account out everywhere, removes its passkeys and confirms its email. "Forgot password" answers the same whether or not an account exists, and is limited per address (3 an hour, 5 a day). Daily sending budgets are kept apart so sign-up spam can't starve password resets: 300 reset emails and 150 confirmation emails a day site-wide, and 20 sign-up confirmations a day per network. Past a budget, mail is skipped (and logged) while the request still succeeds; an older link is only replaced once a newer one has actually been sent.

## Passkeys

Signed-in players can add passkeys in Settings (up to 10) and then use **Sign in with a passkey** on the sign-in page, or pick one from the username field's autofill. Passkeys are discoverable, so no username is needed. Nothing to set up: the Worker uses the host it's served from as the relying party, so a passkey made on the75.gg only works there (and one made on a preview or `localhost` only works there).

WebAuthn is done without libraries: `worker/webauthn.js` decodes CBOR, reads authenticator data and checks ES256/RS256 signatures with `crypto.subtle`; `src/lib/webauthn.ts` converts options and results for the browser. Attestation is `none` (any authenticator is accepted, only its public key is kept). Adding a passkey (or a first password) needs a sign-in from the last 15 minutes, so a stolen session cookie can't plant one. Challenges are single use and expire after 5 minutes. Sign-in challenges aren't stored: their ids are HMAC-signed with the optional `WEBAUTHN_SECRET` Worker secret, or else with a key the Worker generates once and keeps in the `settings` table. Sign-in is rate limited per IP (per /64 for IPv6), a sign counter that goes backwards is refused, and an account can't remove its last passkey unless it also has a password or Google. Linking Google to an account whose email was never verified drops its passkeys along with its password and sessions.

## Admin

Make an account an admin with this D1 query: `UPDATE users SET is_admin = 1 WHERE username = '<name>'`. Admins see reports from the footer form at `/admin` and can feature decks.

## Local development

```
node scripts/cards.mjs --file tests/fixtures/bulk-sample.json   # small sample card data
node build.mjs
node --experimental-sqlite tests/serve.mjs                       # http://localhost:8787
node tests/unit.mjs && node --experimental-sqlite tests/api.test.mjs && node --experimental-sqlite tests/import.test.mjs
node tests/smoke.mjs                                             # browser test against the preview
```

Card data and images © Wizards of the Coast, provided by Scryfall. the75 is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy.
