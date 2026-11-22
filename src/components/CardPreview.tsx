// Read-only card popup for places that list cards without editing them (meta archetypes, tournament lists).
// Hover previews only work with a mouse; this opens on a tap or click, so phones get the card too.
// Call openCardPreview() from anywhere; <CardPreviewHost /> (mounted once in App) shows it.
import { useEffect, useState } from 'react';
import { CardImg, Icon, Mana, Modal, RulesText } from './ui';
import { Link } from '../router';
import { Rulings } from './Rulings';
import { cardPath, cardText, displayPid } from '../lib/data';
import type { Card, CardText } from '../lib/types';
import { t } from '../lib/i18n';

type Preview = { name: string; card?: Card; pid?: string; hasBack?: boolean };
let show: (p: Preview | null) => void = () => {};
export const openCardPreview = (p: Preview) => show(p);

export function CardPreviewHost() {
  const [p, setP] = useState<Preview | null>(null);
  useEffect(() => { show = setP; return () => { show = () => {}; }; }, []);
  if (!p) return null;
  return <CardPreviewModal key={p.pid || p.name} p={p} onClose={() => setP(null)} />;
}

function CardPreviewModal({ p, onClose }: { p: Preview; onClose: () => void }) {
  const c = p.card;
  const [tx, setTx] = useState<CardText | undefined>();
  const [back, setBack] = useState(false);
  useEffect(() => { if (c) cardText(c.i).then(setTx).catch(() => {}); }, [c?.i]);
  return (
    <Modal title={c?.n || p.name} onClose={onClose} wide>
      <div className="card-modal card-preview">
        <div className="card-modal-art">
          <CardImg pid={p.pid || (c && displayPid(c))} alt={c?.n || p.name} size="normal" back={back} />
          {p.hasBack && <button className="btn small" onClick={() => setBack(b => !b)}><Icon name="refresh" />{back ? t('Show front') : t('Show back')}</button>}
        </div>
        <div className="card-modal-info">
          {c && <div className="face-line"><span className="face-type">{c.t}</span><Mana cost={c.m} /></div>}
          {tx?.faces ? tx.faces.map((fc, i) => <div key={i} className="card-face"><b>{fc.n}</b> <Mana cost={fc.m} size={13} /><RulesText text={fc.x} /></div>) : <RulesText text={tx?.x} />}
          {c && <Rulings oid={c.i} />}
          {c && <div className="row-gap wrap-row"><Link className="btn primary" to={cardPath(c)} onClick={onClose}>{t('Card page')}</Link></div>}
        </div>
      </div>
    </Modal>
  );
}
