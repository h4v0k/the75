export function slugify(s: string | null | undefined): string;
export function cardSlugs(cards: { i: string; n: string }[]): Map<string, string>;
export const UUID_RE: RegExp;
export function archetypeSlug(id: number | string | null | undefined, name?: string | null, format?: string | null): string;
export function archetypePath(id: number | string | null | undefined, name?: string | null, format?: string | null): string;
