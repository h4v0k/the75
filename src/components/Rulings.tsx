// A card's official rulings, in a section that starts collapsed and loads them the first time it's opened.
import { useState } from 'react';
import { RulesText, Spinner } from './ui';
import { rulingsOf, type Ruling } from '../lib/data';
import { fmtDate } from '../lib/cards';
import { t } from '../lib/i18n';

export function Rulings({ oid }: { oid: string }) {
  const [list, setList] = useState<Ruling[] | null>(null);
  const [error, setError] = useState(false);
  const load = (open: boolean) => {
    if (!open || list) return;
    setError(false);
    rulingsOf(oid).then(setList, () => setError(true));
  };
  return (
    <details className="rulings" onToggle={e => load((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{t('Rulings')}{list ? ` (${list.length})` : ''}</summary>
      {error ? <p className="muted small">{t('Couldn’t load rulings. Close and open this again to retry.')}</p>
        : !list ? <Spinner label={t('Loading rulings…')} />
          : !list.length ? <p className="muted small">{t('No official rulings for this card.')}</p>
            : <ul>{list.map((r, i) => (
              <li key={i}><RulesText text={r[2]} /><span className="muted small">{fmtDate(r[0])} · {r[1] === 'w' ? 'Wizards of the Coast' : 'Scryfall'}</span></li>
            ))}</ul>}
    </details>
  );
}
