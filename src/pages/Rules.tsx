// /rules: the Comprehensive Rules, hosted from Wizards' own text (scripts/rules.mjs builds it).
// /rules shows the contents and search, /rules/glossary the glossary, /rules/<number> a chapter scrolled to that rule.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, setQuery, useRoute } from '../router';
import { Empty, ErrorBox, Icon, Spinner } from '../components/ui';
import { loadRules, type RulesDoc } from '../lib/data';
import { chapterOf, linkRefs, searchRules } from '../lib/rules';

const OFFICIAL = 'https://magic.wizards.com/en/rules';

function useRules() {
  const [doc, setDoc] = useState<RulesDoc | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => { loadRules().then(setDoc, setError); }, []);
  return { doc, error };
}

/** Rule text with every rule reference turned into a link. */
export function RuleText({ text }: { text: string }) {
  return <>{text.split('\n').map((line, i) => (
    <Fragment key={i}>{i > 0 && <br />}{linkRefs(line).map((p, j) => typeof p === 'string' ? p : <Link key={j} to={`/rules/${p.ref}`}>{p.text}</Link>)}</Fragment>
  ))}</>;
}

function Notice({ doc }: { doc: RulesDoc }) {
  return (
    <p className="muted cr-notice">
      <Icon name="info" size={14} /> {doc.effective ? <>Comprehensive Rules effective {doc.effective}. </> : null}
      This is a copy of the rules Wizards of the Coast publishes, for reading and linking. If anything here differs, <a href={doc.source || OFFICIAL} target="_blank" rel="noopener">the official text</a> is correct.
    </p>
  );
}

function Shell({ title, children }: { title: string; children: (doc: RulesDoc) => ReactNode }) {
  const { doc, error } = useRules();
  useEffect(() => { document.title = `${title} · the75`; }, [title]);
  if (error) return <div className="wrap page"><ErrorBox error={error} /></div>;
  if (!doc) return <Spinner label="Loading the rules…" />;
  if (doc.unavailable) return (
    <div className="wrap page">
      <Empty title="The rules aren’t available right now" icon="warn">
        <p>Read the Comprehensive Rules on the Wizards of the Coast site instead.</p>
        <a className="btn" href={doc.source || OFFICIAL} target="_blank" rel="noopener"><Icon name="external" />Official rules</a>
      </Empty>
    </div>
  );
  return <div className="wrap page cr">{children(doc)}</div>;
}

function SearchBox({ q, autoFocus }: { q: string; autoFocus?: boolean }) {
  const [v, setV] = useState(q);
  useEffect(() => setV(q), [q]);
  useEffect(() => { if (v === q) return; const t = setTimeout(() => setQuery({ q: v.trim() || null }), 200); return () => clearTimeout(t); }, [v]);
  return (
    <label className="cr-search">
      <Icon name="search" />
      <input type="search" value={v} autoFocus={autoFocus} placeholder="Search the rules, or type a rule number like 702.19" aria-label="Search the rules" onChange={e => setV(e.target.value)} />
    </label>
  );
}

export function RulesPage() {
  const { query } = useRoute();
  const q = query.get('q') || '';
  return <Shell title="Comprehensive Rules">{doc => <RulesHome doc={doc} q={q} />}</Shell>;
}

function RulesHome({ doc, q }: { doc: RulesDoc; q: string }) {
  const hits = useMemo(() => searchRules(doc, q), [doc, q]);
  return (
    <>
      <div className="page-head"><h1>Comprehensive Rules</h1><Link className="btn" to="/rules/glossary">Glossary</Link></div>
      <Notice doc={doc} />
      <SearchBox q={q} autoFocus />
      {q ? (
        hits.length ? (
          <ol className="cr-hits">{hits.map((h, i) => (
            <li key={i}>
              {h.kind === 'term' ? <Link to={`/rules/glossary#${termId(h.term)}`}><b>{h.term}</b> <span className="muted small">Glossary</span></Link>
                : h.kind === 'chapter' ? <Link to={`/rules/${h.n}`}><b>{h.n}. {h.text}</b></Link>
                : <Link to={`/rules/${h.n}`}><b>{h.n}</b></Link>}
              {h.kind !== 'chapter' && <p className="cr-snip">{snippet(h.text, q)}</p>}
            </li>
          ))}</ol>
        ) : <p className="muted">Nothing in the rules matches “{q}”. Try fewer words, or the glossary.</p>
      ) : (
        <div className="cr-contents">{doc.sections.map(([s, title]) => (
          <section key={s} className="t8-card">
            <h2>{s}. {title}</h2>
            <ul>{doc.chapters.filter(c => c[0][0] === s).map(([n, t]) => <li key={n}><Link to={`/rules/${n}`}><span className="cr-num">{n}</span> {t}</Link></li>)}</ul>
          </section>
        ))}</div>
      )}
    </>
  );
}

const termId = (t: string) => 'g-' + t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function snippet(text: string, q: string) {
  const flat = text.replace(/\n/g, ' ');
  if (flat.length <= 220) return flat;
  const at = Math.max(0, flat.toLowerCase().indexOf(q.toLowerCase().split(/\s+/)[0]) - 60);
  return (at ? '…' : '') + flat.slice(at, at + 220).trim() + '…';
}

export function RulePage({ rule }: { rule: string }) {
  const ref = rule.toLowerCase().replace(/\.$/, '');
  return <Shell title={`Rule ${ref}`}>{doc => <Chapter doc={doc} ref_={ref} />}</Shell>;
}

function Chapter({ doc, ref_ }: { doc: RulesDoc; ref_: string }) {
  const ch = chapterOf(ref_);
  const i = doc.chapters.findIndex(c => c[0] === ch);
  const rules = useMemo(() => doc.rules.filter(r => chapterOf(r[0]) === ch), [doc, ch]);
  const found = ref_ === ch || rules.some(r => r[0] === ref_);
  useEffect(() => {
    if (ref_ === ch) return;
    const el = document.getElementById('r-' + ref_);
    if (el) el.scrollIntoView({ block: 'center' });
  }, [ref_, ch]);
  if (i < 0) return <Empty title={`There’s no rule ${ref_}`} icon="warn"><Link className="btn" to="/rules">Contents</Link></Empty>;
  const prev = doc.chapters[i - 1], next = doc.chapters[i + 1];
  const section = doc.sections.find(s => s[0] === ch[0]);
  return (
    <>
      <nav className="cr-crumbs muted small"><Link to="/rules">Comprehensive Rules</Link> › {section ? `${section[0]}. ${section[1]}` : ''}</nav>
      <div className="page-head"><h1>{ch}. {doc.chapters[i][1]}</h1></div>
      <Notice doc={doc} />
      {!found && <p className="cr-missing">There’s no rule {ref_} in the current rules. It may have been renumbered; here’s chapter {ch}.</p>}
      <div className="cr-rules">{rules.map(([n, text, ex]) => (
        <div key={n} id={'r-' + n} className={`cr-rule${/[a-z]$/.test(n) ? ' sub' : ''}${n === ref_ ? ' on' : ''}`}>
          <Link className="cr-num" to={`/rules/${n}`} aria-label={`Link to rule ${n}`}>{n}</Link>
          <div>
            <p><RuleText text={text} /></p>
            {ex?.map((e, j) => <p key={j} className="cr-ex"><b>Example:</b> <RuleText text={e} /></p>)}
          </div>
        </div>
      ))}</div>
      <div className="cr-pager">
        {prev ? <Link className="btn" to={`/rules/${prev[0]}`}><Icon name="back" />{prev[0]}. {prev[1]}</Link> : <span />}
        {next && <Link className="btn" to={`/rules/${next[0]}`}>{next[0]}. {next[1]}<Icon name="forward" /></Link>}
      </div>
    </>
  );
}

export function GlossaryPage() {
  return <Shell title="Rules glossary">{doc => <Glossary doc={doc} />}</Shell>;
}

function Glossary({ doc }: { doc: RulesDoc }) {
  const [f, setF] = useState('');
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, []);
  const l = f.trim().toLowerCase();
  const terms = l ? doc.glossary.filter(([t]) => t.toLowerCase().includes(l)) : doc.glossary;
  return (
    <>
      <nav className="cr-crumbs muted small"><Link to="/rules">Comprehensive Rules</Link> › Glossary</nav>
      <div className="page-head"><h1>Glossary</h1></div>
      <Notice doc={doc} />
      <label className="cr-search"><Icon name="search" /><input type="search" value={f} placeholder="Filter terms" aria-label="Filter glossary terms" onChange={e => setF(e.target.value)} /></label>
      <dl className="cr-gloss">{terms.map(([t, d]) => (
        <div key={t} id={termId(t)} className={location.hash === '#' + termId(t) ? 'on' : ''}><dt>{t}</dt><dd><RuleText text={d} /></dd></div>
      ))}</dl>
      {!terms.length && <p className="muted">No term matches “{f}”.</p>}
    </>
  );
}
