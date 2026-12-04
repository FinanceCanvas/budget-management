// Every 20 minutes: save a permanent copy of any invoice file the dashboard has sent a fresh link for.
// The links from Spendesk only last about 3 hours, so the copy is taken while the link still works.
import { storeAll } from '../../lib/core.mjs';
import { copyPdf } from './api.mjs';

export const config = { schedule: '*/20 * * * *' };

export default async () => {
  const all = await storeAll(); let n = 0;
  for (const [k, it] of Object.entries(all)) { if (!k.startsWith('i:') || !it || !it.pdf || !it.pdf.url) continue; try { if (await copyPdf(it.id || k.slice(2), it)) n++; } catch (e) { console.warn('copy failed', k, e.message); } }
  console.log(`invoice files checked, ${n} available`);
};
