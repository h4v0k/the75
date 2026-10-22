// /rules/full: the whole Comprehensive Rules on one hyperlinked page, laid out like Yawgatog's version that many judges
// know: contents at the top, a glossary letter bar and an index, every rule number a permalink and every reference a
// jump within the page, so the browser's own find covers everything. The standard lookup (/rules) is the searchable,
// chapter-at-a-time view; both read the same rules.json.
import { memo, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from '../router';
import { Empty, ErrorBox, Icon, Spinner } from '../components/ui';
import { loadRules, type RulesDoc } from '../lib/data';
import { chapterOf, glossaryId, linkRefs, linkTerms, termIndex, type TermIndex } from '../lib/rules';

const OFFICIAL = 'https://magic.wizards.com/en/rules';
const ruleId = (n: string) => 'r-' + n;
const chId = (n: string) => 'c-' + n;
const termId = glossaryId;
const letterOf = (t: string) => (/^[a-z]/i.test(t) ? t[0].toUpperCase() : '#');

const escHtml = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Rule text as HTML: rule references jump to the rule (a bare chapter number to its heading), glossary terms to their
 *  entry. Built as a string, not React elements: the page has tens of thousands of links and phones feel the difference. */
function textHtml(text: string, idx: TermIndex, skip?: string) {
  return text.split('\n').map(line => linkRefs(line).map(p => typeof p !== 'string'
    ? `<a href="#${p.ref.includes('.') ? ruleId(p.ref) : chId(p.ref)}">${escHtml(p.text)}</a>`
    : linkTerms(p, idx, skip).map(q => typeof q === 'string' ? escHtml(q) : `<a class="crf-t" href="#${q.id}">${escHtml(q.text)}</a>`).join('')).join('')).join('<br>');
}
const UP = '<a class="crf-up" href="#top" aria-label="Back to top">▲</a>';

// A rule with a short title-like text and no sentence ("702.2. Deathtouch") is a named rule: those make the index.
const isTitle = (t: string) => t.length <= 48 && !/[.:;]\s|[.:;]$/.test(t) && !/^\d/.test(t);

export function RulesFullPage() {
  const [doc, setDoc] = useState<RulesDoc | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => { loadRules().then(setDoc, setError); document.title = 'Hyperlinked rules · the75'; }, []);
  // After the long page renders, honour the link's #rule (the browser tried before the content existed).
  useEffect(() => {
    if (!doc || !location.hash) return;
    const el = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
  }, [doc]);
  if (error) return <div className="wrap page"><ErrorBox error={error} /></div>;
  if (!doc) return <Spinner label="Loading the rules…" />;
  if (doc.unavailable) return (
    <div className="wrap page"><Empty title="The rules aren’t available right now" icon="warn">
      <a className="btn" href={doc.source || OFFICIAL} target="_blank" rel="noopener"><Icon name="external" />Official rules</a>
    </Empty></div>
  );
  return <Full doc={doc} />;
}

function Full({ doc }: { doc: RulesDoc }) {
  const letters = useMemo(() => [...new Set(doc.glossary.map(([t]) => letterOf(t)))], [doc]);
  const idx = useMemo(() => termIndex(doc.glossary), [doc]);
  const index = useMemo(() => {
    const out: { name: string; to: string; n: string }[] = doc.chapters.map(([n, t]) => ({ name: t, to: chId(n), n }));
    for (const [n, t] of doc.rules) if (!/[a-z]$/.test(n) && isTitle(t) && ['700', '701', '702'].includes(chapterOf(n))) out.push({ name: t, to: ruleId(n), n });
    return out.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  }, [doc]);
  return (
    <div className="wrap page cr crf" id="top">
      <nav className="cr-crumbs muted small"><Link to="/rules">Rules lookup</Link> › Hyperlinked Comprehensive Rules</nav>
      <div className="page-head"><h1>Comprehensive Rules</h1><Link className="btn small" to="/rules?doc=cr"><Icon name="search" size={14} />Search view</Link></div>
      <p className="muted cr-notice">
        <Icon name="info" size={14} /> {doc.effective ? <>Effective {doc.effective}. </> : null}The whole document on one page: every rule number and reference is a link, and your browser’s find (Ctrl+F / ⌘F) searches all of it.
        If anything here differs, <a href={doc.source || OFFICIAL} target="_blank" rel="noopener">the official text</a> is correct.
      </p>
      <Jump doc={doc} />
      <p className="crf-letters"><b>Glossary</b> {letters.map(l => <a key={l} href={`#gl-${l}`}>{l}</a>)} <span className="crf-sep">·</span> <a href="#index"><b>Index</b></a></p>
      <Contents doc={doc} />
      <Body doc={doc} idx={idx} />
      <Glossary doc={doc} idx={idx} />
      <section id="index" className="crf-index">
        <h2>Index <a className="crf-up" href="#top" aria-label="Back to top">▲</a></h2>
        <p className="muted small">Chapters and named rules (keyword actions and abilities), A to Z.</p>
        <ul>{index.map(x => <li key={x.to}><a href={'#' + x.to}>{x.name}</a> <span className="cr-num">{x.n}</span></li>)}</ul>
      </section>
    </div>
  );
}

/** "Go to rule": type 702.19 (or a chapter like 613) and jump, for phones where find-in-page is awkward. */
function Jump({ doc }: { doc: RulesDoc }) {
  const [v, setV] = useState('');
  const [miss, setMiss] = useState('');
  const go = (e: FormEvent) => {
    e.preventDefault();
    const n = v.trim().toLowerCase().replace(/^(rule|cr)\s*/, '').replace(/\.$/, '');
    const id = /^\d{3}$/.test(n) ? chId(n) : ruleId(n);
    if (!document.getElementById(id)) { setMiss(`There’s no rule ${n || '…'}.`); return; }
    setMiss('');
    location.hash = id;
  };
  return (
    <form className="crf-jump" onSubmit={go}>
      <label className="cr-search"><Icon name="search" />
        <input value={v} onChange={e => { setV(e.target.value); setMiss(''); }} inputMode="decimal" placeholder="Go to rule, like 702.19 or 613" aria-label="Go to rule number" />
      </label>
      <button className="btn">Go</button>
      {miss && <span className="muted small">{miss}</span>}
    </form>
  );
}

const Contents = memo(function Contents({ doc }: { doc: RulesDoc }) {
  return (
    <nav className="crf-toc" aria-label="Contents">
      <h2>Contents</h2>
      {doc.sections.map(([s, title]) => (
        <div key={s}>
          <h3><a href={'#s-' + s}>{s}. {title}</a></h3>
          <ul>{doc.chapters.filter(c => c[0][0] === s).map(([n, t]) => <li key={n}><a href={'#' + chId(n)}><span className="cr-num">{n}.</span> {t}</a></li>)}</ul>
        </div>
      ))}
      <h3><a href="#glossary">Glossary</a></h3>
    </nav>
  );
});

const Body = memo(function Body({ doc, idx }: { doc: RulesDoc; idx: TermIndex }) {
  const html = useMemo(() => {
    const byChapter = new Map<string, RulesDoc['rules']>();
    for (const r of doc.rules) { const c = chapterOf(r[0]); if (!byChapter.has(c)) byChapter.set(c, []); byChapter.get(c)!.push(r); }
    let h = '';
    for (const [s, title] of doc.sections) {
      h += `<section class="crf-section"><h2 id="s-${s}">${s}. ${escHtml(title)} ${UP}</h2>`;
      for (const [n, t] of doc.chapters.filter(c => c[0][0] === s)) {
        h += `<div class="crf-chapter"><h3 id="${chId(n)}"><a href="#${chId(n)}">${n}.</a> ${escHtml(t)} ${UP}</h3>`;
        for (const [rn, text, ex] of byChapter.get(n) || []) {
          h += `<div id="${ruleId(rn)}" class="crf-rule${/[a-z]$/.test(rn) ? ' sub' : ''}"><p><a class="crf-num" href="#${ruleId(rn)}">${rn}.</a> ${textHtml(text, idx)}</p>`;
          for (const e of ex || []) h += `<p class="cr-ex"><i>Example:</i> ${textHtml(e, idx)}</p>`;
          h += '</div>';
        }
        h += '</div>';
      }
      h += '</section>';
    }
    return h;
  }, [doc, idx]);
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
});

const Glossary = memo(function Glossary({ doc, idx }: { doc: RulesDoc; idx: TermIndex }) {
  const html = useMemo(() => {
    let h = '', last = '';
    for (const [t, d] of doc.glossary) {
      const l = letterOf(t), id = termId(t);
      if (l !== last) { h += `<h3 id="gl-${l}" class="crf-letter">${l} ${UP}</h3>`; last = l; }
      h += `<div id="${id}"><dt><a href="#${id}">${escHtml(t)}</a></dt><dd>${textHtml(d, idx, id)}</dd></div>`;
    }
    return h;
  }, [doc, idx]);
  return (
    <section id="glossary" className="crf-gloss">
      <h2>Glossary <a className="crf-up" href="#top" aria-label="Back to top">▲</a></h2>
      <dl dangerouslySetInnerHTML={{ __html: html }} />
    </section>
  );
});
