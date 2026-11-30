import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import { addDaysIsoDate, NudgeDb, todayIsoDate } from '../src/db.js';

describe('Nudge end-to-end flow', () => {
  let server: http.Server;
  let baseUrl: string;
  let db: NudgeDb;

  before(async () => {
    db = new NudgeDb(':memory:');
    const app = createApp({
      db,
      mailerConfig: {
        appUrl: 'http://127.0.0.1:0',
        emailFrom: 'Nudge <test@nudge.app>',
      },
      cronSecret: 'test-secret',
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('rejects invalid MCP token with 401', async () => {
    const res = await fetch(`${baseUrl}/mcp/invalid_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(res.status, 401);
  });

  it('runs all 5 MCP tools, public view tracking, and reminder cron', async () => {
    const transport = new StreamableHTTPClientTransport(
      new URL(`${baseUrl}/mcp/nudge_demo_token_2026`)
    );
    const client = new Client({ name: 'test-claude-client', version: '1.0.0' });
    await client.connect(transport);

    const toolsRes = await client.listTools();
    const toolNames = toolsRes.tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      'create_invoice',
      'list_invoices',
      'mark_paid',
      'set_reminder_schedule',
      'update_invoice',
    ]);

    // 1. create_invoice
    const pastDue = addDaysIsoDate(todayIsoDate(), -5);
    const createRes = await client.callTool({
      name: 'create_invoice',
      arguments: {
        client_name: 'Volopay Test Client',
        client_email: 'ap@volopay.example',
        items: [{ description: 'April Design Sprint', quantity: 1, unit_price: 85000 }],
        due_date: pastDue,
        currency: 'INR',
        notes: 'Net 15',
      },
    });
    const created = JSON.parse((createRes.content[0] as { text: string }).text);
    assert.ok(created.id);
    assert.equal(created.total, 85000);
    assert.ok(created.public_url.endsWith(`/i/${created.id}`));

    // 2. Public view tracking
    const pubRes = await fetch(`${baseUrl}/api/public/invoices/${created.id}`);
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.equal(pubData.invoice.view_count, 1);
    assert.ok(pubData.invoice.viewed_at);

    // 3. update_invoice (verify updating unit_price recomputes total even if stale amount=0 is present)
    const updateRes = await client.callTool({
      name: 'update_invoice',
      arguments: {
        id: created.id,
        fields: {
          notes: 'Updated Net 15 with UPI details',
          items: [{ description: 'April Design Sprint', quantity: 1, unit_price: 85000, amount: 0 }],
        },
      },
    });
    const updated = JSON.parse((updateRes.content[0] as { text: string }).text);
    assert.equal(updated.id, created.id);
    assert.equal(updated.total, 85000);

    // 4. set_reminder_schedule (day 3 should be due immediately since due_date is 5 days ago)
    const remRes = await client.callTool({
      name: 'set_reminder_schedule',
      arguments: {
        id: created.id,
        steps: [
          { day_offset: 3, message: 'Friendly day-3 nudge' },
          { day_offset: 7, message: 'Firmer day-7 follow-up' },
        ],
      },
    });
    const remData = JSON.parse((remRes.content[0] as { text: string }).text);
    assert.equal(remData.reminders.length, 2);

    // 5. Run reminder cron -> day 3 reminder should fire
    const cronRes = await fetch(`${baseUrl}/api/cron/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cron-secret': 'test-secret',
      },
      body: '{}',
    });
    assert.equal(cronRes.status, 200);
    const cronData = await cronRes.json();
    assert.ok(cronData.sent.some((s: { invoice_id: string; day_offset: number }) => s.invoice_id === created.id && s.day_offset === 3));

    // 6. list_invoices
    const listRes = await client.callTool({
      name: 'list_invoices',
      arguments: { status: 'overdue' },
    });
    const listData = JSON.parse((listRes.content[0] as { text: string }).text);
    assert.ok(listData.invoices.some((i: { id: string }) => i.id === created.id));

    // 7. mark_paid
    const paidRes = await client.callTool({
      name: 'mark_paid',
      arguments: { id: created.id },
    });
    const paidData = JSON.parse((paidRes.content[0] as { text: string }).text);
    assert.equal(paidData.status, 'paid');

    await transport.close();
  });

  it('authenticates demo user via REST API', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'demo@nudge.app', password: 'password' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    assert.equal(loginData.user.email, 'demo@nudge.app');
    assert.equal(loginData.user.mcp_token, 'nudge_demo_token_2026');
  });
});
