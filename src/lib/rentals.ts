// MTGO card rental services, for the Export window's quick copy (and the desktop app's deck list). Each takes a pasted
// decklist; MTGO's own text format (main deck, a blank line, then the sideboard, front-face names) is the one every
// MTGO tool reads, so that is what gets copied.
export type Rental = { id: string; name: string; url: string };
export const RENTALS: Rental[] = [
  { id: 'manatraders', name: 'ManaTraders', url: 'https://www.manatraders.com/' },
  { id: 'cardhoarder', name: 'Cardhoarder', url: 'https://www.cardhoarder.com/' },
  { id: 'goatbots', name: 'GoatBots', url: 'https://www.goatbots.com/' },
];
