import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { askDatabase, askSite, database, patiently } from '../scripts/keep-awake.mjs';

const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('keeping the cloud sync database awake', () => {
  it('uses the same public project as the app', async () => {
    const env = await readFile('.env.production', 'utf8'); expect(env).toContain(`VITE_SUPABASE_URL=${database.url}`); expect(env).toContain(`VITE_SUPABASE_PUBLISHABLE_KEY=${database.key}`); expect(database.key).toMatch(/^sb_publishable_/);
  });
  it('accepts only the refusal that comes from the database itself', async () => {
    await expect(askDatabase(answer(401, { code: '42501', message: 'permission denied for table docflow_preferences' }))).resolves.toBe('awake');
    await expect(askDatabase(answer(540, { message: 'project paused' }))).rejects.toThrow('Resume project');
    await expect(askDatabase(answer(401, { message: 'Invalid API key' }))).rejects.toThrow('HTTP 401');
    await expect(askDatabase(answer(200, []))).rejects.toThrow('access rules');
  });
  it('notices a site that does not answer, but forgives a short hiccup', async () => {
    await expect(askSite('https://example.org/', answer(200, { format: 'docflow-release' }))).resolves.toBe('awake'); await expect(askSite('https://example.org/', answer(404, {}))).rejects.toThrow('HTTP 404');
    let calls = 0; await expect(patiently(async () => { if (++calls < 3) throw Error('hiccup'); return 'awake'; }, 1)).resolves.toBe('awake'); await expect(patiently(async () => { throw Error('gone'); }, 1)).rejects.toThrow('gone');
  });
  it('is called by Vercel several times a day, without a redirect that a scheduled call would not follow', async () => {
    const { schedules, trailingSlash } = JSON.parse(await readFile('vercel.json', 'utf8')) as { schedules: Record<string, { path: string; schedule: string; requestMethod: string }>; trailingSlash: boolean }; const call = schedules['keep-awake']!;
    expect(call.path.endsWith('/')).toBe(trailingSlash); expect(call.requestMethod).toBe('GET'); expect(call.schedule).toMatch(/^\d+ \d+(,\d+){2,} \* \* \*$/);
  });
});
