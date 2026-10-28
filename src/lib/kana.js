// Japanese reading-based name matching, shared by the site (src/lib/search.ts) and the data job (scripts/names-ja.mjs).
// Plain JavaScript so Node can run it without a build step; types are in kana.d.ts.
//
// Card names mix kanji and kana in ways a keyboard won't reproduce (the card is 渦まく知識; a phone types 渦巻く知識).
// Each card carries its name's reading in hiragana (うずまくちしき, from kuromoji). A query is matched against that
// reading: kana must appear as typed, and each kanji may stand for any of its readings (KANJIDIC2), including the
// sound changes kanji go through in compounds (rendaku: つま → ずま; gemination: がく → がっ).

/** NFKC, katakana → hiragana, without spaces and middle dots. */
export function toHira(s) {
  return String(s).normalize('NFKC').replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60)).replace(/[\s・·]/g, '').toLowerCase();
}

const VOICED = { か: 'が', き: 'ぎ', く: 'ぐ', け: 'げ', こ: 'ご', さ: 'ざ', し: 'じ', す: 'ず', せ: 'ぜ', そ: 'ぞ', た: 'だ', ち: 'ぢじ', つ: 'づず', て: 'で', と: 'ど', は: 'ばぱ', ひ: 'びぴ', ふ: 'ぶぷ', へ: 'べぺ', ほ: 'ぼぽ' };

/** A kanji reading and the forms it takes inside words: voiced first sound, and a small っ for its last. */
export function readingForms(r) {
  const out = new Set([r]);
  for (const v of VOICED[r[0]] || '') out.add(v + r.slice(1));
  for (const x of [...out]) if (x.length > 1 && 'くつちき'.includes(x[x.length - 1])) out.add(x.slice(0, -1) + 'っ');
  return [...out];
}

const HAN = /\p{Script=Han}/u;

/** True when the query, read with the kanji table, appears somewhere in the reading. */
export function readingMatch(query, reading, kanji) {
  const q = [...toHira(query)], r = toHira(reading);
  if (!q.length || !r) return false;
  const forms = (ch, prev) => {
    if (ch === '々' && prev) return forms(prev);
    if (HAN.test(ch) && kanji && kanji[ch]) return kanji[ch].flatMap(readingForms);
    return [ch];
  };
  let pos = new Set();
  for (let i = 0; i < r.length; i++) pos.add(i);
  for (let i = 0; i < q.length; i++) {
    const alts = forms(q[i], q[i - 1]);
    const next = new Set();
    for (const p of pos) for (const a of alts) if (r.startsWith(a, p)) next.add(p + a.length);
    if (!next.size) return false;
    pos = next;
  }
  return true;
}
