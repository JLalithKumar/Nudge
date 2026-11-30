export type InvoiceStatus = 'draft' | 'sent' | 'viewed' | 'overdue' | 'paid';

export interface LineItem {
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export interface ReminderStep {
  id: string;
  invoice_id: string;
  day_offset: number;
  message: string;
  status: 'pending' | 'sent' | 'skipped';
  sent_at: string | null;
}

export interface ReminderStepInput {
  day_offset: number;
  message: string;
}

export interface User {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  business_name: string;
  mcp_token: string;
  payment_link: string;
  payment_instructions: string;
  created_at: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  business_name: string;
  mcp_token: string;
  payment_link: string;
  payment_instructions: string;
}

export interface Invoice {
  id: string;
  user_id: string;
  invoice_number: string;
  client_name: string;
  client_email: string;
  items: LineItem[];
  total: number;
  currency: string;
  due_date: string;
  status: InvoiceStatus;
  notes: string;
  payment_link: string;
  payment_instructions: string;
  sent_at: string | null;
  viewed_at: string | null;
  view_count: number;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
  reminders: ReminderStep[];
}

export interface EmailLog {
  id: string;
  user_id: string;
  invoice_id: string;
  recipient_email: string;
  subject: string;
  body: string;
  kind: 'invoice_sent' | 'reminder';
  provider: 'resend' | 'simulated';
  provider_id: string | null;
  sent_at: string;
}
