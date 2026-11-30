# Nudge — Chat-Native Invoicing & Payment Chasing

> **"Tell Claude who owes you money. Nudge sends the invoice, chases the client until they pay, and keeps working long after the chat ends."**

Nudge has **zero AI inside** (no Anthropic or OpenAI keys anywhere in the repo or environment). Claude does the parsing, line-item drafting, and reminder copywriting; Nudge hosts the live public invoice link, tracks `viewed` / `overdue` / `paid` statuses, runs a daily reminder cron, and sends templated emails via Resend.

---

## Quick Start (Local)

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

- **Test Login:** `demo@nudge.app` / `password`
- **Demo MCP URL:** `http://localhost:3000/mcp/nudge_demo_token_2026`

---

## Connecting to Claude (3 Steps)

> **Note:** Custom MCP connectors require a **paid Claude plan** (Pro / Max / Team / Enterprise).

1. In Claude, open **Settings → Connectors → Add custom connector**.
2. Paste your Nudge MCP URL: `https://<your-deployed-app>/mcp/<your-token>` (for local testing, expose `http://localhost:3000` via `cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`).
3. Enable the **Nudge Invoicing** connector in your chat and try:
   > *"Invoice Acme ₹85k for the April design sprint, net 15, and set polite-to-firm reminders on day 3, day 7, and day 14."*

---

## What's Included

### 5 MCP Tools (`/mcp/:token` over Streamable HTTP)
1. `create_invoice(client_name, client_email, items[], due_date, currency, notes, send_email?)` → returns live public link
2. `list_invoices(status?)` → filter by `all`, `unpaid`, `draft`, `sent`, `viewed`, `overdue`, `paid`
3. `update_invoice(id, fields)` → edit client, items, due date, currency, notes, status, payment link
4. `set_reminder_schedule(id, steps[])` → each step has `day_offset` (days relative to due date) & `message`
5. `mark_paid(id)` → marks invoice paid and skips remaining pending reminders

### 3 Web Screens
1. **Dashboard (`/`)** — Status badges (`Draft`, `Sent`, `Viewed`, `Overdue`, `Paid`), summary cards, MCP connector URL, email outbox log, and manual "Run Reminder Cron" trigger.
2. **Invoice Editor (`/invoices/:id`)** — Edit line items, amounts, due dates, payment link / UPI / bank details, and reminder schedule steps.
3. **Public Invoice Page (`/i/:id`)** — Clean, mobile-friendly client page with automatic `viewed` tracking and a **Pay Now** button + UPI/bank details.

### Daily Background Cron
- Runs automatically on `CRON_SCHEDULE` (default `0 9 * * *`) via `node-cron`, or on demand via `npm run cron:once` / `POST /api/cron/run`.
- Uses **Resend** when `RESEND_API_KEY` is set; otherwise logs simulated emails to the database Email Outbox for zero-config local & reviewer testing.

---

## Verification

```bash
npm run build
npm test
```

No AI API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) exist anywhere in the codebase or `.env.example`.
