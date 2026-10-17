// Web worker: works out cast odds (lib/castodds.ts) off the main thread, one question per message.
import { runOdds, type OddsQuery } from '../lib/castodds';
import type { GCard } from '../lib/castsim';

type Msg = { id: number; cards: GCard[]; query: OddsQuery; budget: number; samples: number };
self.onmessage = (e: MessageEvent<Msg>) => {
  const { id, cards, query, budget, samples } = e.data;
  try { (self as unknown as Worker).postMessage({ id, ...runOdds(cards, query, budget, samples) }); }
  catch (err) { (self as unknown as Worker).postMessage({ id, error: String(err) }); }
};
