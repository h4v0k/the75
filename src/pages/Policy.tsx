// /policy/<doc>: a tournament policy document (Judging at Regular REL, the Tournament Rules or the Infraction Procedure
// Guide), hosted from stored copies of Wizards' PDFs (scripts/policy.mjs). /policy/<doc>/<section> is the same
// document scrolled to that section. The documents are listed and searched with the Comprehensive Rules at /rules.
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link } from '../router';
import { Empty, ErrorBox, Icon, Spinner } from '../components/ui';
import { loadPolicy, type PolicyBlock, type PolicyData, type PolicyDoc, type PolicyDocId } from '../lib/data';
import { linkPolicy, sectionUrl } from '../lib/policy';
import { t } from '../lib/i18n';

const OFFICIAL = 'https://wpn.wizards.com/en/rules-documents';
function usePolicy(title: string) {
  const [data, setData] = useState<PolicyData | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => { loadPolicy().then(setData, setError); }, []);
  useEffect(() => { document.title = `${title} · the75`; }, [title]);
  return { data, error };
}

/** Policy text with section, infraction and rule references turned into links. */
export function PolicyText({ text, data, doc }: { text: string; data: PolicyData | null; doc: PolicyDocId }) {
  return <>{linkPolicy(text, data, doc).map((p, i) => typeof p === 'string' ? <Fragment key={i}>{p}</Fragment> : <Link key={i} to={p.to}>{p.text}</Link>)}</>;
}

function Notice({ doc }: { doc: PolicyDoc }) {
  return (
    <p className="muted cr-notice">
      <Icon name="info" size={14} /> {doc.effective ? <>{t('{doc} effective {date}.', { doc: doc.short, date: doc.effective })} </> : null}
      {t('This is a copy of the document Wizards of the Coast publishes, for reading and linking.')} {t('If anything here differs,')} <a href={doc.source || OFFICIAL} target="_blank" rel="noopener">{t('the official PDF')}</a> {t('is correct.')}
    </p>
  );
}

function Shell({ title, children }: { title: string; children: (data: PolicyData) => ReactNode }) {
  const { data, error } = usePolicy(title);
  if (error) return <div className="wrap page"><ErrorBox error={error} /></div>;
  if (!data) return <Spinner label={t('Loading the documents…')} />;
  return <div className="wrap page cr pol">{children(data)}</div>;
}

const label = (d: PolicyDoc, n: string) => (/^\d/.test(n) ? `${n}. ` : /^[A-Z]$/.test(n) ? t('Appendix {n}: ', { n }) : '');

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
  if (!doc) return <Empty title={t('There’s no such document')} icon="warn"><Link className="btn" to="/rules">{t('Rules documents')}</Link></Empty>;
  if (doc.unavailable) return (
    <Empty title={t('The {doc} isn’t available here right now', { doc: doc.short })} icon="warn">
      <a className="btn" href={doc.source} target="_blank" rel="noopener"><Icon name="external" />{t('Read it on the Wizards site')}</a>
    </Empty>
  );
  return (
    <>
      <nav className="cr-crumbs muted small"><Link to="/rules">{t('Rules documents')}</Link> › {doc.short}</nav>
      <div className="page-head"><h1>{doc.title}</h1></div>
      <Notice doc={doc} />
      {!found && <p className="cr-missing">{t('There’s no section {n} in the current {doc}. It may have been renumbered.', { n, doc: doc.short })}</p>}
      <details className="pol-contents" open={!n}>
        <summary>{t('Contents')}</summary>
        <ul className="pol-toc">{doc.sections.map(s => (
          <li key={s.n} className={s.level === 2 ? 'sub' : ''}><Link to={sectionUrl(doc.id, s.n)}>{label(doc, s.n)}{s.title}</Link></li>
        ))}</ul>
      </details>
      <div className="pol-body">{doc.sections.map(s => {
        const H = s.level === 1 ? 'h2' : 'h3';
        return (
          <section key={s.n} id={'s-' + s.n} className={`pol-sec${s.n === want ? ' on' : ''}`}>
            <H><Link to={sectionUrl(doc.id, s.n)} className="pol-anchor" aria-label={t('Link to {doc} {n}', { doc: doc.short, n: s.n })}>{label(doc, s.n)}{s.title}</Link>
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
    const [k, txt] = blocks[i];
    if (k === 'li') {
      const items: string[] = [];
      while (i < blocks.length && blocks[i][0] === 'li') items.push(blocks[i++][1]);
      i--;
      const lettered = items.every(x => /^([A-Z]|\d{1,2})\. /.test(x));
      out.push(lettered
        ? <ol key={i} className="pol-ol">{items.map((x, j) => <li key={j}><b>{x.match(/^\S+/)![0]}</b> <PolicyText text={x.replace(/^\S+\s/, '')} data={data} doc={doc} /></li>)}</ol>
        : <ul key={i}>{items.map((x, j) => <li key={j}><PolicyText text={x} data={data} doc={doc} /></li>)}</ul>);
    } else if (k === 'h') out.push(<h4 key={i}>{txt}</h4>);
    else if (k === 'pre') out.push(<Table key={i} text={txt} />);
    else out.push(<p key={i}><PolicyText text={txt} data={data} doc={doc} /></p>);
  }
  return <>{out}</>;
}
