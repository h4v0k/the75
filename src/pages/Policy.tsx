// /policy: the tournament policy documents (Judging at Regular REL, the Tournament Rules and the Infraction Procedure
// Guide), hosted from stored copies of Wizards' PDFs (scripts/policy.mjs). /policy shows the documents and search,
// /policy/<doc> a whole document, /policy/<doc>/<section> the same document scrolled to that section.
// Not linked from the menu or indexed yet: judges reviewing the policy test set open these links.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, setQuery, useRoute } from '../router';
import { Empty, ErrorBox, Icon, Segmented, Spinner } from '../components/ui';
import { loadPolicy, type PolicyBlock, type PolicyData, type PolicyDoc, type PolicyDocId } from '../lib/data';
import { linkPolicy, searchPolicy, sectionUrl } from '../lib/policy';

const OFFICIAL = 'https://wpn.wizards.com/en/rules-documents';
const BLURB: Record<PolicyDocId, string> = {
  jar: 'How judges handle mistakes and problem behavior at Regular REL: Friday Night Magic, prereleases and most store events.',
  mtr: 'The rules for running and playing in any sanctioned tournament: communication, shortcuts, deck rules and formats.',
  ipg: 'Infractions and penalties at Competitive and Professional REL.',
};

function usePolicy(title: string) {
  const [data, setData] = useState<PolicyData | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => { loadPolicy().then(setData, setError); }, []);
  useEffect(() => {
    document.title = `${title} · the75`;
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, [title]);
  return { data, error };
}

/** Policy text with section, infraction and rule references turned into links. */
export function PolicyText({ text, data, doc }: { text: string; data: PolicyData | null; doc: PolicyDocId }) {
  return <>{linkPolicy(text, data, doc).map((p, i) => typeof p === 'string' ? <Fragment key={i}>{p}</Fragment> : <Link key={i} to={p.to}>{p.text}</Link>)}</>;
}

function Notice({ doc }: { doc: PolicyDoc }) {
  return (
    <p className="muted cr-notice">
      <Icon name="info" size={14} /> {doc.effective ? <>{doc.short} effective {doc.effective}. </> : null}
      This is a copy of the document Wizards of the Coast publishes, for reading and linking. If anything here differs, <a href={doc.source || OFFICIAL} target="_blank" rel="noopener">the official PDF</a> is correct.
    </p>
  );
}

function Shell({ title, children }: { title: string; children: (data: PolicyData) => ReactNode }) {
  const { data, error } = usePolicy(title);
  if (error) return <div className="wrap page"><ErrorBox error={error} /></div>;
  if (!data) return <Spinner label="Loading the documents…" />;
  return <div className="wrap page cr pol">{children(data)}</div>;
}

export function PolicyPage() {
  const { query } = useRoute();
  return <Shell title="Tournament policy">{data => <Home data={data} q={query.get('q') || ''} only={(query.get('doc') || '') as PolicyDocId | ''} />}</Shell>;
}

function Home({ data, q, only }: { data: PolicyData; q: string; only: PolicyDocId | '' }) {
  const [v, setV] = useState(q);
  useEffect(() => setV(q), [q]);
  useEffect(() => { if (v === q) return; const t = setTimeout(() => setQuery({ q: v.trim() || null }), 200); return () => clearTimeout(t); }, [v]);
  const hits = useMemo(() => searchPolicy(data, q, only), [data, q, only]);
  const byId = (id: PolicyDocId) => data.docs.find(d => d.id === id)!;
  return (
    <>
      <div className="page-head"><h1>Tournament policy</h1></div>
      <p className="muted cr-notice">
        <Icon name="info" size={14} /> Copies of the tournament documents Wizards of the Coast publishes, for reading, searching and linking.
        If anything here differs, <a href={data.index || OFFICIAL} target="_blank" rel="noopener">the official documents</a> are correct.
      </p>
      <label className="cr-search">
        <Icon name="search" />
        <input type="search" value={v} autoFocus placeholder="Search, or type a section like MTR 4.2 or IPG 2.1" aria-label="Search the tournament documents" onChange={e => setV(e.target.value)} />
      </label>
      <div className="pol-filter">
        <Segmented<PolicyDocId | ''> label="Search in" value={only} onChange={x => setQuery({ doc: x || null })}
          options={[{ value: '', label: 'All' }, ...data.docs.map(d => ({ value: d.id, label: d.short }))]} />
      </div>
      {q ? (
        hits.length ? (
          <ol className="cr-hits">{hits.map((h, i) => (
            <li key={i}>
              <Link to={sectionUrl(h.doc, h.n)}><b>{byId(h.doc).short} {/^\d|^[A-Z]$/.test(h.n) ? h.n + ' ' : ''}{h.title}</b></Link>
              <p className="cr-snip">{snippet(h.text, q)}</p>
            </li>
          ))}</ol>
        ) : <p className="muted">Nothing matches “{q}”. Try fewer words.</p>
      ) : (
        <div className="pol-docs">{data.docs.map(d => (
          <section key={d.id} className="t8-card">
            <h2>{d.unavailable ? d.title : <Link to={`/policy/${d.id}`}>{d.title}</Link>} <span className="muted small">{d.short}</span></h2>
            <p className="muted small">{BLURB[d.id]}{d.effective ? ` Effective ${d.effective}.` : ''}</p>
            {d.unavailable ? <a className="btn small" href={d.source} target="_blank" rel="noopener"><Icon name="external" size={14} />Read it on the Wizards site</a> : (
              <ul className="pol-toc">{d.sections.filter(s => s.level === 1).map(s => (
                <li key={s.n}><Link to={sectionUrl(d.id, s.n)}>{label(d, s.n)}{s.title}</Link></li>
              ))}</ul>
            )}
          </section>
        ))}</div>
      )}
    </>
  );
}

const label = (d: PolicyDoc, n: string) => (/^\d/.test(n) ? `${n}. ` : /^[A-Z]$/.test(n) ? `Appendix ${n}: ` : '');

function snippet(text: string, q: string) {
  const flat = text.replace(/\n/g, ' ');
  if (flat.length <= 220) return flat;
  const at = Math.max(0, flat.toLowerCase().indexOf(q.toLowerCase().split(/\s+/)[0]) - 60);
  return (at ? '…' : '') + flat.slice(at, at + 220).trim() + '…';
}

export function PolicyDocPage({ doc, section }: { doc: string; section?: string }) {
  const id = doc.toLowerCase() as PolicyDocId;
  return <Shell title={section ? `${id.toUpperCase()} ${section}` : id.toUpperCase()}>{data => <Document data={data} id={id} n={section || ''} />}</Shell>;
}

function Document({ data, id, n }: { data: PolicyData; id: PolicyDocId; n: string }) {
  const doc = data.docs.find(d => d.id === id);
  const want = doc?.sections.find(s => s.n.toLowerCase() === n.toLowerCase())?.n || n;
  const found = !n || !!doc?.sections.some(s => s.n === want);
  useEffect(() => {
    if (!n) { window.scrollTo(0, 0); return; }
    document.getElementById('s-' + want)?.scrollIntoView({ block: 'start' });
  }, [want, doc]);
  if (!doc) return <Empty title="There’s no such document" icon="warn"><Link className="btn" to="/policy">Tournament policy</Link></Empty>;
  if (doc.unavailable) return (
    <Empty title={`The ${doc.short} isn’t available here right now`} icon="warn">
      <a className="btn" href={doc.source} target="_blank" rel="noopener"><Icon name="external" />Read it on the Wizards site</a>
    </Empty>
  );
  return (
    <>
      <nav className="cr-crumbs muted small"><Link to="/policy">Tournament policy</Link> › {doc.short}</nav>
      <div className="page-head"><h1>{doc.title}</h1></div>
      <Notice doc={doc} />
      {!found && <p className="cr-missing">There’s no section {n} in the current {doc.short}. It may have been renumbered.</p>}
      <details className="pol-contents" open={!n}>
        <summary>Contents</summary>
        <ul className="pol-toc">{doc.sections.map(s => (
          <li key={s.n} className={s.level === 2 ? 'sub' : ''}><Link to={sectionUrl(doc.id, s.n)}>{label(doc, s.n)}{s.title}</Link></li>
        ))}</ul>
      </details>
      <div className="pol-body">{doc.sections.map(s => {
        const H = s.level === 1 ? 'h2' : 'h3';
        return (
          <section key={s.n} id={'s-' + s.n} className={`pol-sec${s.n === want ? ' on' : ''}`}>
            <H><Link to={sectionUrl(doc.id, s.n)} className="pol-anchor" aria-label={`Link to ${doc.short} ${s.n}`}>{label(doc, s.n)}{s.title}</Link>
              {s.penalty ? <span className="pol-penalty">{s.penalty}</span> : null}</H>
            <Blocks blocks={s.blocks} data={data} doc={doc.id} />
          </section>
        );
      })}</div>
    </>
  );
}

/**
 * A table from the PDF, columns separated by wide gaps. A simple table (every row has the same number of columns)
 * is shown as a table so it wraps on phones; one with cells spanning lines is kept exactly as laid out.
 */
function Table({ text }: { text: string }) {
  const rows = text.split('\n').map(l => l.trim()).filter(Boolean).map(l => l.split(/\s{3,}/));
  if (rows[0].length < 2 || rows.some(r => r.length !== rows[0].length)) return <pre className="pol-pre">{text}</pre>;
  return <div className="pol-table"><table><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>;
}

function Blocks({ blocks, data, doc }: { blocks: PolicyBlock[]; data: PolicyData; doc: PolicyDocId }) {
  const out: ReactNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const [k, t] = blocks[i];
    if (k === 'li') {
      const items: string[] = [];
      while (i < blocks.length && blocks[i][0] === 'li') items.push(blocks[i++][1]);
      i--;
      const lettered = items.every(x => /^([A-Z]|\d{1,2})\. /.test(x));
      out.push(lettered
        ? <ol key={i} className="pol-ol">{items.map((x, j) => <li key={j}><b>{x.match(/^\S+/)![0]}</b> <PolicyText text={x.replace(/^\S+\s/, '')} data={data} doc={doc} /></li>)}</ol>
        : <ul key={i}>{items.map((x, j) => <li key={j}><PolicyText text={x} data={data} doc={doc} /></li>)}</ul>);
    } else if (k === 'h') out.push(<h4 key={i}>{t}</h4>);
    else if (k === 'pre') out.push(<Table key={i} text={t} />);
    else out.push(<p key={i}><PolicyText text={t} data={data} doc={doc} /></p>);
  }
  return <>{out}</>;
}
