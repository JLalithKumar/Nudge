import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { NudgeDb } from './db.js';
import { formatMoney, sendTemplatedEmail, type MailerConfig } from './mailer.js';
import type { PublicUser } from './types.js';

const LineItemSchema = z.object({
  description: z.string().min(1).describe('Description of the work or item'),
  quantity: z.number().positive().optional().default(1).describe('Quantity (default 1)'),
  unit_price: z.number().nonnegative().optional().describe('Unit price'),
  amount: z.number().nonnegative().optional().describe('Line total (optional if unit_price is given)'),
});

export function createMcpServerForUser(
  db: NudgeDb,
  user: PublicUser,
  mailerConfig: MailerConfig
): McpServer {
  const server = new McpServer({
    name: 'Nudge Invoicing',
    version: '1.0.0',
  });

  const baseUrl = mailerConfig.appUrl.replace(/\/$/, '');

  server.tool(
    'create_invoice',
    'Create a new invoice for a client and return its live public invoice link.',
    {
      client_name: z.string().min(1).describe('Client or company name'),
      client_email: z.string().email().describe('Client billing email address'),
      items: z.array(LineItemSchema).min(1).describe('Line items on the invoice'),
      due_date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format')
        .describe('Due date in YYYY-MM-DD format'),
      currency: z.string().min(3).max(5).optional().default('USD').describe('3-letter currency code e.g. USD, INR, EUR'),
      notes: z.string().optional().default('').describe('Optional notes or payment terms'),
      send_email: z
        .boolean()
        .optional()
        .default(false)
        .describe('Whether to also email the invoice link to the client immediately'),
    },
    async ({ client_name, client_email, items, due_date, currency, notes, send_email }) => {
      const invoice = db.createInvoice(user.id, {
        client_name,
        client_email,
        items,
        due_date,
        currency,
        notes,
        status: 'sent',
      });

      const publicUrl = `${baseUrl}/i/${invoice.id}`;

      if (send_email) {
        await sendTemplatedEmail(db, mailerConfig, {
          user,
          invoice,
          kind: 'invoice_sent',
          subject: `Invoice ${invoice.invoice_number} from ${user.business_name} (${formatMoney(invoice.total, invoice.currency)})`,
          message: `Hi ${invoice.client_name},\n\nPlease find your invoice ${invoice.invoice_number} for ${formatMoney(invoice.total, invoice.currency)}, due on ${invoice.due_date}.`,
        });
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                id: invoice.id,
                invoice_number: invoice.invoice_number,
                client_name: invoice.client_name,
                client_email: invoice.client_email,
                total: invoice.total,
                formatted_total: formatMoney(invoice.total, invoice.currency),
                currency: invoice.currency,
                due_date: invoice.due_date,
                status: invoice.status,
                public_url: publicUrl,
                email_sent: send_email,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    'list_invoices',
    'List invoices filtered by status (all, unpaid, draft, sent, viewed, overdue, paid).',
    {
      status: z
        .enum(['all', 'unpaid', 'draft', 'sent', 'viewed', 'overdue', 'paid'])
        .optional()
        .default('all')
        .describe('Filter by invoice status'),
    },
    async ({ status }) => {
      const invoices = db.listInvoices(user.id, status);
      const summary = invoices.map((inv) => ({
        id: inv.id,
        invoice_number: inv.invoice_number,
        client_name: inv.client_name,
        client_email: inv.client_email,
        total: inv.total,
        formatted_total: formatMoney(inv.total, inv.currency),
        currency: inv.currency,
        due_date: inv.due_date,
        status: inv.status,
        viewed_at: inv.viewed_at,
        view_count: inv.view_count,
        paid_at: inv.paid_at,
        public_url: `${baseUrl}/i/${inv.id}`,
        pending_reminders: inv.reminders.filter((r) => r.status === 'pending').length,
      }));

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ count: summary.length, invoices: summary }, null, 2),
          },
        ],
      };
    }
  );

  server.tool(
    'update_invoice',
    'Update fields on an existing invoice (client details, line items, due date, currency, notes, status, payment link).',
    {
      id: z.string().min(1).describe('Invoice ID (e.g. inv_acme_01)'),
      fields: z
        .object({
          client_name: z.string().min(1).optional(),
          client_email: z.string().email().optional(),
          items: z.array(LineItemSchema).min(1).optional(),
          due_date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
          currency: z.string().min(3).max(5).optional(),
          notes: z.string().optional(),
          status: z.enum(['draft', 'sent', 'viewed', 'overdue', 'paid']).optional(),
          payment_link: z.string().optional(),
          payment_instructions: z.string().optional(),
        })
        .describe('Fields to update on the invoice'),
    },
    async ({ id, fields }) => {
      const updated = db.updateInvoice(id, user.id, fields);
      if (!updated) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Invoice "${id}" not found.` }],
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                id: updated.id,
                invoice_number: updated.invoice_number,
                total: updated.total,
                formatted_total: formatMoney(updated.total, updated.currency),
                due_date: updated.due_date,
                status: updated.status,
                public_url: `${baseUrl}/i/${updated.id}`,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    'set_reminder_schedule',
    'Set automated follow-up reminder steps for an invoice. Each step has a day_offset relative to due_date (e.g. 3, 7, 14) and message text.',
    {
      id: z.string().min(1).describe('Invoice ID'),
      steps: z
        .array(
          z.object({
            day_offset: z
              .number()
              .int()
              .describe('Days after due_date to send reminder (e.g. 3, 7, 14; 0 = on due date)'),
            message: z.string().min(1).describe('Polite-to-firm reminder message text written for the client'),
          })
        )
        .describe('List of reminder steps'),
    },
    async ({ id, steps }) => {
      const updated = db.setReminderSchedule(id, user.id, steps);
      if (!updated) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Invoice "${id}" not found.` }],
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                invoice_id: updated.id,
                invoice_number: updated.invoice_number,
                due_date: updated.due_date,
                reminders: updated.reminders,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    'mark_paid',
    'Mark an invoice as paid and stop any pending follow-up reminders.',
    {
      id: z.string().min(1).describe('Invoice ID'),
    },
    async ({ id }) => {
      const updated = db.markPaid(id, user.id);
      if (!updated) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Invoice "${id}" not found.` }],
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                id: updated.id,
                invoice_number: updated.invoice_number,
                status: updated.status,
                paid_at: updated.paid_at,
                public_url: `${baseUrl}/i/${updated.id}`,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  return server;
}

export async function handleMcpHttpRequest(
  req: Request,
  res: Response,
  db: NudgeDb,
  mailerConfig: MailerConfig
): Promise<void> {
  const rawToken = req.params.token;
  const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
  const user = token ? db.getUserByMcpToken(token) : null;

  if (!user) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Invalid or missing MCP token' },
      id: null,
    });
    return;
  }

  const server = createMcpServerForUser(db, user, mailerConfig);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('[Nudge MCP] Error handling request:', error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal server error' },
        id: null,
      });
    }
  }
}
