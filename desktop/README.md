# the75 Desktop

A desktop app (Windows and macOS) for the75: your decks with one-click copies for MTGO, MTG Arena and the MTGO rental
services, plus a match and draft tracker that reads the logs MTGO and MTG Arena write on your computer.

- **Decks**: every deck in your the75 account; copy it for ManaTraders, Cardhoarder, GoatBots, MTGO or Arena. Editing
  opens the75's deck builder in the browser.
- **MTGO matches**: results, play/draw, mulligans, turns, how each game ended, the cards each player showed, your
  opponent's archetype (from MetaScout's tournament data), and a turn-by-turn replay with key moments you can mark.
  With MTGO's `mtgo.log`, also the event, format, your registered list and what you sideboarded each game.
- **Drafts**: MTG Arena (bot and player drafts) and MTGO; every pack and pick, your pool, and your record in the event.
- **Overlay**: an always-on-top window during MTGO games: the turn, the cards your opponent has shown, and the cards of
  your list you haven't shown yet.
- **Stats**: win rates by deck, opponent, play/draw, mulligans and game 1 vs games 2–3, by day, and a sideboard guide
  from your own games.
- **Backup**: linked to a the75 account (a device code you approve on the75.gg), tracked matches and drafts sync to it,
  and finished matches assigned to one of your decks appear in that deck's match log on the site.

It only reads files. It never reads the games' memory, changes them, or talks to their servers.

## What it reads

| Client | Files | Where |
|---|---|---|
| MTGO | `Match_GameLog_<match>.dat` (one per match) and `mtgo.log` | Game logs: `%LOCALAPPDATA%\Apps\2.0\Data\…\Data\AppFiles\…`; `mtgo.log`: the program folder, `%LOCALAPPDATA%\Apps\2.0\<x>\<y>\mtgo..tion_…\Logs\mtgo.log`. Same layout in CrossOver bottles on a Mac |
| MTG Arena | `Player.log` and `Player-prev.log` (needs **Options → Account → Detailed Logs**) | `%USERPROFILE%\AppData\LocalLow\Wizards Of The Coast\MTGA` / `~/Library/Logs/Wizards Of The Coast/MTGA` |

The formats are documented at the top of each reader in `core/`: `mtgo-gamelog.ts` (the binary game logs),
`mtgo-log.ts` (`mtgo.log`), `arena-log.ts` (`Player.log`).

## How it's put together

| Part | Where |
|---|---|
| Log readers, stats, archetype naming, overlay (plain TypeScript, tested in Node) | `core/`, `tests/core.test.ts` |
| The UI (React), its local database (IndexedDB) and the file watcher | `ui/`, built by `build-ui.mjs` into `dist/` |
| Card data, decklist export, MetaScout | the site's own `src/lib/` (card data loads from the75.gg) |
| The shell: window, read-only file access, clipboard, links | `src-tauri/` (Tauri 2). File access is limited to the clients' folders in `capabilities/default.json` |
| Linking and sync on the server | `worker/desktop.js` (`/api/desktop/*`), the approval page `src/pages/Desktop.tsx` |

## Building

Installers are hosted in the75's private R2 bucket (`the75-downloads`) and served at
`the75.gg/desktop/download/windows` (and `/windows/msi`, `/mac`); the download buttons on the75.gg/desktop appear
once one is uploaded.

- **Windows:** Actions → Desktop → Run workflow (branch of your choice). It builds the installer and publishes it.
  Needs the repo secret `CLOUDFLARE_API_TOKEN` (Account → Workers R2 Storage → Edit).
- **Mac:** on a Mac, `rustup target add aarch64-apple-darwin x86_64-apple-darwin` once, then `npm run build -- --target universal-apple-darwin` in `desktop/` (one app for Apple Silicon and Intel), then
  `npx wrangler login` once and `node scripts/publish.mjs mac "src-tauri/target/universal-apple-darwin/release/bundle/dmg/<file>.dmg"`.

Locally (needs Rust and [Tauri's prerequisites](https://tauri.app/start/prerequisites/)):

```sh
npm install            # in the repo root (the UI uses the site's code)
cd desktop && npm install
npm test               # log readers
npm run dev            # the app, rebuilding on change
npm run build          # installers in src-tauri/target/release/bundle
```

The installers aren't code-signed yet: Windows shows a SmartScreen warning (More info → Run anyway), and macOS needs a
right-click → Open the first time. Signing needs an Apple Developer ID and a Windows code-signing certificate.

The download buttons on the75.gg/desktop appear once the Worker variables `DESKTOP_WINDOWS_URL` and `DESKTOP_MAC_URL`
(and optionally `DESKTOP_VERSION`) point at public installer files.
