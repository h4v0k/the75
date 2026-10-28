// A card's keywords, each linked to its rule in the hosted Comprehensive Rules (/rules).
import { useEffect, useState } from 'react';
import { Link } from '../router';
import { loadRuleKeywords } from '../lib/data';
import { t } from '../lib/i18n';

export function RuleKeywords({ kw }: { kw?: string[] }) {
  const [index, setIndex] = useState<Record<string, string>>({});
  useEffect(() => { if (kw?.length) loadRuleKeywords().then(setIndex); }, [kw?.join()]);
  const linked = (kw || []).map(k => [k, index[k.toLowerCase()]] as const).filter(([, n]) => n);
  if (!linked.length) return null;
  return (
    <p className="rule-kws small"><span className="muted">{t('Rules for')} </span>
      {linked.map(([k, n], i) => <span key={k}>{i > 0 && ', '}<Link to={`/rules/${n}`}>{k} <span className="muted">({n})</span></Link></span>)}
    </p>
  );
}
