import { Link } from '../router';
import { Avatar, Icon, Mana } from './ui';
import { ago, money } from '../lib/cards';
import { imgUrl } from '../lib/data';
import { FORMAT_LABEL, type DeckRow } from '../lib/types';
import { t } from '../lib/i18n';

export const ColorPips = ({ colors }: { colors: string }) => colors ? <Mana cost={colors.split('').map(c => `{${c}}`).join('')} size={14} /> : null;

export function DeckTile({ d, showAuthor = true, illegal }: { d: DeckRow; showAuthor?: boolean; illegal?: string[] }) {
  const cover = imgUrl(d.cover, 'art_crop');
  return (
    <Link to={`/decks/${d.id}`} className="deck-tile">
      <div className="deck-tile-art" style={cover ? { backgroundImage: `url("${cover}")` } : undefined}>
        <span className={`fmt-badge ${d.format}`}>{FORMAT_LABEL[d.format]}</span>
        {!d.is_public && <span className="fmt-badge private" title={t('Only its owner can see this deck')}>{t('Private')}</span>}
        {d.featured && <span className="fmt-badge featured"><Icon name="star" size={11} /> {t('Featured')}</span>}
        {illegal && illegal.length > 0 && <span className="fmt-badge illegal" title={t('Not legal anymore: {cards}', { cards: illegal.join(', ') })}>{t('Not legal')}</span>}
      </div>
      <div className="deck-tile-body">
        <div className="deck-tile-name"><span>{d.name}</span><ColorPips colors={d.colors} /></div>
        <div className="deck-tile-meta">
          {showAuthor && d.owner_profile && <span className="author"><Avatar pid={d.owner_profile.avatar} name={d.owner_profile.username} size={18} />{d.owner_profile.username}</span>}
          <span className="muted">{ago(d.updated_at)}</span>
        </div>
        <div className="deck-tile-stats">
          <span title={t('Likes')}><Icon name="heart" size={13} />{d.like_count}</span>
          <span title={t('Views')}><Icon name="eye" size={13} />{d.view_count}</span>
          <span className="price" title={t('TCGplayer market price for the 75')}>{money(d.price)}</span>
        </div>
      </div>
    </Link>
  );
}

export function DeckGrid({ decks, showAuthor = true, illegal }: { decks: DeckRow[]; showAuthor?: boolean; illegal?: (d: DeckRow) => string[] }) {
  return <div className="deck-grid">{decks.map(d => <DeckTile key={d.id} d={d} showAuthor={showAuthor} illegal={illegal?.(d)} />)}</div>;
}
