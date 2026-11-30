# Nudge — Chat-Native Invoicing & Payment Chasing

> **"Tell Claude who owes you money. Nudge sends the invoice, chases the client until they pay, and keeps working long after the chat ends."**

Nudge is a lightweight, zero-AI back-office application built for freelancers, agencies, and small businesses. **Claude does all the AI work**—parsing messy invoice requests, drafting line items, writing polite-to-firm follow-up wording, and answering questions like *"Who's overdue and what should I say?"*. **Nudge does what a chat window cannot**: it hosts a live public invoice link, detects when the client opens it, persists invoice state across chats, runs a daily cron job, and sends templated reminder emails via Resend.

**Zero AI inside:** There are **no Anthropic, OpenAI, or LLM API keys** anywhere in the repository or runtime environment.

---

## Live Demo & Reviewer Access

- **Live App URL:** `https://nudge-invoicing.onrender.com`
- **Reviewer Test Login:**
  - **Email:** `demo@nudge.app`
  - **Password:** `password`
  *(You can also click **Fill Demo Login** on the login page.)*
- **Sample Public Invoice Link:** `https://nudge-invoicing.onrender.com/i/inv_acme_01`
- **Demo MCP Endpoint:** `https://nudge-invoicing.onrender.com/mcp/nudge_demo_token_2026`

*(Note: On Render's free tier, the instance spins down after 15 minutes of inactivity. The first request after idle takes ~30 seconds to wake.)*

---

## Connecting to Claude (3 Steps)

> **Important:** Custom remote MCP connectors on `claude.ai` require a **paid Claude plan** (Pro, Max, Team, or Enterprise).

1. In Claude, open **Settings → Connectors → Add custom connector**.
2. Paste the Nudge MCP URL:
   ```text
   https://nudge-invoicing.onrender.com/mcp/nudge_demo_token_2026
   ```
3. Enable **Nudge Invoicing** in a new chat and try prompts like:
   - *"Invoice Acme ₹85k for the April design sprint, net 15, and set polite-to-firm reminders on day 3, day 7, and day 14."*
   - *"Who is overdue right now and what should I follow up with?"*
   - *"Mark invoice INV-2026-001 as paid."*

### Testing with a Free Claude Account (Claude Desktop)

If you are testing on a free Claude account, **Claude Desktop** supports local MCP bridges (`mcp-remote`) via **Settings → Desktop app → Extensions → Edit config** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "nudge": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://nudge-invoicing.onrender.com/mcp/nudge_demo_token_2026"
      ]
    }
  }
}
```

---

## Architecture & Tech Stack

- **Language & Runtime:** TypeScript on Node.js 24 (`ES2023` / `NodeNext`)
- **MCP Server:** Official `@modelcontextprotocol/sdk` (`McpServer` + `StreamableHTTPServerTransport` in stateless HTTP mode at `ALL /mcp/:token`)
- **Web Server & REST API:** Express 5 (`src/app.ts`, `src/server.ts`)
- **Database:** Built-in SQLite (`node:sqlite` `DatabaseSync` in `src/db.ts`) with automatic schema initialization and demo data seeding
- **Background Scheduler:** `node-cron` (`CRON_SCHEDULE`, default `0 9 * * *` daily) + standalone CLI runner (`src/cron-once.ts`) + authenticated API trigger (`POST /api/cron/run`)
- **Email Delivery:** Resend SDK (`resend` in `src/mailer.ts`) with clean HTML + plain-text templates and automatic fallback to an in-app **Email Log** when `RESEND_API_KEY` is unset
- **Frontend:** Zero-dependency modern HTML/CSS/ES-module SPA (`public/index.html`, `public/app.js`, `public/styles.css`, `public/invoice.html`)
- **Deployment:** Docker (`Dockerfile`) + Render free-tier Blueprint (`render.yaml`)

---

## MCP Tools (`/mcp/:token`)

All 5 tools authenticate via the user's token in the URL path (`/mcp/:token`, returning `401` if invalid):

| Tool | Parameters | Description |
| :--- | :--- | :--- |
| `create_invoice` | `client_name`, `client_email`, `items[]`, `due_date`, `currency?`, `notes?`, `send_email?` | Creates an invoice, computes line totals, and returns `public_url`. Optionally emails the client immediately. |
| `list_invoices` | `status?` (`all`, `unpaid`, `draft`, `sent`, `viewed`, `overdue`, `paid`) | Automatically refreshes overdue statuses (`due_date < today`) and returns matching invoices with view counts and pending reminder counts. |
| `update_invoice` | `id`, `fields` (`client_name`, `client_email`, `items`, `due_date`, `currency`, `notes`, `status`, `payment_link`, `payment_instructions`) | Updates invoice details and recalculates totals (`quantity * unit_price`). Setting `status: "paid"` skips remaining pending reminders. |
| `set_reminder_schedule` | `id`, `steps[]` (`{ day_offset, message }`) | Replaces the automated follow-up sequence. `day_offset` is relative to `due_date` (e.g., `3`, `7`, `14` days after due date). |
| `mark_paid` | `id` | Marks the invoice as `paid`, records `paid_at`, and marks any pending reminder steps as `skipped`. |

---

## Web App (3 Screens)

1. **Dashboard (`/`)**
   - Displays all invoices with live status badges (`Draft`, `Sent`, `Viewed`, `Overdue`, `Paid`) and view counts (`Viewed 3×`).
   - Summary cards for open invoices, overdue count, paid count, and scheduled nudges.
   - Copyable **Claude MCP Connector URL** banner + 3-step connection guide.
   - Quick actions per row: **Edit**, **Public Link**, **Send**, and **Mark Paid**.
   - Top bar controls for **Run Reminder Cron**, **Email Log** (showing `RESEND` vs. `SIMULATED` delivery badges), **Settings** (business name, default payment link, UPI/bank instructions), and **+ New Invoice**.
2. **Invoice Editor (`/invoices/:id` & `/invoices/new`)**
   - Human-in-the-loop editor for client info, currency (`INR`, `USD`, `EUR`, `GBP`, `SGD`), due date, status, notes, payment link, and UPI/bank details.
   - Dynamic line-item editor with live total calculation.
   - **Automated Reminder Schedule** editor to add, remove, or edit `day_offset` and custom reminder message text drafted by Claude.
3. **Public Invoice Page (`/i/:id`)**
   - Clean, mobile-friendly client page (no authentication required).
   - Automatically records client opens (`GET /api/public/invoices/:id` updates `viewed_at`, increments `view_count`, and transitions `Sent` → `Viewed`).
   - Prominent **Pay Now** CTA linking to the user's pasted payment URL (Stripe, Razorpay, PayPal, etc.) plus formatted **UPI / Bank Transfer Details**.

---

## Daily Reminder Cron & Email Delivery

- Each scheduled reminder triggers when `due_date + day_offset <= today` and the invoice status is `sent`, `viewed`, or `overdue`.
- When `RESEND_API_KEY` is configured in the environment, Nudge sends real HTML + text emails via **Resend**.
- When `RESEND_API_KEY` is omitted, Nudge logs simulated deliveries in the `email_logs` table (visible in **Email Log** on the Dashboard) so reviewers can test the full chasing loop with zero external configuration.
- Note on Resend's free tier: without a verified custom domain, Resend's `onboarding@resend.dev` sender only delivers to your own Resend signup email address.

---

## Project Structure

```text
nudge/
├── src/
│   ├── server.ts        # HTTP server + daily node-cron scheduler
│   ├── app.ts           # Express 5 app, auth cookies/Bearer, REST API, SPA routes
│   ├── mcp.ts           # Streamable HTTP MCP server & 5 tool definitions
│   ├── db.ts            # SQLite schema, demo seed, invoice & reminder state machine
│   ├── mailer.ts        # Resend integration, HTML email template, cron runner
│   ├── cron-once.ts     # One-shot CLI reminder runner (npm run cron:once)
│   └── types.ts         # Shared TypeScript interfaces
├── public/
│   ├── index.html       # Dashboard & Editor SPA shell
│   ├── invoice.html     # Mobile-friendly public client invoice view
│   ├── app.js           # Client-side router, auth, dashboard, editor UI
│   ├── styles.css       # Responsive UI styles
│   ├── favicon.svg      # Browser tab SVG icon
│   └── nudge-hero.svg   # Landing page vector illustration
├── tests/
│   └── app.test.ts      # End-to-end integration tests (MCP + REST + Cron + View tracking)
├── Dockerfile           # Node 24-slim production container
├── render.yaml          # Render free-tier Blueprint configuration
├── .env.example         # Environment variable template (zero AI keys)
├── tsconfig.json
└── package.json
```

---

## Local Development & Verification

### Prerequisites
- **Node.js 24+** (uses built-in `node:sqlite`)

### Run Locally
```bash
npm install
npm run dev
```
Open `http://localhost:3000` in your browser.

### Environment Variables (`.env.example`)
| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | Server port |
| `APP_URL` | `http://localhost:3000` | Public base URL used for invoice links and MCP responses (auto-detected from request headers if unset) |
| `DATABASE_PATH` | `./data/nudge.db` | SQLite database file path |
| `RESEND_API_KEY` | *(empty)* | Optional Resend API key (`re_...`) for live email delivery |
| `EMAIL_FROM` | `Nudge Invoicing <onboarding@resend.dev>` | Sender address for outgoing emails |
| `CRON_SCHEDULE` | `0 9 * * *` | Cron expression for daily reminder checks |
| `CRON_SECRET` | `dev-cron-secret` | Shared secret for external `POST /api/cron/run` triggers via `x-cron-secret` |

### Build & Test
```bash
npm run build   # Compiles TypeScript (tsc)
npm test        # Runs end-to-end tests in tests/app.test.ts
```

The test suite verifies:
1. Invalid MCP tokens are rejected with `401`.
2. All 5 MCP tools (`create_invoice`, `list_invoices`, `update_invoice`, `set_reminder_schedule`, `mark_paid`) work over `StreamableHTTPClientTransport`, including line-item total recalculation, public view tracking (`view_count` & `viewed_at`), and cron reminder dispatch.
3. Reviewer demo login succeeds via `POST /api/auth/login`.

---

## Deployment (Render Free Tier)

1. Push the repository to GitHub.
2. In **Render**, create a **New Blueprint** (or **Web Service** using Docker) connected to the repository—[`render.yaml`](./render.yaml) sets `plan: free` and `/health` check automatically.
3. Optionally set `RESEND_API_KEY` and `APP_URL` in Render's **Environment** tab.
