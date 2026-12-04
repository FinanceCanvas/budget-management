// Everything the page asks for goes through /api/…
import { getStore } from '@netlify/blobs';
import { storeAll, storeGet, storeSet, key, makeSession, readSession, checkPassword, canDecide, json } from '../../lib/core.mjs';

export const config = { path: '/api/*' };

const DECISIONS = ['', 'approved', 'query'];
const now = () => new Date().toISOString();
const clean = (s, n) => String(s || '').replace(/\s+$/g, '').slice(0, n);
const pdfStore = () => getStore({ name: 'pdfs', consistency: 'strong' });
const seenStore = () => getStore({ name: 'seen', consistency: 'strong' });

// a copy of the invoice file, kept here for good: taken from the download link the dashboard sends (valid about 3 hours)
export async function copyPdf(id, item) {
  const s = pdfStore(); const have = await s.getMetadata(id); if (have) return true;
  const url = item && item.pdf && item.pdf.url; if (!url || !/^https:\/\//.test(url)) return false;
  const r = await fetch(url); if (!r.ok) return false;
  const buf = await r.arrayBuffer(); if (!buf.byteLength) return false;
  await s.set(id, buf, { metadata: { name: String((item.pdf && item.pdf.name) || `invoice-${item.invoiceNo || id}.pdf`).replace(/[^\w.\- ]+/g, '_'), type: r.headers.get('content-type') || 'application/pdf', at: now() } });
  return true;
}

export default async (req) => {
  const url = new URL(req.url); const path = url.pathname.replace(/^\/api\/?/, ''); const method = req.method;
  try {
    // ---- signing in and out ----
    if (path === 'login' && method === 'POST') {
      const b = await req.json().catch(() => ({})); const p = checkPassword(b.email, b.password);
      if (!p) return json({ error: 'That email and password don’t match.' }, 401);
      return json({ ok: true }, 200, { 'Set-Cookie': `bm_s=${makeSession(String(p.email).toLowerCase())}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${14 * 86400}` });
    }
    if (path === 'logout') return json({ ok: true }, 200, { 'Set-Cookie': 'bm_s=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });

    const me = readSession(req); if (!me) return json({ error: 'Please sign in.' }, 401);

    // ---- everything for the page ----
    if (path === 'data' && method === 'GET') {
      const all = await storeAll(); const cfg = all.cfg || {};
      const seen = (await seenStore().get(me.email, { type: 'json' })) || {};
      const pdfs = new Set(); try { const { blobs } = await pdfStore().list(); for (const b of blobs) pdfs.add(b.key); } catch {}
      const items = Object.entries(all).filter(([k]) => k.startsWith('i:')).map(([k, it]) => {
        const id = it && it.id ? it.id : k.slice(2); const dec = all[key('d', id)] || {}; const comments = Array.isArray(all[key('c', id)]) ? all[key('c', id)] : [];
        const live = comments.filter(c => !c.deleted); const unread = live.filter(c => c.email !== me.email && String(c.at) > String(seen[id] || '')).length;
        return { ...it, id, pdf: undefined, hasPdf: pdfs.has(id) || !!(it.pdf && it.pdf.url), dec, comments: live, unread };
      });
      const budgets = {}; for (const [k, v] of Object.entries(all)) if (/^b:\d+$/.test(k) && v) budgets[k.slice(2)] = v; // the drawdown budget per batch, sent by the dashboard
      return json({ me: { name: me.name, email: me.email, canDecide: canDecide(me, cfg) }, cfg: { project: cfg.project || null, delegation: cfg.delegation || null, approverName: cfg.approverName || '' }, items, budgets, at: now() });
    }

    const b = method === 'POST' ? await req.json().catch(() => ({})) : {}; const id = clean(b.id, 60);

    // ---- a decision: Approved locks it, Query keeps it open with the query typed under it ----
    if ((path === 'decide' || path === 'unlock' || path === 'query') && method === 'POST') {
      const cfg = (await storeGet('cfg')) || {}; if (!canDecide(me, cfg)) return json({ error: 'Only the approver can do this.' }, 403);
      if (!id || !(await storeGet(key('i', id)))) return json({ error: 'That invoice isn’t in the drawdown any more.' }, 404);
      const d = (await storeGet(key('d', id))) || {}; const h = Array.isArray(d.history) ? d.history : []; const at = now();
      if (path === 'unlock') { if (!d.locked) return json({ ok: true }); Object.assign(d, { locked: false, unlockedAt: at, unlockedName: me.name }); h.push({ at, name: me.name, what: 'Unlocked' }); }
      else if (path === 'query') { if (d.decision !== 'query') return json({ error: 'Choose Query first.' }, 409); d.query = clean(b.query, 1000); h.push({ at, name: me.name, what: `Query: ${d.query}` }); }
      else { const v = String(b.decision || ''); if (!DECISIONS.includes(v)) return json({ error: 'Unknown decision.' }, 400); if (d.locked) return json({ error: 'This decision is locked. Unlock it first.' }, 409);
        Object.assign(d, { decision: v, decidedAt: v ? at : '', decidedBy: v ? me.email : '', decidedName: v ? me.name : '', locked: v === 'approved', query: v === 'query' ? clean(b.query || d.query, 1000) : '' });
        if (v === 'approved') Object.assign(d, { lockedAt: at, lockedName: me.name });
        h.push({ at, name: me.name, state: v, what: v === 'approved' ? 'Approved and locked' : v === 'query' ? 'Query' : 'Back to waiting' }); }
      d.history = h.slice(-80); d.updatedAt = at; await storeSet({ [key('d', id)]: d }); return json({ ok: true, dec: d });
    }

    // ---- comments ----
    if (path === 'comment' && method === 'POST') {
      const text = clean(b.text, 2000).trim(); if (!id || !text) return json({ error: 'Write a comment first.' }, 400);
      const list = (await storeGet(key('c', id))) || []; const c = { id: Math.random().toString(36).slice(2, 10), at: now(), name: me.name, email: me.email, text, from: 'approver' };
      const next = (Array.isArray(list) ? list : []).concat(c).slice(-60); await storeSet({ [key('c', id)]: next });
      const s = seenStore(); const seen = (await s.get(me.email, { type: 'json' })) || {}; seen[id] = c.at; await s.setJSON(me.email, seen);
      return json({ ok: true, comment: c });
    }
    // editing or deleting a comment: only its author. A deleted one is kept as a blank marker so the dashboard removes it too.
    if ((path === 'comment-edit' || path === 'comment-delete') && method === 'POST') {
      const list = (await storeGet(key('c', id))) || []; const c = Array.isArray(list) ? list.find(x => x.id === b.cid) : null;
      if (!c || c.deleted) return json({ error: 'That comment isn’t there any more.' }, 404); if (c.email !== me.email) return json({ error: 'You can only change your own comments.' }, 403);
      if (path === 'comment-edit') { const text = clean(b.text, 2000).trim(); if (!text) return json({ error: 'Write something, or delete the comment instead.' }, 400); c.text = text; c.editedAt = now(); }
      else { c.text = ''; c.deleted = true; c.deletedAt = now(); }
      await storeSet({ [key('c', id)]: list }); return json({ ok: true });
    }
    if (path === 'seen' && method === 'POST') { const s = seenStore(); const seen = (await s.get(me.email, { type: 'json' })) || {}; seen[id] = now(); await s.setJSON(me.email, seen); return json({ ok: true }); }

    // ---- the invoice file: preview, or download with ?dl=1 ----
    if (path.startsWith('pdf/') && method === 'GET') {
      const pid = decodeURIComponent(path.slice(4)); const s = pdfStore();
      if (!(await s.getMetadata(pid))) { const it = await storeGet(key('i', pid)); if (!it || !(await copyPdf(pid, it))) return new Response('This invoice file isn’t available yet. It arrives with the next update from Canvas.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
      const r = await s.getWithMetadata(pid, { type: 'arrayBuffer' }); const m = (r && r.metadata) || {};
      return new Response(r.data, { headers: { 'Content-Type': m.type || 'application/pdf', 'Content-Disposition': `${url.searchParams.get('dl') ? 'attachment' : 'inline'}; filename="${m.name || 'invoice.pdf'}"`, 'Cache-Control': 'private, max-age=300' } });
    }

    return json({ error: 'Not found' }, 404);
  } catch (e) { console.error(e); return json({ error: 'Something went wrong. Try again in a moment.', detail: String(e && e.message || e).slice(0, 200) }, 500); }
};
