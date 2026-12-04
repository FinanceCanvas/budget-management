// Shared helpers for Yam's approval site.
// The data lives in Storage by Zapier (the "mailbox" shared with the Claude dashboard),
// invoice files and read receipts live in Netlify Blobs.
import crypto from 'node:crypto';

const STORE = 'https://store.zapier.com/api/records';

// ---------- the mailbox (Storage by Zapier) ----------
// Keys (32 characters at most):
//   cfg        settings sent by the dashboard: project, approvers, delegation
//   i:<id>     one invoice, sent by the dashboard
//   d:<id>     the approver's decision on it, written here
//   c:<id>     the comments on it, from both sides
const secret = () => { const s = process.env.STORE_SECRET; if (!s) throw new Error('STORE_SECRET is not set'); return s; };
const parse = v => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };

export async function storeAll() {
  const r = await fetch(STORE, { headers: { 'X-Secret': secret() } });
  if (!r.ok) throw new Error(`Mailbox read failed (${r.status})`);
  const all = await r.json(); const out = {};
  for (const [k, v] of Object.entries(all || {})) out[k] = parse(v);
  return out;
}
export async function storeGet(key) {
  const r = await fetch(`${STORE}?key=${encodeURIComponent(key)}`, { headers: { 'X-Secret': secret() } });
  if (!r.ok) throw new Error(`Mailbox read failed (${r.status})`);
  const j = await r.json(); return j ? parse(j[key]) : undefined;
}
export async function storeSet(values) {
  const body = {}; for (const [k, v] of Object.entries(values)) body[k] = typeof v === 'string' ? v : JSON.stringify(v);
  const r = await fetch(STORE, { method: 'POST', headers: { 'X-Secret': secret(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`Mailbox write failed (${r.status})`);
}
export const key = (p, id) => (p + ':' + id).slice(0, 32);

// ---------- people and sign-in ----------
// ACCESS is set in Netlify: a list of who may sign in, for example
// [{"email":"yam@hagag-gaya.com","name":"Yam","password":"…","role":"approver"}]
// role "approver" can approve, query and unlock; anything else is view and comment only.
export function people() { try { return JSON.parse(process.env.ACCESS || '[]'); } catch { return []; } }
const sk = () => { const s = process.env.SESSION_SECRET; if (!s || s.length < 16) throw new Error('SESSION_SECRET is not set'); return s; };
const b64 = s => Buffer.from(s).toString('base64url');
const sign = s => crypto.createHmac('sha256', sk()).update(s).digest('base64url');
export function makeSession(email) { const body = b64(JSON.stringify({ email, exp: Date.now() + 14 * 864e5 })); return `${body}.${sign(body)}`; }
export function readSession(req) {
  const c = (req.headers.get('cookie') || '').split(/;\s*/).find(x => x.startsWith('bm_s=')); if (!c) return null;
  const [body, sig] = c.slice(5).split('.'); if (!body || !sig) return null;
  const good = sign(body); if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  let s; try { s = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  if (!s || s.exp < Date.now()) return null;
  const p = people().find(x => String(x.email).toLowerCase() === String(s.email).toLowerCase()); return p ? { ...p, email: String(p.email).toLowerCase() } : null;
}
export function checkPassword(email, password) {
  const p = people().find(x => String(x.email).toLowerCase() === String(email || '').trim().toLowerCase()); if (!p || !p.password) return null;
  const a = Buffer.from(String(p.password)), b = Buffer.from(String(password || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? p : null;
}

// ---------- who may decide today ----------
// The approver(s) from ACCESS, plus a delegate the dashboard has set for these dates (cfg.delegation).
export function ukToday() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()); }
export function canDecide(user, cfg) {
  if (!user) return false; if (user.role === 'approver') return true;
  const d = cfg && cfg.delegation; if (!d || !d.email) return false; const t = ukToday();
  return String(d.email).toLowerCase() === user.email && (!d.from || d.from <= t) && (!d.until || t <= d.until);
}

export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
