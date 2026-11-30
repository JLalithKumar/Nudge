import cron from 'node-cron';
import { createApp } from './app.js';
import { NudgeDb } from './db.js';
import { runReminderCron } from './mailer.js';

const PORT = Number(process.env.PORT ?? 3000);
const APP_URL = process.env.APP_URL ?? `http://localhost:${PORT}`;
const DATABASE_PATH = process.env.DATABASE_PATH ?? './data/nudge.db';
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM ?? 'Nudge Invoicing <onboarding@resend.dev>';
const CRON_SCHEDULE = process.env.CRON_SCHEDULE ?? '0 9 * * *';
const CRON_SECRET = process.env.CRON_SECRET ?? 'dev-cron-secret';

const db = new NudgeDb(DATABASE_PATH);
const mailerConfig = {
  appUrl: APP_URL,
  resendApiKey: RESEND_API_KEY,
  emailFrom: EMAIL_FROM,
};

const app = createApp({ db, mailerConfig, cronSecret: CRON_SECRET });

cron.schedule(CRON_SCHEDULE, async () => {
  try {
    const result = await runReminderCron(db, mailerConfig);
    console.log(`[Nudge Cron] Processed ${result.processed} due reminder(s).`);
  } catch (err) {
    console.error('[Nudge Cron] Failed:', err);
  }
});

app.listen(PORT, () => {
  console.log(`Nudge running at ${APP_URL}`);
  console.log(`Demo login: demo@nudge.app / password`);
  console.log(`Demo MCP URL: ${APP_URL}/mcp/nudge_demo_token_2026`);
  console.log(`Daily reminder cron scheduled: "${CRON_SCHEDULE}"`);
});
