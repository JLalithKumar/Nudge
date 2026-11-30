import { NudgeDb } from './db.js';
import { runReminderCron } from './mailer.js';

const PORT = Number(process.env.PORT ?? 3000);
const APP_URL = process.env.APP_URL ?? `http://localhost:${PORT}`;
const DATABASE_PATH = process.env.DATABASE_PATH ?? './data/nudge.db';
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM ?? 'Nudge Invoicing <onboarding@resend.dev>';

const db = new NudgeDb(DATABASE_PATH);
const result = await runReminderCron(db, {
  appUrl: APP_URL,
  resendApiKey: RESEND_API_KEY,
  emailFrom: EMAIL_FROM,
});

console.log(JSON.stringify(result, null, 2));
