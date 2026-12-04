// The Standard rotation checkbox, shared by deck pages and tournament lists. One remembered setting: ticking it on any
// Standard list turns the ↻ Rotating tags on for every Standard list in this browser.
import { useEffect, useState } from 'react';
import { pref, setPref, useDb } from '../../state';
import { printingsFor } from '../../lib/data';
import { sum } from '../../lib/cards';
import { NEXT_ROTATION, rotatingNames, rotationDateLabel, rotationUpcoming } from '../../lib/rotation';
import type { Line } from '../../lib/types';
import { t, tn } from '../../lib/i18n';

export type RotationState = { on: boolean; show: boolean; setShow: (v: boolean) => void; rotating: Set<string>; qty: number; date: string };

/** Which of these lines rotate out, when the format is Standard, the rotation is still ahead and the checkbox is on. */
export function useRotation(format: string | undefined, lines: Line[], ready: boolean): RotationState {
  const { db } = useDb();
  const on = format === 'standard' && rotationUpcoming();
  const [show, setShowState] = useState(pref<string>('rotation', '') === '1');
  const [rotating, setRotating] = useState<Set<string>>(new Set());
  const sig = ready ? [...new Set(lines.map(l => l.card?.i || ''))].sort().join('|') : '';
  useEffect(() => {
    if (!db || !on || !show || !sig) { setRotating(new Set()); return; }
    let live = true;
    const oids = [...new Set(lines.map(l => l.card?.i).filter((x): x is string => !!x))];
    printingsFor(oids).then(m => live && setRotating(rotatingNames(lines, m, db.sets)), () => {});
    return () => { live = false; };
  }, [db, on, show, sig]);
  const setShow = (v: boolean) => { setShowState(v); setPref('rotation', v ? '1' : ''); };
  const qty = sum(lines.filter(l => (l.b === 'main' || l.b === 'side') && rotating.has(l.card?.n || l.n)), l => l.q);
  return { on, show, setShow, rotating, qty, date: rotationDateLabel() };
}

/** The checkbox and its one-line summary. Renders nothing outside Standard or after the rotation. */
export function RotationBar({ r }: { r: RotationState }) {
  if (!r.on) return null;
  return (
    <div className="rotation-bar">
      <label className="check-row" title={t('Leaving: {sets}', { sets: NEXT_ROTATION.leaving.join(', ') })}><input type="checkbox" checked={r.show} onChange={e => r.setShow(e.target.checked)} />{t('Show cards rotating out on {date}', { date: r.date })}</label>
      {r.show && r.rotating.size === 0 && <span className="muted">{t('Nothing here rotates. Still legal after rotation.')}</span>}
      {r.show && r.rotating.size > 0 && r.qty === 0 && <span className="muted">{t('Only cards in Considering rotate.')}</span>}
      {r.show && r.qty > 0 && <span className="muted"><span className="rotating rot-key" aria-hidden="true"><span>↻</span></span> {tn(r.qty, '{n} card in the 75 leaves Standard when {set} prereleases.', '{n} cards in the 75 leave Standard when {set} prereleases.', { set: NEXT_ROTATION.newSet })}</span>}
    </div>
  );
}
