/** Called by Vercel on a schedule (vercel.json). Says only whether the cloud sync database is awake. */
import { askDatabase, patiently } from '../scripts/keep-awake.mjs';

export async function GET() {
  try { await patiently(() => askDatabase(), 2_000); return Response.json({ database: 'awake' }, { headers: { 'cache-control': 'no-store' } }); }
  catch (error) { console.error(error instanceof Error ? error.message : 'No answer from the database.'); return Response.json({ database: 'no answer' }, { status: 503, headers: { 'cache-control': 'no-store' } }); }
}
