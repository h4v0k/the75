// Calls to the site's own API (worker/index.js).
import type { Comment, DeckEntry, DeckRow, Format, Match, Passkey, RegInfo, User } from './types';
import type { AssertionJSON, CreationOptionsJSON, RegistrationJSON, RequestOptionsJSON } from './webauthn';

/** `body` is the parsed JSON of an error response (e.g. {conflict: true, updated_at} on a 409). */
export class ApiError extends Error { constructor(public status: number, message: string, public body?: any) { super(message); } }

async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, credentials: 'same-origin', keepalive,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch { throw new ApiError(0, 'Can’t reach the75 right now. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || `Something went wrong (${res.status})`, data);
  return data as T;
}

/* accounts */
export const authConfig = () => call<{ google: boolean; email?: boolean }>('GET', '/auth/config');
/* emailed links: always "ok" for forgot, whether or not the account exists */
export const forgotPassword = (email: string) => call<{ ok: true }>('POST', '/auth/forgot', { email });
/** Resetting signs out everywhere and removes every passkey; `removed_passkeys` says how many went. */
export const resetPassword = (token: string, password: string) => call<{ user: User; removed_passkeys?: number }>('POST', '/auth/reset', { token, password });
export const verifyEmail = (token: string) => call<{ ok: true }>('POST', '/auth/verify-email', { token });
export const resendConfirmation = () => call<{ ok: true }>('POST', '/me/verify-email/resend', {});
export const me = async () => (await call<{ user: User | null }>('GET', '/auth/me')).user;
export const signup = async (email: string, username: string, password: string) => (await call<{ user: User }>('POST', '/auth/signup', { email, username, password })).user;
export const login = async (login: string, password: string) => (await call<{ user: User }>('POST', '/auth/login', { login, password })).user;
export const logout = () => call('POST', '/auth/logout', {});
export const logoutEverywhere = () => call('DELETE', '/me/sessions', {});
export const googleUrl = (next = location.pathname) => `/api/auth/google?next=${encodeURIComponent(next)}`;
export const updateMe = async (patch: Partial<Pick<User, 'username' | 'bio' | 'avatar' | 'hide_spicy' | 'admin_private'>> & { reg?: Partial<RegInfo> }) => (await call<{ user: User }>('PATCH', '/me', patch)).user;
export const changePassword = (current: string, password: string) => call<{ ok: true; passkeys?: number }>('POST', '/me/password', { current, password });
export const deleteAccount = () => call('DELETE', '/me', {});
/* passkeys: options come from the Worker, the browser signs, the Worker checks. Options are fetched separately so
   pages can fetch them early: then navigator.credentials runs straight from the click, as Safari wants. */
export type AuthOptions = { options: RequestOptionsJSON; challengeId: string };
export const passkeyAuthOptions = () => call<AuthOptions>('POST', '/passkeys/auth/options', {});
export const passkeyAuthVerify = async (cred: AssertionJSON, challengeId: string) => (await call<{ user: User }>('POST', '/passkeys/auth/verify', { ...cred, challengeId })).user;
/** A 403 with `body.reauth` means the session is too old to add a passkey: sign in again first. */
export const passkeyRegOptions = async () => (await call<{ options: CreationOptionsJSON }>('POST', '/passkeys/register/options', {})).options;
export const passkeyRegVerify = async (cred: RegistrationJSON, name: string) => (await call<{ passkey: Passkey }>('POST', '/passkeys/register/verify', { ...cred, name })).passkey;
export const passkeys = async () => (await call<{ passkeys: Passkey[] }>('GET', '/passkeys')).passkeys;
export const renamePasskey = (id: string, name: string) => call('PATCH', `/passkeys/${id}`, { name });
export const deletePasskey = (id: string) => call('DELETE', `/passkeys/${id}`, {});
export const profile = (name: string) => call<{ user: User; stats: { decks: number; likes: number; followers?: number; following?: number }; is_following?: boolean }>('GET', `/users/${encodeURIComponent(name)}`);
export const follow = (name: string, on: boolean) => call(on ? 'POST' : 'DELETE', `/users/${encodeURIComponent(name)}/follow`, {});

/* decks */
export type DeckQuery = { format?: Format | ''; sort?: 'updated' | 'likes' | 'views' | 'new'; q?: string; card?: string; owner?: string; featured?: boolean; mine?: boolean; following?: boolean; page?: number; per?: number; complete?: boolean };
export function listDecks(o: DeckQuery = {}) {
  const p = new URLSearchParams();
  if (o.format) p.set('format', o.format);
  if (o.sort && o.sort !== 'updated') p.set('sort', o.sort);
  if (o.q) p.set('q', o.q);
  if (o.card) p.set('card', o.card);
  if (o.owner) p.set('owner', o.owner);
  if (o.featured) p.set('featured', '1');
  if (o.mine) p.set('mine', '1');
  if (o.following) p.set('following', '1');
  if (o.page) p.set('page', String(o.page));
  if (o.per) p.set('per', String(o.per));
  if (o.complete === false) p.set('complete', '0');
  return call<{ decks: DeckRow[]; more: boolean }>('GET', `/decks?${p}`);
}
export type DeckWrite = Partial<Pick<DeckRow, 'name' | 'format' | 'description' | 'primer' | 'is_public' | 'cover' | 'colors' | 'price' | 'archetype' | 'source' | 'sbguide'>> & { cards?: DeckEntry[] };
export const getDeck = (id: string) => call<DeckRow>('GET', `/decks/${id}`);
export const createDeck = (d: DeckWrite) => call<DeckRow>('POST', '/decks', d);
// keepalive lets the last save finish even if the tab is closing (requests up to 64 KB).
// if_updated_at makes the server refuse (409) a save over a deck that changed elsewhere.
export const saveDeck = (id: string, d: DeckWrite, ifUpdatedAt?: string) => { const w = ifUpdatedAt ? { ...d, if_updated_at: ifUpdatedAt } : d; const body = JSON.stringify(w); return call<{ ok: true; updated_at: string }>('PATCH', `/decks/${id}`, w, body.length < 60000); };
export const deleteDeck = (id: string) => call('DELETE', `/decks/${id}`, {});
export const setLike = (id: string, on: boolean) => call(on ? 'POST' : 'DELETE', `/decks/${id}/like`, {});
export const recordView = (id: string) => { call('POST', `/decks/${id}/view`, {}).catch(() => {}); };
export const setFeatured = (id: string, on: boolean) => call('POST', `/decks/${id}/feature`, { on });
// `count` is the deck's comment total when the server sends one.
export const comments = (id: string) => call<{ comments: Comment[]; count?: number }>('GET', `/decks/${id}/comments`);
export const addComment = (id: string, body: string) => call<{ comment: Comment; count?: number }>('POST', `/decks/${id}/comments`, { body });
export const deleteComment = (id: string) => call<{ count?: number }>('DELETE', `/comments/${id}`, {});

/* reports & admin */
export const sendReport = (r: { message: string; email: string; page: string; website?: string }) => call('POST', '/reports', r);
export type Report = { id: number; message: string; email: string; page: string; agent: string; username: string | null; status: string; created_at: string };
export const reports = async () => (await call<{ reports: Report[] }>('GET', '/admin/reports')).reports;
export const setReport = (id: number, status: 'new' | 'done' | 'ignored') => call('PATCH', `/admin/reports/${id}`, { status });
/** Local watch party: players whose records post to the local Discord after each round (admins only). */
export const watchPlayers = async () => (await call<{ players: string[] }>('GET', '/admin/watch')).players;
export const addWatch = async (name: string) => (await call<{ players: string[] }>('POST', '/admin/watch', { name })).players;
export const removeWatch = async (name: string) => (await call<{ players: string[] }>('DELETE', '/admin/watch', { name })).players;
/** The local Discord's webhook for watch-party round updates (the URL itself never comes back from the server). */
export const watchHook = async () => (await call<{ set: boolean }>('GET', '/admin/watch/webhook')).set;
export const setWatchHook = async (url: string) => (await call<{ set: boolean }>('PUT', '/admin/watch/webhook', { url })).set;
export const clearWatchHook = async () => (await call<{ set: boolean }>('DELETE', '/admin/watch/webhook', {})).set;
/** Discord /ask (worker/discordbot.js): connection state, today's use and the latest questions. The token never comes back. */
export type DiscordAsk = { at: string; user_name: string; question: string; answer: string; cost: number; ms: number; error: string | null };
export type DiscordStatus = { connected: boolean; app_id: string | null; endpoint: string; install: string | null; spent: number; budget: number; asked: number; recent: DiscordAsk[]; model: 'haiku' | 'sonnet'; snark: boolean; home: string };
export const discordStatus = () => call<DiscordStatus>('GET', '/admin/discord');
export const connectDiscord = (token: string) => call<DiscordStatus>('PUT', '/admin/discord', { token });
export const registerDiscord = () => call<DiscordStatus>('POST', '/admin/discord/register', {});
export const setDiscordModel = (model: 'haiku' | 'sonnet') => call<DiscordStatus>('PATCH', '/admin/discord', { model });
export type DiscordLogRow = { id: number; at: string; user_id: string; user_name: string; guild_id: string; question: string; answer: string; tools: string; cost: number; ms: number; error: string | null };
export type DiscordWeek = { questions: number; people: number; servers: number; spent: number; refused: number; errors: number; tools: { tool: string; n: number }[] };
/** Every /ask question, newest first (Admin): filter all | answered | errors | refused, a search, and paging by id. */
export const discordLog = (o: { q?: string; filter?: string; before?: number }) =>
  call<{ rows: DiscordLogRow[]; more: boolean; week?: DiscordWeek }>('GET', `/admin/discord/log?${new URLSearchParams({ q: o.q || '', filter: o.filter || 'all', ...(o.before ? { before: String(o.before) } : {}) })}`);
export const setDiscordSnark = (snark: boolean) => call<DiscordStatus>('PATCH', '/admin/discord', { snark });
export const setDiscordHome = (home: string) => call<DiscordStatus>('PATCH', '/admin/discord', { home });
export const setDiscordBudget = (budget: number) => call<DiscordStatus>('PATCH', '/admin/discord', { budget });
export const disconnectDiscord = () => call<DiscordStatus>('DELETE', '/admin/discord', {});
export const adminStats = () => call<{ users: number; decks: number; public_decks: number; comments: number; open_reports: number; recent_users: { username: string | null; email: string; created_at: string }[] }>('GET', '/admin/stats');

/* judge review of the rules assistant's test sets (worker/judgeset.js) */
export type JudgeVerdict = '' | 'correct' | 'fix' | 'wrong' | 'unsure';
export type JudgeQuestion = { id: number; area: string; cards: string; question: string; answer: string; rules: string[] };
export type JudgeAnswer = { qid: number; verdict: JudgeVerdict; corrected: string; notes: string; updated_at?: string };
/** kind 'policy': rules are "doc/section" references to /policy (worker/judgeset-policy.js); otherwise CR rule numbers. */
export type JudgeReview = { review: { name: string; notes: string; submitted_at: string | null }; set: { id: number; kind?: 'policy'; title: string; effective: string; questions: JudgeQuestion[] }; answers: JudgeAnswer[] };
const judgePath = (id: string) => `/judge/${encodeURIComponent(id)}`;
export const judgeReview = (id: string) => call<JudgeReview>('GET', judgePath(id));
export const saveJudgeAnswer = (id: string, a: JudgeAnswer) => call<{ ok: true }>('PUT', `${judgePath(id)}/answers/${a.qid}`, { verdict: a.verdict, corrected: a.corrected, notes: a.notes });
export const updateJudgeReview = (id: string, patch: { notes?: string; submitted?: boolean }) => call<{ notes: string; submitted_at: string | null }>('PATCH', judgePath(id), patch);
export type JudgeLink = { id: string; name: string; set_id: number; created_at: string; submitted_at: string | null; answered: number; correct: number; total: number };
export type JudgeSetInfo = { id: number; title: string; total: number };
export const judgeLinks = () => call<{ sets: JudgeSetInfo[]; reviews: JudgeLink[] }>('GET', '/admin/judge');
export const createJudgeLink = (name: string, set_id: number) => call<{ id: string }>('POST', '/admin/judge', { name, set_id });
export const deleteJudgeLink = (id: string) => call<{ ok: true }>('DELETE', `/admin/judge/${encodeURIComponent(id)}`);

/* moving decks in from other deck builders */
export type RemoteDeck = { site: string; id: string; url: string; source: string; name: string; format: string; description: string; text: string };
export type ProfileDeck = { site: string; id: string; url: string; name: string; format: string; updated: string; cards: number | null };
export const importDeck = async (url: string) => (await call<{ deck: RemoteDeck }>('POST', '/import/deck', { url })).deck;
export const importProfile = async (site: string, user: string) => (await call<{ decks: ProfileDeck[] }>('GET', `/import/profile?site=${encodeURIComponent(site)}&user=${encodeURIComponent(user)}`)).decks;
export const importSources = async () => (await call<{ sources: Record<string, string> }>('GET', '/import/sources')).sources;
export const importSave = async (decks: DeckWrite[]) => (await call<{ ids: string[] }>('POST', '/import/save', { decks })).ids;
export const importConfig = () => call<{ moxfield: boolean; shotAI?: boolean }>('GET', '/import/config');
export type ShotRead = {
  deck_name: string; player: string; event: string; format: string;
  main: { qty: number; name: string }[]; side: { qty: number; name: string }[];
  printed: { main_total?: number; side_total?: number; column_totals: number[]; type_totals: Record<string, number> };
  unreadable: string[];
  app?: 'mtgo' | 'arena' | 'mtggoldfish' | 'fireshoes' | 'other';
  image_problem?: '' | 'too_small' | 'blurry' | 'cut_off' | 'not_a_decklist';
  image_problem_detail?: string;
  columns?: number[];
};
/** A card-picture screenshot read by the vision model (signed in, 10 a day). */
export async function readShot(img: { image: string; mediaType: string; tiles?: string[]; retry?: { previous: unknown; problems: string[] } }): Promise<ShotRead> {
  // Plain text, not JSON: a settings line, then one base64 image per line (see worker/shotai.js).
  const body = [JSON.stringify({ mediaType: img.mediaType, retry: img.retry }), img.image, ...(img.tiles || [])].join('\n');
  let res: Response;
  try { res = await fetch('/api/import/shot', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'text/plain' }, body }); }
  catch { throw new ApiError(0, 'Can’t reach the75 right now. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || (res.status === 503 ? 'The card-picture reader ran out of time on that image.' : `Something went wrong (${res.status})`), data);
  return data.deck as ShotRead;
}

/* toolbox: event locator (RCQs and Store Championships from Wizards' locator) */
export type LocatorEvent = {
  id: string; kind: 'rcq' | 'sc'; name: string; start: string | null; tz: string | null; store: string; storeSite: string; phone: string;
  address: string; lat: number | null; lng: number | null; miles: number | null; format: string;
  fee: { amount: number; currency: string } | null; capacity: number | null; online: boolean; url: string;
};
export const locatorEvents = (q: string, miles: number, types: string[], days: number) =>
  call<{ place: { name: string; lat: number; lng: number }; miles: number; days: number; events: LocatorEvent[] }>('GET',
    `/locator/events?q=${encodeURIComponent(q)}&miles=${miles}&types=${types.join(',')}&days=${days}`);

/* match log */
export type MatchWrite = Partial<Omit<Match, 'id' | 'result' | 'created_at'>>;
export const listMatches = async (deckId: string) => (await call<{ matches: Match[] }>('GET', `/decks/${deckId}/matches`)).matches;
export const addMatch = async (deckId: string, m: MatchWrite) => (await call<{ match: Match }>('POST', `/decks/${deckId}/matches`, m)).match;
export const updateMatch = async (id: string, m: MatchWrite) => (await call<{ match: Match }>('PATCH', `/matches/${id}`, m)).match;
export const deleteMatch = (id: string) => call('DELETE', `/matches/${id}`, {});

/* weekly meta reports (worker/reports.js) */
export type ReportArch = { id: number | null; name: string; colors?: string; share: number; delta: number; count?: number; top8?: number; wins?: number };
export type MetaReport = {
  format: Format; week: string; from: string; to: string; generated_at: string; decks: number; events_count: number; summary: string;
  top: ReportArch[]; risers: ReportArch[]; fallers: ReportArch[];
  newArchetypes: { id: number; name: string; count: number; bestFinish: number; deckId: string }[];
  newCards: { card: string; decks: number; top8: number; archetypes: string[] }[];
  spicy: { card: string; archId: number; archName: string; deckId: string; player: string; finish: number; event: string }[];
  events: { id: string; name: string; date: string; source: string; players: number; winner: { id: string; player: string; archId: number | null; archName: string } | null }[];
  challenges?: { id: string; name: string; date: string; players: number | null; winner: { id: string; player: string; archId: number | null; archName: string } | null }[];
};
export type ReportSummary = { format: Format; week: string; from: string; to: string; title: string; summary: string; generated_at: string };
export const metaReports = async (format?: Format) => (await call<{ reports: ReportSummary[] }>('GET', `/reports${format ? `?format=${format}` : ''}`)).reports;
export const metaReport = async (format: string, week: string) => (await call<{ report: MetaReport }>('GET', `/reports/${encodeURIComponent(format)}/${encodeURIComponent(week)}`)).report;

/* set previews (worker/previews.js) */
export type PreviewSet = { code: string; name: string; released_at: string; set_type: string; icon: string | null; parent: string | null; cards: number; latest: string | null };
export type PreviewFace = { name: string; mana: string; type: string; text: string; pt?: string; loyalty?: string };
export type PreviewCard = {
  id: string; oracle_id: string | null; name: string; cn: string; rarity: string; colors: string; type_line: string;
  mana: string; text: string; faces?: PreviewFace[]; pt?: string; loyalty?: string; variant?: string[]; img: string[];
  source: string | null; source_uri: string | null; previewed_at: string;
};
export const previewSets = async () => (await call<{ sets: PreviewSet[] }>('GET', '/previews')).sets;
export const previewSet = (code: string) => call<{ set: Omit<PreviewSet, 'cards' | 'latest'>; related: { code: string; name: string }[]; cards: PreviewCard[] }>('GET', `/previews/${encodeURIComponent(code)}`);

/* top bar search on /decks: brewers with public decks */
export type Brewer = { username: string; avatar: string; decks: number };
export const searchBrewers = async (q: string) => (await call<{ users: Brewer[] }>('GET', `/users?q=${encodeURIComponent(q)}`)).users;

/* Ask a judge (worker/rulesbot.js) */
export type AiCitation = { doc: 'cr' | 'ipg' | 'mtr'; ref: string; quote: string };
export type AiQuestion = { question: string; why: string; options: string[] };
export type AiRuling = {
  answer: string; citations: AiCitation[]; confidence: 'high' | 'medium' | 'low'; in_scope: boolean; verified: boolean; refused?: boolean; cached?: boolean;
  escalated?: boolean; infraction?: string; penalty?: string; council?: { agreed: boolean; chaired: boolean; votes: { infraction: string; penalty: string }[] };
  questions?: AiQuestion[]; ready?: boolean; cost?: number;
};
export const aiConfig = () => call<{ cr: boolean; policy: boolean; signedIn: boolean; beta: { cr: boolean; policy: boolean } }>('GET', '/rules/ai');
export const askRules = (question: string) => call<AiRuling>('POST', '/rules/ai/ask', { question });
export const askPolicy = (situation: string, answers: { question: string; answer: string }[], round: number, skip = false) =>
  call<AiRuling>('POST', '/rules/ai/policy', { situation, answers, round, skip });

export type AiSettings = { cr_public: string; policy_public: string; daily_budget: string; per_user_daily: string };
export type ExamRun = { run: string; set_id: number; setup: string; n: number; correct: number; partial: number; wrong: number; verified: number; recall: number; cost: number; grade_cost: number; ms: number; at: string };
export type ExamResult = { qid: number; verdict: 'correct' | 'partial' | 'wrong'; reason: string; verified: number; cost: number; grade_cost: number; ms: number; question: string; reference: string; answer: { answer: string; infraction?: string; penalty?: string; citations: string[] } };
export const rulesAiAdmin = () => call<{ key: boolean; settings: AiSettings; spent: number; usage: { today: { scope: string; kind: string; n: number; cached: number; cost: number }[]; week: { n: number; cost: number } }; runs: ExamRun[]; sets: { id: number; title: string; kind: string; total: number; reviewed: number[] }[] }>('GET', '/admin/rules-ai');
export const saveRulesAi = (patch: Partial<AiSettings>) => call<{ settings: AiSettings }>('PATCH', '/admin/rules-ai', patch);
export const examQuestion = (run: string, set: number, qid: number) => call<ExamResult>('POST', '/admin/rules-ai/exam', { run, set, qid });
export type JudgeNote = { id: number; key: string; scope: 'cr' | 'policy'; when: string[][]; note: string; cites: string[]; source: string; status: 'live' | 'off'; updated_at: string; missing: string[] };
export const judgeNotes = () => call<{ notes: JudgeNote[] }>('GET', '/admin/rules-ai/notes');
export const saveJudgeNote = (n: Pick<JudgeNote, 'key' | 'scope' | 'when' | 'note' | 'cites' | 'status'> & { source?: string }) => call<{ key: string; dropped: number }>('POST', '/admin/rules-ai/notes', n);
export const examMisses = (run: string) => call<{ misses: { qid: number; verdict: string; reason: string; answer: ExamResult['answer'] }[] }>('GET', `/admin/rules-ai/exam/${encodeURIComponent(run)}`);

/* the75 Desktop: approving a link code, linked computers (worker/desktop.js) */
export type Device = { id: string; name: string; created_at: string; last_used_at: string | null };
export const desktopLinkInfo = (code: string) => call<{ name: string; created_at: string; approved: boolean }>('GET', `/me/devices/link?code=${encodeURIComponent(code)}`);
export const approveDesktopLink = (code: string, deny = false) => call<{ ok: true; denied?: boolean }>('POST', '/me/devices/link', { code, deny });
export const devices = () => call<{ devices: Device[]; tracked: { matches: number; drafts: number } }>('GET', '/me/devices');
export const removeDevice = (id: string) => call('DELETE', `/me/devices/${id}`, {});
export const deleteTracked = () => call('DELETE', '/me/tracked', {});
export const desktopLatest = () => call<{ version: string | null; windows: string | null; mac: string | null }>('GET', '/desktop/latest');
