import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  EmailLog,
  Invoice,
  InvoiceStatus,
  LineItem,
  PublicUser,
  ReminderStep,
  ReminderStepInput,
  User,
} from './types.js';

export function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysIsoDate(baseDate: string, days: number): string {
  const d = new Date(`${baseDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function computeItemsAndTotal(
  rawItems: Array<{ description: string; quantity?: number; unit_price?: number; amount?: number }>
): { items: LineItem[]; total: number } {
  const items: LineItem[] = rawItems.map((item) => {
    const quantity = typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
    const unit_price =
      typeof item.unit_price === 'number'
        ? item.unit_price
        : typeof item.amount === 'number'
          ? item.amount / quantity
          : 0;
    const amount =
      typeof item.unit_price === 'number'
        ? quantity * unit_price
        : typeof item.amount === 'number'
          ? item.amount
          : 0;
    return {
      description: item.description.trim(),
      quantity,
      unit_price: Math.round(unit_price * 100) / 100,
      amount: Math.round(amount * 100) / 100,
    };
  });
  const total = Math.round(items.reduce((sum, i) => sum + i.amount, 0) * 100) / 100;
  return { items, total };
}

export class NudgeDb {
  public db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedDemoData();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        business_name TEXT NOT NULL,
        mcp_token TEXT UNIQUE NOT NULL,
        payment_link TEXT NOT NULL DEFAULT '',
        payment_instructions TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        invoice_number TEXT NOT NULL,
        client_name TEXT NOT NULL,
        client_email TEXT NOT NULL,
        items_json TEXT NOT NULL,
        total REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        due_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        notes TEXT NOT NULL DEFAULT '',
        payment_link TEXT NOT NULL DEFAULT '',
        payment_instructions TEXT NOT NULL DEFAULT '',
        sent_at TEXT,
        viewed_at TEXT,
        view_count INTEGER NOT NULL DEFAULT 0,
        paid_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reminder_steps (
        id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        day_offset INTEGER NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        sent_at TEXT
      );

      CREATE TABLE IF NOT EXISTS email_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        recipient_email TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        kind TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_id TEXT,
        sent_at TEXT NOT NULL
      );
    `);
  }

  private seedDemoData(): void {
    const existing = this.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get('demo@nudge.app') as { id: string } | undefined;
    if (existing) return;

    const now = new Date().toISOString();
    const today = todayIsoDate();
    const userId = 'usr_demo';

    this.db
      .prepare(
        `INSERT INTO users (id, email, password_hash, name, business_name, mcp_token, payment_link, payment_instructions, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        'demo@nudge.app',
        hashPassword('password'),
        'Alex Rivera',
        'Rivera Design Studio',
        'nudge_demo_token_2026',
        'https://buy.stripe.com/test_demo_nudge',
        'UPI: alex.rivera@okaxis | Bank: HDFC A/C 50100429182011 (IFSC: HDFC0000240)',
        now
      );

    const demoInvoices: Array<{
      id: string;
      invoice_number: string;
      client_name: string;
      client_email: string;
      items: Array<{ description: string; quantity: number; unit_price: number }>;
      currency: string;
      due_date: string;
      status: InvoiceStatus;
      notes: string;
      sent_at: string | null;
      viewed_at: string | null;
      view_count: number;
      paid_at: string | null;
      reminders: ReminderStepInput[];
    }> = [
      {
        id: 'inv_acme_01',
        invoice_number: 'INV-2026-001',
        client_name: 'Acme Corp',
        client_email: 'ap@acmecorp.example',
        items: [
          { description: 'April Product Design Sprint', quantity: 1, unit_price: 65000 },
          { description: 'Interactive Figma Prototype & Handoff', quantity: 1, unit_price: 20000 },
        ],
        currency: 'INR',
        due_date: addDaysIsoDate(today, -8),
        status: 'overdue',
        notes: 'Net 15. Please include INV-2026-001 in the payment reference.',
        sent_at: addDaysIsoDate(today, -23) + 'T09:00:00.000Z',
        viewed_at: addDaysIsoDate(today, -20) + 'T14:22:00.000Z',
        view_count: 3,
        paid_at: null,
        reminders: [
          {
            day_offset: 3,
            message:
              'Hi Acme team, friendly nudge that invoice INV-2026-001 (₹85,000) was due 3 days ago. Whenever you have a moment, you can settle it via the link below.',
          },
          {
            day_offset: 7,
            message:
              'Hi Acme AP, following up on INV-2026-001 (₹85,000), now 7 days past due. Could you confirm when the transfer is scheduled?',
          },
          {
            day_offset: 14,
            message:
              'Urgent follow-up: Invoice INV-2026-001 (₹85,000) is 14 days overdue. Please process payment this week or reply with an update.',
          },
        ],
      },
      {
        id: 'inv_northstar_02',
        invoice_number: 'INV-2026-002',
        client_name: 'Northstar Labs',
        client_email: 'finance@northstar.example',
        items: [
          { description: 'Brand Identity Refresh', quantity: 1, unit_price: 2400 },
          { description: 'Marketing Landing Page UI', quantity: 1, unit_price: 1200 },
        ],
        currency: 'USD',
        due_date: addDaysIsoDate(today, 5),
        status: 'viewed',
        notes: 'Thank you for partnering with Rivera Design Studio!',
        sent_at: addDaysIsoDate(today, -4) + 'T10:15:00.000Z',
        viewed_at: addDaysIsoDate(today, -2) + 'T11:05:00.000Z',
        view_count: 2,
        paid_at: null,
        reminders: [
          {
            day_offset: 3,
            message:
              'Hi Northstar team, quick check-in on INV-2026-002 ($3,600) which passed its due date 3 days ago.',
          },
          {
            day_offset: 7,
            message:
              'Hi Northstar finance, following up on INV-2026-002 ($3,600) — now 7 days overdue.',
          },
        ],
      },
      {
        id: 'inv_kinetix_03',
        invoice_number: 'INV-2026-003',
        client_name: 'Kinetix AI',
        client_email: 'founders@kinetix.example',
        items: [{ description: 'Design System Audit (16 hrs)', quantity: 16, unit_price: 125 }],
        currency: 'USD',
        due_date: addDaysIsoDate(today, 10),
        status: 'sent',
        notes: 'Net 14 terms.',
        sent_at: addDaysIsoDate(today, -1) + 'T16:30:00.000Z',
        viewed_at: null,
        view_count: 0,
        paid_at: null,
        reminders: [
          {
            day_offset: 3,
            message: 'Hi Kinetix team, gentle reminder for INV-2026-003 ($2,000).',
          },
        ],
      },
      {
        id: 'inv_verve_04',
        invoice_number: 'INV-2026-004',
        client_name: 'Verve Commerce',
        client_email: 'billing@verve.example',
        items: [{ description: 'Checkout Flow Optimization', quantity: 1, unit_price: 45000 }],
        currency: 'INR',
        due_date: addDaysIsoDate(today, -12),
        status: 'paid',
        notes: 'Paid via UPI. Thanks!',
        sent_at: addDaysIsoDate(today, -27) + 'T09:00:00.000Z',
        viewed_at: addDaysIsoDate(today, -25) + 'T10:00:00.000Z',
        view_count: 1,
        paid_at: addDaysIsoDate(today, -11) + 'T13:45:00.000Z',
        reminders: [],
      },
      {
        id: 'inv_solstice_05',
        invoice_number: 'INV-2026-005',
        client_name: 'Solstice Health',
        client_email: 'ops@solstice.example',
        items: [{ description: 'Mobile Onboarding Wireframes', quantity: 1, unit_price: 1500 }],
        currency: 'USD',
        due_date: addDaysIsoDate(today, 14),
        status: 'draft',
        notes: 'Draft prepared for review before sending.',
        sent_at: null,
        viewed_at: null,
        view_count: 0,
        paid_at: null,
        reminders: [],
      },
    ];

    for (const inv of demoInvoices) {
      const { items, total } = computeItemsAndTotal(inv.items);
      this.db
        .prepare(
          `INSERT INTO invoices (
            id, user_id, invoice_number, client_name, client_email, items_json, total, currency,
            due_date, status, notes, payment_link, payment_instructions,
            sent_at, viewed_at, view_count, paid_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          inv.id,
          userId,
          inv.invoice_number,
          inv.client_name,
          inv.client_email,
          JSON.stringify(items),
          total,
          inv.currency,
          inv.due_date,
          inv.status,
          inv.notes,
          'https://buy.stripe.com/test_demo_nudge',
          'UPI: alex.rivera@okaxis | Bank: HDFC A/C 50100429182011 (IFSC: HDFC0000240)',
          inv.sent_at,
          inv.viewed_at,
          inv.view_count,
          inv.paid_at,
          now,
          now
        );

      for (const step of inv.reminders) {
        const isPastDueStep = inv.status === 'overdue' && step.day_offset <= 3;
        this.db
          .prepare(
            `INSERT INTO reminder_steps (id, invoice_id, day_offset, message, status, sent_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            generateId('rem'),
            inv.id,
            step.day_offset,
            step.message,
            isPastDueStep ? 'sent' : 'pending',
            isPastDueStep ? addDaysIsoDate(inv.due_date, step.day_offset) + 'T09:00:00.000Z' : null
          );
      }
    }
  }

  public toPublicUser(user: User): PublicUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      business_name: user.business_name,
      mcp_token: user.mcp_token,
      payment_link: user.payment_link,
      payment_instructions: user.payment_instructions,
    };
  }

  public authenticateUser(email: string, password: string): PublicUser | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
      .get(email.trim()) as User | undefined;
    if (!row) return null;
    if (row.password_hash !== hashPassword(password)) return null;
    return this.toPublicUser(row);
  }

  public createSession(userId: string): string {
    const token = crypto.randomBytes(24).toString('hex');
    this.db
      .prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)')
      .run(token, userId, new Date().toISOString());
    return token;
  }

  public getUserBySession(sessionToken: string): PublicUser | null {
    const row = this.db
      .prepare(
        `SELECT u.* FROM users u
         JOIN sessions s ON s.user_id = u.id
         WHERE s.token = ?`
      )
      .get(sessionToken) as User | undefined;
    return row ? this.toPublicUser(row) : null;
  }

  public deleteSession(sessionToken: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(sessionToken);
  }

  public getUserByMcpToken(mcpToken: string): PublicUser | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE mcp_token = ?')
      .get(mcpToken) as User | undefined;
    return row ? this.toPublicUser(row) : null;
  }

  public getUserById(userId: string): PublicUser | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as User | undefined;
    return row ? this.toPublicUser(row) : null;
  }

  public updateUserSettings(
    userId: string,
    updates: { name?: string; business_name?: string; payment_link?: string; payment_instructions?: string }
  ): PublicUser | null {
    const current = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as User | undefined;
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE users SET name = ?, business_name = ?, payment_link = ?, payment_instructions = ? WHERE id = ?`
      )
      .run(
        updates.name ?? current.name,
        updates.business_name ?? current.business_name,
        updates.payment_link ?? current.payment_link,
        updates.payment_instructions ?? current.payment_instructions,
        userId
      );
    return this.getUserById(userId);
  }

  public refreshOverdueStatuses(): void {
    const today = todayIsoDate();
    this.db
      .prepare(
        `UPDATE invoices
         SET status = 'overdue', updated_at = ?
         WHERE status IN ('sent', 'viewed') AND due_date < ?`
      )
      .run(new Date().toISOString(), today);
  }

  private hydrateInvoice(row: Record<string, unknown>): Invoice {
    const reminders = this.db
      .prepare('SELECT * FROM reminder_steps WHERE invoice_id = ? ORDER BY day_offset ASC')
      .all(row.id as string) as unknown as ReminderStep[];

    return {
      id: row.id as string,
      user_id: row.user_id as string,
      invoice_number: row.invoice_number as string,
      client_name: row.client_name as string,
      client_email: row.client_email as string,
      items: JSON.parse(row.items_json as string) as LineItem[],
      total: Number(row.total),
      currency: row.currency as string,
      due_date: row.due_date as string,
      status: row.status as InvoiceStatus,
      notes: (row.notes as string) ?? '',
      payment_link: (row.payment_link as string) ?? '',
      payment_instructions: (row.payment_instructions as string) ?? '',
      sent_at: (row.sent_at as string | null) ?? null,
      viewed_at: (row.viewed_at as string | null) ?? null,
      view_count: Number(row.view_count ?? 0),
      paid_at: (row.paid_at as string | null) ?? null,
      created_at: row.created_at as string,
      updated_at: row.updated_at as string,
      reminders,
    };
  }

  public nextInvoiceNumber(userId: string): string {
    const countRow = this.db
      .prepare('SELECT COUNT(*) as cnt FROM invoices WHERE user_id = ?')
      .get(userId) as { cnt: number };
    const nextNum = (countRow?.cnt ?? 0) + 1;
    const year = new Date().getUTCFullYear();
    return `INV-${year}-${String(nextNum).padStart(3, '0')}`;
  }

  public listInvoices(userId: string, statusFilter?: string): Invoice[] {
    this.refreshOverdueStatuses();
    let rows: Record<string, unknown>[];
    if (!statusFilter || statusFilter === 'all') {
      rows = this.db
        .prepare('SELECT * FROM invoices WHERE user_id = ? ORDER BY created_at DESC')
        .all(userId) as Record<string, unknown>[];
    } else if (statusFilter === 'unpaid') {
      rows = this.db
        .prepare(
          `SELECT * FROM invoices WHERE user_id = ? AND status IN ('draft', 'sent', 'viewed', 'overdue') ORDER BY due_date ASC`
        )
        .all(userId) as Record<string, unknown>[];
    } else {
      rows = this.db
        .prepare('SELECT * FROM invoices WHERE user_id = ? AND status = ? ORDER BY due_date ASC')
        .all(userId, statusFilter) as Record<string, unknown>[];
    }
    return rows.map((r) => this.hydrateInvoice(r));
  }

  public getInvoice(invoiceId: string, userId?: string): Invoice | null {
    this.refreshOverdueStatuses();
    const row = userId
      ? (this.db
          .prepare('SELECT * FROM invoices WHERE id = ? AND user_id = ?')
          .get(invoiceId, userId) as Record<string, unknown> | undefined)
      : (this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId) as
          | Record<string, unknown>
          | undefined);
    return row ? this.hydrateInvoice(row) : null;
  }

  public createInvoice(
    userId: string,
    input: {
      client_name: string;
      client_email: string;
      items: Array<{ description: string; quantity?: number; unit_price?: number; amount?: number }>;
      due_date: string;
      currency?: string;
      notes?: string;
      status?: InvoiceStatus;
      payment_link?: string;
      payment_instructions?: string;
    }
  ): Invoice {
    const user = this.getUserById(userId);
    const { items, total } = computeItemsAndTotal(input.items);
    const id = generateId('inv');
    const now = new Date().toISOString();
    const status: InvoiceStatus = input.status ?? 'sent';
    const sentAt = status === 'sent' ? now : null;
    const invoiceNumber = this.nextInvoiceNumber(userId);

    this.db
      .prepare(
        `INSERT INTO invoices (
          id, user_id, invoice_number, client_name, client_email, items_json, total, currency,
          due_date, status, notes, payment_link, payment_instructions,
          sent_at, viewed_at, view_count, paid_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        userId,
        invoiceNumber,
        input.client_name.trim(),
        input.client_email.trim(),
        JSON.stringify(items),
        total,
        (input.currency ?? 'USD').toUpperCase(),
        input.due_date,
        status,
        input.notes ?? '',
        input.payment_link ?? user?.payment_link ?? '',
        input.payment_instructions ?? user?.payment_instructions ?? '',
        sentAt,
        null,
        0,
        null,
        now,
        now
      );

    return this.getInvoice(id, userId)!;
  }

  public updateInvoice(
    invoiceId: string,
    userId: string,
    fields: {
      client_name?: string;
      client_email?: string;
      items?: Array<{ description: string; quantity?: number; unit_price?: number; amount?: number }>;
      due_date?: string;
      currency?: string;
      notes?: string;
      status?: InvoiceStatus;
      payment_link?: string;
      payment_instructions?: string;
    }
  ): Invoice | null {
    const existing = this.getInvoice(invoiceId, userId);
    if (!existing) return null;

    const { items, total } = fields.items
      ? computeItemsAndTotal(fields.items)
      : { items: existing.items, total: existing.total };

    const nextStatus = fields.status ?? existing.status;
    const now = new Date().toISOString();
    const sentAt =
      nextStatus === 'sent' && !existing.sent_at ? now : existing.sent_at;
    const paidAt =
      nextStatus === 'paid' && !existing.paid_at ? now : nextStatus !== 'paid' ? null : existing.paid_at;

    this.db
      .prepare(
        `UPDATE invoices SET
          client_name = ?, client_email = ?, items_json = ?, total = ?, currency = ?,
          due_date = ?, status = ?, notes = ?, payment_link = ?, payment_instructions = ?,
          sent_at = ?, paid_at = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(
        fields.client_name?.trim() ?? existing.client_name,
        fields.client_email?.trim() ?? existing.client_email,
        JSON.stringify(items),
        total,
        (fields.currency ?? existing.currency).toUpperCase(),
        fields.due_date ?? existing.due_date,
        nextStatus,
        fields.notes ?? existing.notes,
        fields.payment_link ?? existing.payment_link,
        fields.payment_instructions ?? existing.payment_instructions,
        sentAt,
        paidAt,
        now,
        invoiceId,
        userId
      );

    if (nextStatus === 'paid') {
      this.db
        .prepare(`UPDATE reminder_steps SET status = 'skipped' WHERE invoice_id = ? AND status = 'pending'`)
        .run(invoiceId);
    }

    return this.getInvoice(invoiceId, userId);
  }

  public deleteInvoice(invoiceId: string, userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM invoices WHERE id = ? AND user_id = ?')
      .run(invoiceId, userId);
    return Number(res.changes) > 0;
  }

  public setReminderSchedule(
    invoiceId: string,
    userId: string,
    steps: ReminderStepInput[]
  ): Invoice | null {
    const existing = this.getInvoice(invoiceId, userId);
    if (!existing) return null;

    this.db.prepare('DELETE FROM reminder_steps WHERE invoice_id = ?').run(invoiceId);
    const sorted = [...steps].sort((a, b) => a.day_offset - b.day_offset);
    for (const step of sorted) {
      this.db
        .prepare(
          `INSERT INTO reminder_steps (id, invoice_id, day_offset, message, status, sent_at)
           VALUES (?, ?, ?, ?, 'pending', NULL)`
        )
        .run(generateId('rem'), invoiceId, Math.trunc(step.day_offset), step.message.trim());
    }
    this.db
      .prepare('UPDATE invoices SET updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), invoiceId);

    return this.getInvoice(invoiceId, userId);
  }

  public markPaid(invoiceId: string, userId: string): Invoice | null {
    const existing = this.getInvoice(invoiceId, userId);
    if (!existing) return null;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE invoices SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ? AND user_id = ?`
      )
      .run(now, now, invoiceId, userId);

    this.db
      .prepare(
        `UPDATE reminder_steps SET status = 'skipped' WHERE invoice_id = ? AND status = 'pending'`
      )
      .run(invoiceId);

    return this.getInvoice(invoiceId, userId);
  }

  public recordPublicView(invoiceId: string): Invoice | null {
    const existing = this.getInvoice(invoiceId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextStatus: InvoiceStatus = existing.status === 'sent' ? 'viewed' : existing.status;

    this.db
      .prepare(
        `UPDATE invoices
         SET status = ?,
             viewed_at = COALESCE(viewed_at, ?),
             view_count = view_count + 1,
             updated_at = ?
         WHERE id = ?`
      )
      .run(nextStatus, now, now, invoiceId);

    return this.getInvoice(invoiceId);
  }

  public getDueReminders(referenceDate = todayIsoDate()): Array<{
    step: ReminderStep;
    invoice: Invoice;
    user: PublicUser;
  }> {
    this.refreshOverdueStatuses();
    const rows = this.db
      .prepare(
        `SELECT r.id as step_id, r.invoice_id, r.day_offset, r.message, r.status as step_status, r.sent_at as step_sent_at,
                i.*
         FROM reminder_steps r
         JOIN invoices i ON i.id = r.invoice_id
         WHERE r.status = 'pending'
           AND i.status IN ('sent', 'viewed', 'overdue')`
      )
      .all() as Array<Record<string, unknown>>;

    const due: Array<{ step: ReminderStep; invoice: Invoice; user: PublicUser }> = [];
    for (const row of rows) {
      const dueDate = row.due_date as string;
      const dayOffset = Number(row.day_offset);
      const triggerDate = addDaysIsoDate(dueDate, dayOffset);
      if (triggerDate <= referenceDate) {
        const invoice = this.getInvoice(row.invoice_id as string);
        const user = invoice ? this.getUserById(invoice.user_id) : null;
        if (invoice && user) {
          due.push({
            step: {
              id: row.step_id as string,
              invoice_id: row.invoice_id as string,
              day_offset: dayOffset,
              message: row.message as string,
              status: 'pending',
              sent_at: null,
            },
            invoice,
            user,
          });
        }
      }
    }
    return due;
  }

  public markReminderSent(stepId: string): void {
    this.db
      .prepare(`UPDATE reminder_steps SET status = 'sent', sent_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), stepId);
  }

  public logEmail(entry: Omit<EmailLog, 'id' | 'sent_at'>): EmailLog {
    const id = generateId('eml');
    const sent_at = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO email_logs (id, user_id, invoice_id, recipient_email, subject, body, kind, provider, provider_id, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entry.user_id,
        entry.invoice_id,
        entry.recipient_email,
        entry.subject,
        entry.body,
        entry.kind,
        entry.provider,
        entry.provider_id,
        sent_at
      );
    return { id, sent_at, ...entry };
  }

  public listEmailLogs(userId: string, invoiceId?: string): EmailLog[] {
    if (invoiceId) {
      return this.db
        .prepare('SELECT * FROM email_logs WHERE user_id = ? AND invoice_id = ? ORDER BY sent_at DESC')
        .all(userId, invoiceId) as unknown as EmailLog[];
    }
    return this.db
      .prepare('SELECT * FROM email_logs WHERE user_id = ? ORDER BY sent_at DESC LIMIT 50')
      .all(userId) as unknown as EmailLog[];
  }
}
