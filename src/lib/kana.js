// Japanese reading-based name matching, shared by the site (src/lib/search.ts) and the data job (scripts/names-ja.mjs).
// Plain JavaScript so Node can run it without a build step; types are in kana.d.ts.
//
// Card names mix kanji and kana in ways a keyboard won't reproduce (the card is 渦まく知識; a phone types 渦巻く知識).
// Each card carries its name's reading in hiragana (うずまくちしき, from kuromoji). A query is matched against that
// reading: kana must appear as typed, and each kanji may stand for any of its readings (KANJIDIC2).
//
// Readings are compared without voicing marks (か = が, つ = づ = ず, し = じ). That absorbs both the sound changes kanji
// go through inside words (rendaku: 稲妻 いな+つま → いなずま; 思考囲い しこう+かこい → しこうがこい) and the dictionary's
// old-fashioned spellings (it reads 稲妻 as いなづま), at the cost of a little extra looseness nobody will notice.

const HAN = /\p{Script=Han}/u;

/** NFKC, katakana → hiragana, without spaces and middle dots. */
export function toHira(s) {
  return String(s).normalize('NFKC').replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60)).replace(/[\s・·]/g, '').toLowerCase();
}

/** toHira in modern spelling (づ → ず, ぢ → じ), then without voicing marks: the form readings are compared in. */
export function fold(s) {
  return toHira(s).replace(/づ/g, 'ず').replace(/ぢ/g, 'じ').normalize('NFD').replace(/[゙゚]/g, '').normalize('NFC');
}

/** Whether a query should also be matched by reading: kana mixed with kanji (渦巻く) or kana alone (うずまく, 2+). A
 *  kanji-only query is left to the printed name, which already contains those kanji; read loosely, short kanji readings
 *  like か or し would match almost every card. */
export function wantsReading(query) {
  const q = toHira(query);
  const kana = (q.match(/[ぁ-ゟー]/g) || []).length;
  return kana > 0 && (HAN.test(q) || kana >= 2);
}

/** A kanji reading (folded) and the forms it takes inside a compound: a small っ for its last sound, and for a reading
 *  starting つ or ち the voiced sound modern spelling writes ず/じ (稲妻 いな+つま → いなずま), which folds to す/し. */
export function readingForms(r) {
  const f = fold(r), out = [f];
  if (f[0] === '\u3064') out.push('\u3059' + f.slice(1)); // つ → す
  if (f[0] === '\u3061') out.push('\u3057' + f.slice(1)); // ち → し
  for (const x of [...out]) if (x.length > 1 && 'くつちき'.includes(x[x.length - 1])) out.push(x.slice(0, -1) + '\u3063');
  return out;
}

/** Compiles a query into a test over folded readings, doing the per-query work once (search runs it on every card). */
export function readingMatcher(query, kanji) {
  const q = [...fold(query)];
  if (!q.length) return () => false;
  const toks = [];
  let lit = '';
  for (let i = 0; i < q.length; i++) {
    const ch = q[i] === '々' ? q[i - 1] : q[i];
    if (ch && HAN.test(ch) && kanji && kanji[ch]) {
      if (lit) { toks.push([lit]); lit = ''; }
      toks.push([...new Set(kanji[ch].flatMap(readingForms))]);
    } else lit += q[i];
  }
  if (lit) toks.push([lit]);
  // Kana-only (or kanji the table doesn't know, which stay literal): a plain substring test.
  if (toks.every(t => t.length === 1)) { const s = toks.map(t => t[0]).join(''); return r => r.includes(s); }
  const literals = toks.filter(t => t.length === 1).map(t => t[0]);
  return r => {
    for (const l of literals) if (!r.includes(l)) return false; // cheap reject before the walk
    let pos = [];
    for (let i = 0; i < r.length; i++) pos.push(i);
    for (const alts of toks) {
      const next = [];
      for (const p of pos) for (const a of alts) if (r.startsWith(a, p) && !next.includes(p + a.length)) next.push(p + a.length);
      if (!next.length) return false;
      pos = next;
    }
    return true;
  };
}

/** True when the query, read with the kanji table, appears somewhere in the reading. */
export function readingMatch(query, reading, kanji) {
  return readingMatcher(query, kanji)(fold(reading));
}
