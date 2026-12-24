export const database: { url: string; key: string };
export const sites: string[];
export function askDatabase(fetcher?: typeof fetch): Promise<string>;
export function askSite(address: string, fetcher?: typeof fetch): Promise<string>;
export function patiently<T>(work: () => Promise<T>, wait?: number): Promise<T>;
