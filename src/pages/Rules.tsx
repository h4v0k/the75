// /rules: the rules documents. The Comprehensive Rules are hosted from Wizards' own text (scripts/rules.mjs), and the
// tournament documents (JAR, MTR, IPG) are read at /policy/<doc> (pages/Policy.tsx).
// /rules is one page for all four: pick a document, search one or all of them. /rules/glossary is the CR glossary,
// /rules/<number> a CR chapter scrolled to that rule.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, setQuery, useRoute } from '../router';
import { Empty, ErrorBox, Icon, Spinner } from '../components/ui';
import { loadPolicy, loadRules, type PolicyData, type PolicyDocId, type RulesDoc } from '../lib/data';
import { chapterOf, linkRefs, searchRules } from '../lib/rules';
import { searchPolicy, sectionUrl } from '../lib/policy';
import { t } from '../lib/i18n';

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
      <Icon name="info" size={14} /> {doc.effective ? <>{t('Comprehensive Rules effective {date}.', { date: doc.effective })} </> : null}
      {t('This is a copy of the rules Wizards of the Coast publishes, for reading and linking.')} {t('If anything here differs,')} <a href={doc.source || OFFICIAL} target="_blank" rel="noopener">{t('the official text')}</a> {t('is correct.')}
    </p>
  );
}

function Shell({ title, children }: { title: string; children: (doc: RulesDoc) => ReactNode }) {
  const { doc, error } = useRules();
  useEffect(() => { document.title = `${title} · the75`; }, [title]);
  if (error) return <div className="wrap page"><ErrorBox error={error} /></div>;
  if (!doc) return <Spinner label={t('Loading the rules…')} />;
  if (doc.unavailable) return (
    <div className="wrap page">
      <Empty title={t('The rules aren’t available right now')} icon="warn">
        <p>{t('Read the Comprehensive Rules on the Wizards of the Coast site instead.')}</p>
        <a className="btn" href={doc.source || OFFICIAL} target="_blank" rel="noopener"><Icon name="external" />{t('Official rules')}</a>
      </Empty>
    </div>
  );
  return <div className="wrap page cr">{children(doc)}</div>;
}

type DocPick = '' | 'cr' | PolicyDocId;
const DOCS: { id: DocPick; name: string; blurb?: string }[] = [
  { id: '', name: t('All documents') },
  { id: 'cr', name: t('Comprehensive Rules'), blurb: t('The rules of the game itself.') },
  { id: 'jar', name: t('Judging at Regular REL'), blurb: t('How judges handle mistakes and problem behavior at Regular REL: Friday Night Magic, prereleases and most store events.') },
  { id: 'mtr', name: t('Magic Tournament Rules'), blurb: t('The rules for running and playing in any sanctioned tournament: communication, shortcuts, deck rules and formats.') },
  { id: 'ipg', name: t('Infraction Procedure Guide'), blurb: t('Infractions and penalties at Competitive and Professional REL.') },
];
const docName = (id: DocPick) => DOCS.find(d => d.id === id)?.name || '';

/** Both data files for the hub; either can fail on its own. */
function useAllDocs() {
  const [rules, setRules] = useState<RulesDoc | Error | null>(null);
  const [policy, setPolicy] = useState<PolicyData | Error | null>(null);
  useEffect(() => { loadRules().then(setRules, setRules); loadPolicy().then(setPolicy, setPolicy); }, []);
  return { rules, policy };
}

export function RulesPage() {
  const { query } = useRoute();
  const q = query.get('q') || '';
  const pick = (DOCS.some(d => d.id === query.get('doc')) ? query.get('doc') : '') as DocPick;
  const { rules, policy } = useAllDocs();
  useEffect(() => { document.title = `${pick ? docName(pick) : t('Rules documents')} · the75`; }, [pick]);
  const [v, setV] = useState(q);
  useEffect(() => setV(q), [q]);
  useEffect(() => { if (v === q) return; const tm = setTimeout(() => setQuery({ q: v.trim() || null }), 200); return () => clearTimeout(tm); }, [v]);
  const ready = rules && policy;
  return (
    <div className="wrap page cr pol">
      <div className="page-head"><h1>{t('Rules documents')}</h1><Link className="btn small" to="/rules/full"><Icon name="list" size={14} />{t('Hyperlinked rules (one page)')}</Link></div>
      <p className="muted cr-notice">
        <Icon name="info" size={14} /> {t('Copies of the rules and tournament documents Wizards of the Coast publishes, for reading, searching and linking.')}
        {t('If anything here differs, the official documents')} (<a href={OFFICIAL} target="_blank" rel="noopener">{t('rules')}</a>, <a href="https://wpn.wizards.com/en/rules-documents" target="_blank" rel="noopener">{t('tournament documents')}</a>) {t('are correct.')}
      </p>
      <div className="docs-bar">
        <label className="docs-pick"><span className="sr-only">{t('Document')}</span>
          <select value={pick} onChange={e => setQuery({ doc: e.target.value || null })}>
            {DOCS.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="cr-search">
          <Icon name="search" />
          <input type="search" value={v} autoFocus aria-label={pick ? t('Search {doc}', { doc: docName(pick) }) : t('Search all the documents')} onChange={e => setV(e.target.value)}
            placeholder={pick === 'cr' ? t('Search, or type a rule number like 702.19') : pick ? (pick === 'jar' ? t('Search, or type a section like missed trigger') : t('Search, or type a section like {section}', { section: pick.toUpperCase() + ' 2.1' })) : t('Search everything, or type 702.19, MTR 4.2 or IPG 2.1')} />
        </label>
      </div>
      {!ready ? <Spinner label={t('Loading the documents…')} /> : q ? <Results rules={rules} policy={policy} q={q} pick={pick} /> : <Contents rules={rules} policy={policy} pick={pick} />}
    </div>
  );
}

function Results({ rules, policy, q, pick }: { rules: RulesDoc | Error; policy: PolicyData | Error; q: string; pick: DocPick }) {
  const groups = useMemo(() => {
    const out: { id: DocPick; hits: { to: string; title: string; text?: string }[] }[] = [];
    if ((!pick || pick === 'cr') && !(rules instanceof Error) && !rules.unavailable) {
      out.push({ id: 'cr', hits: searchRules(rules, q).map(h => h.kind === 'term' ? { to: `/rules/glossary#${termId(h.term)}`, title: t('{term} (glossary)', { term: h.term }), text: h.text }
        : h.kind === 'chapter' ? { to: `/rules/${h.n}`, title: `${h.n}. ${h.text}` } : { to: `/rules/${h.n}`, title: h.n, text: h.text }) });
    }
    if (pick !== 'cr' && !(policy instanceof Error)) {
      const hits = searchPolicy(policy, q, pick as PolicyDocId | '', 200);
      for (const id of ['jar', 'mtr', 'ipg'] as PolicyDocId[]) {
        if (pick && pick !== id) continue;
        out.push({ id, hits: hits.filter(h => h.doc === id).map(h => ({ to: sectionUrl(id, h.n), title: `${/^\d/.test(h.n) ? h.n + ' ' : /^[A-Z]$/.test(h.n) ? t('Appendix {n}: ', { n: h.n }) : ''}${h.title}`, text: h.text })) });
      }
    }
    return out.filter(g => g.hits.length);
  }, [rules, policy, q, pick]);
  if (!groups.length) return <p className="muted">{pick ? t('Nothing in the {doc} matches “{q}”. Try fewer words, or search all the documents.', { doc: docName(pick), q }) : t('Nothing matches “{q}”. Try fewer words.', { q })}</p>;
  const each = pick ? 60 : 8;
  return (
    <>{groups.map(g => (
      <section key={g.id} className="docs-group">
        <h2>{docName(g.id)} <span className="muted small">{g.hits.length >= 60 ? '60+' : g.hits.length}</span></h2>
        <ol className="cr-hits">{g.hits.slice(0, each).map((h, i) => (
          <li key={i}><Link to={h.to}><b>{h.title}</b></Link>{h.text && <p className="cr-snip">{snippet(h.text, q)}</p>}</li>
        ))}</ol>
        {!pick && g.hits.length > each && <Link className="btn small" to={`/rules?doc=${g.id}&q=${encodeURIComponent(q)}`}>{t('All {n} in the {doc}', { n: g.hits.length >= 60 ? '60+' : g.hits.length, doc: docName(g.id) })}</Link>}
      </section>
    ))}</>
  );
}

function Contents({ rules, policy, pick }: { rules: RulesDoc | Error; policy: PolicyData | Error; pick: DocPick }) {
  const shown = DOCS.filter(d => d.id && (!pick || d.id === pick));
  return (
    <div className="pol-docs">{shown.map(d => {
      const pdoc = d.id !== 'cr' && !(policy instanceof Error) ? policy.docs.find(x => x.id === d.id) : undefined;
      const failed = d.id === 'cr' ? rules instanceof Error || rules.unavailable : policy instanceof Error || !pdoc || pdoc.unavailable;
      const effective = d.id === 'cr' ? (rules instanceof Error ? '' : rules.effective) : pdoc?.effective;
      const short = d.id === 'cr' ? 'CR' : d.id.toUpperCase();
      return (
        <section key={d.id} className="t8-card">
          <h2>{d.id === 'cr' ? <Link to="/rules?doc=cr">{d.name}</Link> : <Link to={`/policy/${d.id}`}>{d.name}</Link>} <span className="muted small">{short}</span></h2>
          <p className="muted small">{d.blurb}{effective ? ' ' + t('Effective {date}.', { date: effective }) : ''}</p>
          {failed ? <a className="btn small" href={d.id === 'cr' ? OFFICIAL : 'https://wpn.wizards.com/en/rules-documents'} target="_blank" rel="noopener"><Icon name="external" size={14} />{t('Read it on the Wizards site')}</a>
            : d.id === 'cr' ? <CrContents doc={rules as RulesDoc} full={pick === 'cr'} />
            : <ul className="pol-toc">{pdoc!.sections.filter(s => pick || s.level === 1).map(s => (
                <li key={s.n} className={s.level === 2 ? 'sub' : ''}><Link to={sectionUrl(pdoc!.id, s.n)}>{/^\d/.test(s.n) ? `${s.n}. ` : /^[A-Z]$/.test(s.n) ? t('Appendix {n}: ', { n: s.n }) : ''}{s.title}</Link></li>
              ))}</ul>}
        </section>
      );
    })}</div>
  );
}

/** The CR's contents: its sections (each opening at its first chapter) and, for the CR on its own, every chapter. */
function CrContents({ doc, full }: { doc: RulesDoc; full: boolean }) {
  if (!full) return (
    <ul className="pol-toc">
      {doc.sections.map(([s, title]) => { const first = doc.chapters.find(c => c[0][0] === s); return <li key={s}><Link to={`/rules/${first?.[0] || s + '00'}`}>{s}. {title}</Link></li>; })}
      <li><Link to="/rules/glossary">{t('Glossary')}</Link></li>
    </ul>
  );
  return (
    <div className="cr-contents">
      <p><Link className="btn small" to="/rules/glossary">{t('Glossary')}</Link></p>
      {doc.sections.map(([s, title]) => (
        <div key={s}>
          <h3>{s}. {title}</h3>
          <ul>{doc.chapters.filter(c => c[0][0] === s).map(([n, title]) => <li key={n}><Link to={`/rules/${n}`}><span className="cr-num">{n}</span> {title}</Link></li>)}</ul>
        </div>
      ))}
    </div>
  );
}

const termId = (s: string) => 'g-' + s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function snippet(text: string, q: string) {
  const flat = text.replace(/\n/g, ' ');
  if (flat.length <= 220) return flat;
  const at = Math.max(0, flat.toLowerCase().indexOf(q.toLowerCase().split(/\s+/)[0]) - 60);
  return (at ? '…' : '') + flat.slice(at, at + 220).trim() + '…';
}

export function RulePage({ rule }: { rule: string }) {
  const ref = rule.toLowerCase().replace(/\.$/, '');
  return <Shell title={t('Rule {ref}', { ref })}>{doc => <Chapter doc={doc} ref_={ref} />}</Shell>;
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
  if (i < 0) return <Empty title={t('There’s no rule {rule}', { rule: ref_ })} icon="warn"><Link className="btn" to="/rules?doc=cr">{t('Contents')}</Link></Empty>;
  const prev = doc.chapters[i - 1], next = doc.chapters[i + 1];
  const section = doc.sections.find(s => s[0] === ch[0]);
  return (
    <>
      <nav className="cr-crumbs muted small"><Link to="/rules">{t('Rules documents')}</Link> › <Link to="/rules?doc=cr">{t('Comprehensive Rules')}</Link> › {section ? `${section[0]}. ${section[1]}` : ''}</nav>
      <div className="page-head"><h1>{ch}. {doc.chapters[i][1]}</h1></div>
      <Notice doc={doc} />
      {!found && <p className="cr-missing">{t('There’s no rule {rule} in the current rules. It may have been renumbered; here’s chapter {chapter}.', { rule: ref_, chapter: ch })}</p>}
      <div className="cr-rules">{rules.map(([n, text, ex]) => (
        <div key={n} id={'r-' + n} className={`cr-rule${/[a-z]$/.test(n) ? ' sub' : ''}${n === ref_ ? ' on' : ''}`}>
          <Link className="cr-num" to={`/rules/${n}`} aria-label={t('Link to rule {n}', { n })}>{n}</Link>
          <div>
            <p><RuleText text={text} /></p>
            {ex?.map((e, j) => <p key={j} className="cr-ex"><b>{t('Example:')}</b> <RuleText text={e} /></p>)}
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
  return <Shell title={t('Rules glossary')}>{doc => <Glossary doc={doc} />}</Shell>;
}

function Glossary({ doc }: { doc: RulesDoc }) {
  const [f, setF] = useState('');
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, []);
  const l = f.trim().toLowerCase();
  const terms = l ? doc.glossary.filter(([g]) => g.toLowerCase().includes(l)) : doc.glossary;
  return (
    <>
      <nav className="cr-crumbs muted small"><Link to="/rules">{t('Rules documents')}</Link> › <Link to="/rules?doc=cr">{t('Comprehensive Rules')}</Link> › {t('Glossary')}</nav>
      <div className="page-head"><h1>{t('Glossary')}</h1></div>
      <Notice doc={doc} />
      <label className="cr-search"><Icon name="search" /><input type="search" value={f} placeholder={t('Filter terms')} aria-label={t('Filter glossary terms')} onChange={e => setF(e.target.value)} /></label>
      <dl className="cr-gloss">{terms.map(([term, d]) => (
        <div key={term} id={termId(term)} className={location.hash === '#' + termId(term) ? 'on' : ''}><dt>{term}</dt><dd><RuleText text={d} /></dd></div>
      ))}</dl>
      {!terms.length && <p className="muted">{t('No term matches “{f}”.', { f })}</p>}
    </>
  );
}
