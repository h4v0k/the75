export function toHira(s: string): string;
export function fold(s: string): string;
export function readingForms(r: string): string[];
export function readingMatcher(query: string, kanji: Record<string, string[]> | null | undefined): (foldedReading: string) => boolean;
export function readingMatch(query: string, reading: string, kanji: Record<string, string[]> | null | undefined): boolean;
export function wantsReading(query: string): boolean;
