import { Resend } from 'resend';
import type { NudgeDb } from './db.js';
import type { EmailLog, Invoice, PublicUser, ReminderStep } from './types.js';

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency.toUpperCase()} ${amount.toFixed(2)}`;
  }
}

export interface MailerConfig {
  appUrl: string;
  resendApiKey?: string;
  emailFrom: string;
}

export async function sendTemplatedEmail(
  db: NudgeDb,
  config: MailerConfig,
  params: {
    user: PublicUser;
    invoice: Invoice;
    kind: 'invoice_sent' | 'reminder';
    subject: string;
    message: string;
  }
): Promise<EmailLog> {
  const publicUrl = `${config.appUrl.replace(/\/$/, '')}/i/${params.invoice.id}`;
  const formattedTotal = formatMoney(params.invoice.total, params.invoice.currency);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #111827; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px;">
      <p style="font-size: 13px; font-weight: 600; color: #6366f1; text-transform: uppercase; letter-spacing: 0.05em; margin: 0 0 8px;">${escapeHtml(params.user.business_name)}</p>
      <h2 style="font-size: 20px; margin: 0 0 16px;">Invoice ${escapeHtml(params.invoice.invoice_number)} — ${escapeHtml(formattedTotal)}</h2>
      <p style="font-size: 15px; line-height: 1.6; color: #374151; white-space: pre-line; margin: 0 0 20px;">${escapeHtml(params.message)}</p>
      <div style="background: #f9fafb; border-radius: 8px; padding: 14px 16px; margin-bottom: 20px; font-size: 14px; color: #374151;">
        <div><strong>Amount due:</strong> ${escapeHtml(formattedTotal)}</div>
        <div><strong>Due date:</strong> ${escapeHtml(params.invoice.due_date)}</div>
      </div>
      <a href="${escapeHtml(publicUrl)}" style="display: inline-block; background: #111827; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 20px; border-radius: 8px;">View &amp; Pay Invoice</a>
      <p style="font-size: 12px; color: #6b7280; margin-top: 20px;">Or open directly: <a href="${escapeHtml(publicUrl)}" style="color: #4f46e5;">${escapeHtml(publicUrl)}</a></p>
    </div>
  `.trim();

  const text = `${params.user.business_name}\nInvoice ${params.invoice.invoice_number} — ${formattedTotal}\n\n${params.message}\n\nAmount due: ${formattedTotal}\nDue date: ${params.invoice.due_date}\n\nView & Pay Invoice: ${publicUrl}`;

  if (config.resendApiKey && config.resendApiKey.trim().length > 0) {
    try {
      const resend = new Resend(config.resendApiKey);
      const { data, error } = await resend.emails.send({
        from: config.emailFrom,
        to: params.invoice.client_email,
        subject: params.subject,
        html,
        text,
      });
      if (error) {
        console.error('[Nudge Mailer] Resend error:', error.message);
      } else {
        return db.logEmail({
          user_id: params.user.id,
          invoice_id: params.invoice.id,
          recipient_email: params.invoice.client_email,
          subject: params.subject,
          body: text,
          kind: params.kind,
          provider: 'resend',
          provider_id: data?.id ?? null,
        });
      }
    } catch (err) {
      console.error('[Nudge Mailer] Resend exception:', err);
    }
  }

  console.log(
    `[Nudge Mailer (simulated)] To: ${params.invoice.client_email} | Subject: ${params.subject}`
  );
  return db.logEmail({
    user_id: params.user.id,
    invoice_id: params.invoice.id,
    recipient_email: params.invoice.client_email,
    subject: params.subject,
    body: text,
    kind: params.kind,
    provider: 'simulated',
    provider_id: null,
  });
}

export async function runReminderCron(
  db: NudgeDb,
  config: MailerConfig,
  referenceDate?: string
): Promise<{ processed: number; sent: Array<{ invoice_id: string; invoice_number: string; step_id: string; day_offset: number; recipient: string; provider: string }> }> {
  const dueList = db.getDueReminders(referenceDate);
  const sent: Array<{
    invoice_id: string;
    invoice_number: string;
    step_id: string;
    day_offset: number;
    recipient: string;
    provider: string;
  }> = [];

  for (const item of dueList) {
    const { step, invoice, user } = item as { step: ReminderStep; invoice: Invoice; user: PublicUser };
    const subject =
      step.day_offset > 0
        ? `Reminder: Invoice ${invoice.invoice_number} (${formatMoney(invoice.total, invoice.currency)}) is ${step.day_offset}d past due`
        : `Reminder: Invoice ${invoice.invoice_number} (${formatMoney(invoice.total, invoice.currency)})`;

    const log = await sendTemplatedEmail(db, config, {
      user,
      invoice,
      kind: 'reminder',
      subject,
      message: step.message,
    });
    db.markReminderSent(step.id);
    sent.push({
      invoice_id: invoice.id,
      invoice_number: invoice.invoice_number,
      step_id: step.id,
      day_offset: step.day_offset,
      recipient: invoice.client_email,
      provider: log.provider,
    });
  }

  return { processed: sent.length, sent };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
