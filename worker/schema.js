import { DESKTOP_MIGRATION } from './desktop.js';

// Database migrations, applied in order the first time a request reaches a Worker that hasn't run them yet.
// Never edit one that has shipped; add a new entry instead.
export const MIGRATIONS = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     email TEXT UNIQUE COLLATE NOCASE,
     email_verified INTEGER NOT NULL DEFAULT 0,
     username TEXT UNIQUE COLLATE NOCASE,
     pw_hash TEXT,
     google_sub TEXT UNIQUE,
     is_admin INTEGER NOT NULL DEFAULT 0,
     bio TEXT NOT NULL DEFAULT '',
     avatar TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
   );
   CREATE TABLE sessions (
     id TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
     expires_at TEXT NOT NULL
   );
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE decks (
     id TEXT PRIMARY KEY,
     owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     format TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     primer TEXT NOT NULL DEFAULT '',
     is_public INTEGER NOT NULL DEFAULT 1,
     cards TEXT NOT NULL DEFAULT '[]',
     names TEXT NOT NULL DEFAULT '',
     cover TEXT NOT NULL DEFAULT '',
     colors TEXT NOT NULL DEFAULT '',
     price REAL NOT NULL DEFAULT 0,
     card_count INTEGER NOT NULL DEFAULT 0,
     side_count INTEGER NOT NULL DEFAULT 0,
     like_count INTEGER NOT NULL DEFAULT 0,
     view_count INTEGER NOT NULL DEFAULT 0,
     comment_count INTEGER NOT NULL DEFAULT 0,
     featured INTEGER NOT NULL DEFAULT 0,
     archetype TEXT NOT NULL DEFAULT '',
     source TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
     updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
   );
   CREATE INDEX decks_owner ON decks(owner, updated_at DESC);
   CREATE INDEX decks_public ON decks(is_public, updated_at DESC);
   CREATE INDEX decks_public_fmt ON decks(is_public, format, updated_at DESC);
   CREATE TABLE likes (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
     PRIMARY KEY (user_id, deck_id)
   );
   CREATE TABLE comments (
     id TEXT PRIMARY KEY,
     deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     body TEXT NOT NULL,
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
   );
   CREATE INDEX comments_deck ON comments(deck_id, created_at);
   CREATE TABLE reports (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     message TEXT NOT NULL,
     email TEXT NOT NULL DEFAULT '',
     page TEXT NOT NULL DEFAULT '',
     agent TEXT NOT NULL DEFAULT '',
     user_id TEXT,
     status TEXT NOT NULL DEFAULT 'new',
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
   );
   CREATE TABLE hits (
     key TEXT NOT NULL,
     at INTEGER NOT NULL
   );
   CREATE INDEX hits_key ON hits(key, at);`,
  // Lets the cleanup of old rate-limit rows use an index instead of scanning.
  `CREATE INDEX IF NOT EXISTS hits_at ON hits(at)`,
  // Private details printed on deck registration sheets. Only ever returned to the account owner.
  `ALTER TABLE users ADD COLUMN reg_first TEXT NOT NULL DEFAULT '';
   ALTER TABLE users ADD COLUMN reg_last TEXT NOT NULL DEFAULT '';
   ALTER TABLE users ADD COLUMN reg_wizards TEXT NOT NULL DEFAULT ''`,
  // Passkeys. webauthn_id is the random user handle authenticators keep (never the real user id, which is public).
  `ALTER TABLE users ADD COLUMN webauthn_id TEXT;
   CREATE UNIQUE INDEX users_webauthn ON users(webauthn_id);
   CREATE TABLE passkeys (
     id TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     public_key_jwk TEXT NOT NULL,
     alg INTEGER NOT NULL,
     sign_count INTEGER NOT NULL DEFAULT 0,
     transports TEXT NOT NULL DEFAULT '',
     name TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
     last_used_at TEXT
   );
   CREATE INDEX passkeys_user ON passkeys(user_id);
   CREATE TABLE webauthn_challenges (
     id TEXT PRIMARY KEY,
     user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
     challenge TEXT NOT NULL,
     kind TEXT NOT NULL,
     expires_at TEXT NOT NULL
   );
   CREATE INDEX webauthn_challenges_exp ON webauthn_challenges(expires_at)`,
  // Sign-in challenges are signed, not stored (see challengeKey in index.js): settings holds the signing key when
  // WEBAUTHN_SECRET isn't set, and webauthn_used remembers challenges already used until they expire.
  `CREATE TABLE settings (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     webauthn_key TEXT NOT NULL
   );
   CREATE TABLE webauthn_used (
     challenge TEXT PRIMARY KEY,
     expires_at INTEGER NOT NULL
   );
   CREATE INDEX webauthn_used_exp ON webauthn_used(expires_at)`,
  // Emailed links. Only a SHA-256 of each token is stored, so a database leak can't be turned into working links.
  `CREATE TABLE password_resets (
     token_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at TEXT NOT NULL,
     used_at TEXT
   );
   CREATE INDEX password_resets_user ON password_resets(user_id);
   CREATE TABLE email_tokens (
     token_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     email TEXT NOT NULL,
     expires_at TEXT NOT NULL,
     used_at TEXT
   );
   CREATE INDEX email_tokens_user ON email_tokens(user_id)`,
  // Sideboard guide (JSON, public with the deck), the owner's match log, and follows.
  `ALTER TABLE decks ADD COLUMN sbguide TEXT NOT NULL DEFAULT '';
   CREATE TABLE matches (
     id TEXT PRIMARY KEY,
     deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     played_on TEXT NOT NULL DEFAULT '',
     event TEXT NOT NULL DEFAULT '',
     opponent TEXT NOT NULL DEFAULT '',
     start TEXT NOT NULL DEFAULT '',
     gw INTEGER NOT NULL DEFAULT 0,
     gl INTEGER NOT NULL DEFAULT 0,
     gd INTEGER NOT NULL DEFAULT 0,
     result TEXT NOT NULL DEFAULT 'W',
     notes TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
   );
   CREATE INDEX matches_deck ON matches(deck_id, created_at);
   CREATE TABLE follows (
     follower TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     followee TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
     PRIMARY KEY (follower, followee)
   );
   CREATE INDEX follows_followee ON follows(followee);
   ALTER TABLE users ADD COLUMN hide_spicy INTEGER NOT NULL DEFAULT 0`,
  // Admins can choose to see everyone's private decks (Settings → Admin).
  `ALTER TABLE users ADD COLUMN admin_private INTEGER NOT NULL DEFAULT 0`,
  // Weekly meta reports (worker/reports.js): one per format per week, the report itself as JSON.
  `CREATE TABLE meta_reports (
     format TEXT NOT NULL,
     week TEXT NOT NULL,
     data TEXT NOT NULL,
     created_at TEXT NOT NULL,
     PRIMARY KEY (format, week)
   )`,
  // The last good copy of each sitemap built from MetaScout (worker/index.js storedXml), so a slow or failed fetch still serves one.
  `CREATE TABLE seo_cache (
     key TEXT PRIMARY KEY,
     body TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  // Judge reviews of the rules assistant's test sets (worker/judgeset.js): one private link per reviewer, one row per answer.
  `CREATE TABLE judge_reviews (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL DEFAULT '',
     set_id INTEGER NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     submitted_at TEXT
   );
   CREATE TABLE judge_answers (
     review_id TEXT NOT NULL REFERENCES judge_reviews(id) ON DELETE CASCADE,
     qid INTEGER NOT NULL,
     verdict TEXT NOT NULL DEFAULT '',
     corrected TEXT NOT NULL DEFAULT '',
     notes TEXT NOT NULL DEFAULT '',
     updated_at TEXT NOT NULL,
     PRIMARY KEY (review_id, qid)
   )`,
  // The rules assistant's answer cache (worker/rulesai.js): one row per question and document version, so an answer
  // goes stale when the rules it quotes are updated.
  `CREATE TABLE rules_answers (
     key TEXT NOT NULL,
     version TEXT NOT NULL,
     scope TEXT NOT NULL,
     question TEXT NOT NULL,
     answer TEXT NOT NULL,
     setup TEXT NOT NULL DEFAULT '',
     cost REAL NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     hits INTEGER NOT NULL DEFAULT 0,
     last_hit_at TEXT,
     PRIMARY KEY (key, version)
   )`,
  // Ask a judge (worker/rulesbot.js): switches and budget (Admin → Rules assistant), a log of every question for the
  // daily budget, and exam results (each test question answered by the bot and graded against the judges' answer).
  `CREATE TABLE ai_settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );
   CREATE TABLE rules_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id TEXT,
     scope TEXT NOT NULL,
     kind TEXT NOT NULL,
     cost REAL NOT NULL DEFAULT 0,
     cached INTEGER NOT NULL DEFAULT 0,
     at TEXT NOT NULL
   );
   CREATE INDEX rules_log_at ON rules_log(at);
   CREATE TABLE rules_evals (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     run TEXT NOT NULL,
     set_id INTEGER NOT NULL,
     qid INTEGER NOT NULL,
     setup TEXT NOT NULL,
     verdict TEXT NOT NULL,
     reason TEXT NOT NULL DEFAULT '',
     verified INTEGER NOT NULL DEFAULT 0,
     recall REAL NOT NULL DEFAULT 0,
     cost REAL NOT NULL DEFAULT 0,
     grade_cost REAL NOT NULL DEFAULT 0,
     ms INTEGER NOT NULL DEFAULT 0,
     answer TEXT NOT NULL DEFAULT '{}',
     at TEXT NOT NULL
   );
   CREATE INDEX rules_evals_run ON rules_evals(run)`,
  // Judge notes for the rules assistant (worker/judgenotes.js), and the weekly answer review's marks on cached answers.
  `CREATE TABLE rules_notes (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     key TEXT NOT NULL UNIQUE,
     scope TEXT NOT NULL,
     when_terms TEXT NOT NULL,
     note TEXT NOT NULL,
     cites TEXT NOT NULL DEFAULT '[]',
     source TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'live',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   ALTER TABLE rules_answers ADD COLUMN reviewed_at TEXT;
   ALTER TABLE rules_answers ADD COLUMN review TEXT NOT NULL DEFAULT ''`,
  // Card rulings a judge note says a later rules change overturned (regular expressions), left out of the card context.
  `ALTER TABLE rules_notes ADD COLUMN drops TEXT NOT NULL DEFAULT '[]'`,
  // Local watch party: players whose records post to the local Discord (worker/watchparty.js). Admins edit it.
  `CREATE TABLE watch_players (
     name TEXT PRIMARY KEY COLLATE NOCASE,
     added_at TEXT NOT NULL
   );
   INSERT OR IGNORE INTO watch_players (name, added_at) VALUES
     ('DomOsaurus', '2026-10-24'), ('Jacob Knight', '2026-10-24'), ('Christian Baker', '2026-10-24'), ('Alexander von Stange', '2026-10-24')`,
  // Watch party → Discord (worker/watchparty.js): the webhook, and which event rounds were already posted.
  `CREATE TABLE watch_settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );
   CREATE TABLE watch_posts (
     event_id TEXT NOT NULL,
     round INTEGER NOT NULL,
     posted_at TEXT NOT NULL,
     PRIMARY KEY (event_id, round)
   )`,
  // Discord /ask (worker/discordbot.js): each question and its answer (for the per-user and daily limits and Admin's
  // list), and the official standings after each round of recent events, for lookbacks. The app's token, ID and
  // public key live in watch_settings (discord_*).
  `CREATE TABLE discord_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at TEXT NOT NULL,
     user_id TEXT NOT NULL DEFAULT '',
     user_name TEXT NOT NULL DEFAULT '',
     guild_id TEXT NOT NULL DEFAULT '',
     question TEXT NOT NULL,
     answer TEXT NOT NULL DEFAULT '',
     tools TEXT NOT NULL DEFAULT '',
     cost REAL NOT NULL DEFAULT 0,
     ms INTEGER NOT NULL DEFAULT 0,
     error TEXT
   );
   CREATE INDEX discord_log_at ON discord_log(at);
   CREATE INDEX discord_log_user ON discord_log(user_id, at);
   CREATE TABLE standings_history (
     event_id TEXT NOT NULL,
     round INTEGER NOT NULL,
     rows TEXT NOT NULL,
     at TEXT NOT NULL,
     PRIMARY KEY (event_id, round)
   )`,
  // the75 Desktop (worker/desktop.js): link codes, device tokens, and the matches and drafts it tracks.
  DESKTOP_MIGRATION,
];
