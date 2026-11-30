import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NudgeDb } from './db.js';
import { formatMoney, runReminderCron, sendTemplatedEmail, type MailerConfig } from './mailer.js';
import { handleMcpHttpRequest } from './mcp.js';
import type { PublicUser } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

interface AuthedRequest extends Request {
  user?: PublicUser;
  sessionToken?: string;
}

function paramStr(val: string | string[] | undefined): string {
  return Array.isArray(val) ? val[0] ?? '' : val ?? '';
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      result[key] = val;
    }
  }
  return result;
}

export function createApp(options: {
  db: NudgeDb;
  mailerConfig: MailerConfig;
  cronSecret?: string;
}) {
  const { db, mailerConfig, cronSecret } = options;
  const app = express();

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  const getDynamicMailerConfig = (req: Request): MailerConfig => {
    if (process.env.APP_URL) return mailerConfig;
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return host ? { ...mailerConfig, appUrl: `${proto}://${host}` } : mailerConfig;
  };

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const cookies = parseCookies(req.headers.cookie);
    const token = bearer || cookies['nudge_session'];

    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const user = db.getUserBySession(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    req.user = user;
    req.sessionToken = token;
    next();
  };

  // Health check
  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'nudge', timestamp: new Date().toISOString() });
  });

  // Streamable HTTP MCP Endpoint (token-authenticated)
  app.all('/mcp/:token', (req, res) => {
    void handleMcpHttpRequest(req, res, db, getDynamicMailerConfig(req));
  });

  // Auth routes
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }
    const user = db.authenticateUser(email, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    const token = db.createSession(user.id);
    res.setHeader(
      'Set-Cookie',
      `nudge_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`
    );
    res.json({ token, user });
  });

  app.post('/api/auth/logout', (req: AuthedRequest, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies['nudge_session'];
    if (token) db.deleteSession(token);
    res.setHeader('Set-Cookie', 'nudge_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  app.patch('/api/auth/settings', requireAuth, (req: AuthedRequest, res) => {
    const { name, business_name, payment_link, payment_instructions } = req.body ?? {};
    const updated = db.updateUserSettings(req.user!.id, {
      name,
      business_name,
      payment_link,
      payment_instructions,
    });
    res.json({ user: updated });
  });

  // Invoices API
  app.get('/api/invoices', requireAuth, (req: AuthedRequest, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const invoices = db.listInvoices(req.user!.id, status);
    res.json({ invoices });
  });

  app.post('/api/invoices', requireAuth, (req: AuthedRequest, res) => {
    const { client_name, client_email, items, due_date, currency, notes, status, payment_link, payment_instructions } =
      req.body ?? {};
    if (!client_name || !client_email || !Array.isArray(items) || items.length === 0 || !due_date) {
      res.status(400).json({ error: 'client_name, client_email, items[], and due_date are required' });
      return;
    }
    const invoice = db.createInvoice(req.user!.id, {
      client_name,
      client_email,
      items,
      due_date,
      currency,
      notes,
      status,
      payment_link,
      payment_instructions,
    });
    res.status(201).json({ invoice });
  });

  app.get('/api/invoices/:id', requireAuth, (req: AuthedRequest, res) => {
    const invoice = db.getInvoice(paramStr(req.params.id), req.user!.id);
    if (!invoice) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    const emails = db.listEmailLogs(req.user!.id, invoice.id);
    res.json({ invoice, emails });
  });

  app.patch('/api/invoices/:id', requireAuth, (req: AuthedRequest, res) => {
    const updated = db.updateInvoice(paramStr(req.params.id), req.user!.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    res.json({ invoice: updated });
  });

  app.delete('/api/invoices/:id', requireAuth, (req: AuthedRequest, res) => {
    const deleted = db.deleteInvoice(paramStr(req.params.id), req.user!.id);
    if (!deleted) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    res.json({ ok: true });
  });

  app.put('/api/invoices/:id/reminders', requireAuth, (req: AuthedRequest, res) => {
    const steps = req.body?.steps;
    if (!Array.isArray(steps)) {
      res.status(400).json({ error: 'steps[] array is required' });
      return;
    }
    const updated = db.setReminderSchedule(paramStr(req.params.id), req.user!.id, steps);
    if (!updated) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    res.json({ invoice: updated });
  });

  app.post('/api/invoices/:id/send', requireAuth, async (req: AuthedRequest, res) => {
    const existing = db.getInvoice(paramStr(req.params.id), req.user!.id);
    if (!existing) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    const updated =
      existing.status === 'draft'
        ? db.updateInvoice(existing.id, req.user!.id, { status: 'sent' })!
        : existing;

    const emailLog = await sendTemplatedEmail(db, getDynamicMailerConfig(req), {
      user: req.user!,
      invoice: updated,
      kind: 'invoice_sent',
      subject: `Invoice ${updated.invoice_number} from ${req.user!.business_name} (${formatMoney(updated.total, updated.currency)})`,
      message: `Hi ${updated.client_name},\n\nPlease find your invoice ${updated.invoice_number} for ${formatMoney(updated.total, updated.currency)}, due on ${updated.due_date}.`,
    });

    res.json({ invoice: updated, email: emailLog });
  });

  app.post('/api/invoices/:id/mark-paid', requireAuth, (req: AuthedRequest, res) => {
    const updated = db.markPaid(paramStr(req.params.id), req.user!.id);
    if (!updated) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    res.json({ invoice: updated });
  });

  app.get('/api/emails', requireAuth, (req: AuthedRequest, res) => {
    const emails = db.listEmailLogs(req.user!.id);
    res.json({ emails });
  });

  // Cron trigger (can be invoked by authenticated user in UI or external cron with x-cron-secret)
  app.post('/api/cron/run', async (req: AuthedRequest, res) => {
    const headerSecret = req.headers['x-cron-secret'];
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const cookies = parseCookies(req.headers.cookie);
    const sessionToken = bearer || cookies['nudge_session'];
    const authedUser = sessionToken ? db.getUserBySession(sessionToken) : null;

    if (!authedUser && (!cronSecret || headerSecret !== cronSecret)) {
      res.status(401).json({ error: 'Unauthorized cron trigger' });
      return;
    }

    const referenceDate = typeof req.body?.reference_date === 'string' ? req.body.reference_date : undefined;
    const result = await runReminderCron(db, getDynamicMailerConfig(req), referenceDate);
    res.json(result);
  });

  // Public invoice view API (tracks viewed status!)
  app.get('/api/public/invoices/:id', (req, res) => {
    const invoice = db.recordPublicView(paramStr(req.params.id));
    if (!invoice) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    const owner = db.getUserById(invoice.user_id);
    res.json({
      invoice: {
        id: invoice.id,
        invoice_number: invoice.invoice_number,
        client_name: invoice.client_name,
        client_email: invoice.client_email,
        items: invoice.items,
        total: invoice.total,
        currency: invoice.currency,
        due_date: invoice.due_date,
        status: invoice.status,
        notes: invoice.notes,
        payment_link: invoice.payment_link || owner?.payment_link || '',
        payment_instructions: invoice.payment_instructions || owner?.payment_instructions || '',
        sent_at: invoice.sent_at,
        viewed_at: invoice.viewed_at,
        view_count: invoice.view_count,
        paid_at: invoice.paid_at,
      },
      business: {
        name: owner?.business_name ?? 'Nudge Invoicing',
        owner_name: owner?.name ?? '',
      },
    });
  });

  // Static files and SPA routes
  app.use(express.static(PUBLIC_DIR));

  app.get('/i/:id', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'invoice.html'));
  });

  app.get('/invoices/:id', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  app.get('/', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  return app;
}
