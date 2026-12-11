# Canvas Offices · Drawdown approvals

The small website where the external approver (Yam) sees each week's invoice batch, approves or raises a query, comments, and opens the invoice files.
Canvas keeps working in the Budget Management dashboard in Claude. The two share a mailbox, **Storage by Zapier**, so whatever happens on one side shows on the other.

## What's in here

| Path | What it does |
|---|---|
| `public/index.html` | The website itself: sign-in, the batch, decisions, comments, invoice files, the bell and the ribbon |
| `netlify/functions/api.mjs` | Everything behind the page: sign-in, reading the batch, saving decisions and comments, serving the invoice files |
| `netlify/functions/pdf-copy.mjs` | Runs every 20 minutes and saves a permanent copy of each new invoice file |
| `lib/core.mjs` | Shared helpers: the mailbox, sign-in, who can decide |
| `netlify.toml`, `package.json` | Netlify settings |

## Publish it

1. **GitHub:** create a private repository, upload everything in this folder (keep the folder structure).
2. **Netlify:** Add new site › Import an existing project › GitHub › pick the repository. Leave the build settings as they are and deploy.
3. **Netlify › Site configuration › Environment variables**, add these three:

| Name | Value |
|---|---|
| `STORE_SECRET` | The Storage by Zapier secret: in Zapier, go to **Apps** (zapier.com/app/connections) › **Storage by Zapier** › your connection. It's the code you entered when you connected it. Keep it private: it opens the mailbox. |
| `SESSION_SECRET` | Any long random text (at least 32 characters). It keeps sign-ins safe. |
| `ACCESS` | Who can sign in, on one line: `[{"email":"yam@hagag-gaya.com","name":"Yam","password":"choose-a-strong-one","role":"approver"}]` Add a stand-in with `"role":"viewer"` (they can decide only while a delegation from the dashboard is active). Add Canvas people with `"role":"viewer"` if they need to see the site. |

4. **Deploys › Trigger deploy** so the settings are picked up. Open the site and sign in.

To change a password or add someone, edit `ACCESS` and trigger a deploy again.

## How the data flows (for whoever maintains it)

Storage by Zapier holds up to 500 records of up to 25 KB each. One record per invoice, so old batches must be cleared by the dashboard.

| Key | Written by | Contents |
|---|---|---|
| `cfg` | Dashboard | `{ project: {code, name}, approverName, delegation: {email, name, from, until} or null }` |
| `i:<id>` | Dashboard | `{ id, batchN, batchDate (Friday, YYYY-MM-DD), supplier, invoiceNo, description, status, amountGross, vat, net, currencyNote, pot, category, invoiceDate, dueDate, po: {number, name, amount, billed, left, start, end} or null, pdf: {url, name} or null }` |
| `d:<id>` | This site | `{ decision: "" / "approved" / "query", query, decidedAt, decidedBy, decidedName, locked, lockedAt, lockedName, unlockedAt, unlockedName, history: [{at, name, what}] }` |
| `c:<id>` | Both | `[ {id, at, name, email, text, from: "team" / "approver", editedAt?, deleted?, deletedAt?} ]` People can edit or delete only their own comments. A deleted one stays as a blank marker (`deleted: true`) so the other side removes it too. |

- **Approved** locks the decision. The approver can unlock it with the lock button, without a reason.
- **Query** keeps it open, with the query typed under it.
- **Carried forward:** a query still open when the next batch comes in (Friday, 00:00 UK time) moves into that batch, at the top. It stays frozen as a query in the batch(es) it came from, and its details say where it was carried to and, once approved, in which batch. Its approval deadline follows the batch it's in now. This is worked out from the times in `d:<id>.history`, so nothing extra is stored.
- `pdf.url` is Spendesk's download link, which lasts about 3 hours. The dashboard sends a fresh one on each refresh, and this site saves its own copy (Netlify Blobs) the first time it can.
- Who has read which comment is kept per person here (Netlify Blobs), for the "new" numbers.
