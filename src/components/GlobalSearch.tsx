// Top bar search: jump straight to a card, or press Enter to see every match.
import { CardPicker } from './CardPicker';
import { navigate } from '../router';

export function GlobalSearch() {
  return (
    <div className="global-search">
      <CardPicker compact placeholder="Search cards" label="Search cards" showLegalToggle={false} legalOnly={false}
        onPick={c => navigate(`/cards/${c.i}`)} />
    </div>
  );
}
