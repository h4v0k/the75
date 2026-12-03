export const CHECKED: string;
export const ROTATION_DATE: string;
export const EVENTS: Record<string, unknown>[];
export function groupOf(kind: string): string;
export function toIcs(list: Record<string, unknown>[], now?: Date): string;
export function feedEvents(params: URLSearchParams, today?: string): Record<string, unknown>[];
