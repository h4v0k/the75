export function toHira(s: string): string;
export function readingForms(r: string): string[];
export function readingMatch(query: string, reading: string, kanji: Record<string, string[]> | null | undefined): boolean;
