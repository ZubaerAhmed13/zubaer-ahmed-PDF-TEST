/**
 * Asks the cloud sync database a small question, so that it stays awake and we notice when it does not.
 * Free Supabase projects are paused after a week with too little database activity.
 * The question has a known answer: a visitor who is not signed in may not read the table. Only the database itself can say that,
 * so the answer proves that it is awake, and also that saved settings are still private. Nothing is read or written.
 */
import { pathToFileURL } from 'node:url';

/** Public values, the same as in .env.production. A test keeps them equal. */
export const database = { url: 'https://ruefkvkavvycposzahit.supabase.co', key: 'sb_publishable_d-Iw8Y3qnUW7U5GGLwiXqQ_EtAIhZhT' };
export const sites = ['https://docflow-pdf-tools.vercel.app/', 'https://zubaerahmed13.github.io/zubaer-ahmed-PDF-TEST/'];
const pause = ms => new Promise(done => setTimeout(done, ms));

export async function askDatabase(fetcher = fetch) {
  const response = await fetcher(`${database.url}/rest/v1/docflow_preferences?select=updated_at&limit=1`, { headers: { apikey: database.key }, cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  const text = await response.text(); let answer; try { answer = JSON.parse(text); } catch { answer = null; }
  if (answer?.code === '42501') return 'awake';
  if (response.ok) throw Error('The database answered, but it let a visitor read the settings table. Check the access rules in Supabase.');
  if (response.status === 540) throw Error('The database is paused. Open the project in Supabase and choose "Resume project".');
  throw Error(`The database did not answer as expected (HTTP ${response.status}).`);
}
export async function askSite(address, fetcher = fetch) {
  const response = await fetcher(new URL('release.json', address), { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  if (!response.ok || (await response.json()).format !== 'docflow-release') throw Error(`${address} did not answer as expected (HTTP ${response.status}).`);
  return 'awake';
}
/** A short hiccup is not a failure: three attempts before it counts. */
export async function patiently(work, wait = 15_000) {
  for (let attempt = 1; ; attempt++) try { return await work(); } catch (error) { if (attempt === 3) throw error; await pause(wait); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, work] of [['Cloud sync database', () => askDatabase()], ...sites.map(site => [site, () => askSite(site)])]) {
    try { console.log(`${name}: ${await patiently(work)}`); } catch (error) { console.error(`${name}: ${error instanceof Error ? error.message : 'no answer'}`); process.exitCode = 1; }
  }
}
