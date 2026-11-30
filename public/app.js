const root = document.getElementById('root');

const state = {
  user: null,
  invoices: [],
  emails: [],
  filter: 'all',
  view: 'dashboard', // 'dashboard' | 'editor' | 'settings'
  editingInvoice: null,
  toast: null,
  showEmailOutbox: false,
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(amount, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: 2,
    }).format(amount || 0);
  } catch {
    return `${currency} ${Number(amount || 0).toFixed(2)}`;
  }
}

function showToast(msg) {
  state.toast = msg;
  render();
  setTimeout(() => {
    if (state.toast === msg) {
      state.toast = null;
      render();
    }
  }, 3500);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function navigate(path) {
  history.pushState({}, '', path);
  syncRoute();
}

async function syncRoute() {
  const path = window.location.pathname;
  if (path.startsWith('/invoices/')) {
    const id = path.replace('/invoices/', '');
    state.view = 'editor';
    if (id === 'new') {
      state.editingInvoice = {
        id: null,
        client_name: '',
        client_email: '',
        currency: 'INR',
        due_date: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
        status: 'draft',
        notes: '',
        payment_link: state.user?.payment_link || '',
        payment_instructions: state.user?.payment_instructions || '',
        items: [{ description: '', quantity: 1, unit_price: 0, amount: 0 }],
        reminders: [
          { day_offset: 3, message: 'Friendly nudge: this invoice was due 3 days ago.', status: 'pending' },
          { day_offset: 7, message: 'Following up: this invoice is now 7 days past due.', status: 'pending' },
          { day_offset: 14, message: 'Urgent reminder: invoice is 14 days overdue. Please process payment.', status: 'pending' },
        ],
      };
    } else if (state.user) {
      try {
        const data = await api(`/api/invoices/${id}`);
        state.editingInvoice = data.invoice;
      } catch (e) {
        showToast(e.message);
        state.view = 'dashboard';
      }
    }
  } else {
    state.view = 'dashboard';
    state.editingInvoice = null;
  }
  render();
}

window.addEventListener('popstate', syncRoute);

async function bootstrap() {
  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
    await loadDashboardData();
  } catch {
    state.user = null;
  }
  await syncRoute();
}

async function loadDashboardData() {
  const [invRes, emlRes] = await Promise.all([api('/api/invoices'), api('/api/emails')]);
  state.invoices = invRes.invoices;
  state.emails = emlRes.emails;
}

function nudgeSvgIcon(size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
    <polyline points="14 2 14 8 20 8"/>
    <path d="M9 15l2 2 4-4"/>
  </svg>`;
}

function renderTopbar() {
  const isNewInv = state.view === 'editor' && state.editingInvoice && !state.editingInvoice.id;
  return `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand" data-action="go-home">
          <div class="brand-mark">${nudgeSvgIcon(18)}</div>
          <div>
            <div>Nudge</div>
            <div class="muted" style="font-size:11px;font-weight:500;">${esc(state.user.business_name)}</div>
          </div>
        </div>
        <div class="nav-actions">
          <button class="btn" data-action="run-cron">Run Reminder Cron</button>
          <button class="btn ${state.showEmailOutbox ? 'btn-nav-active' : ''}" data-action="toggle-outbox">Email Log (${state.emails.length})</button>
          <button class="btn ${state.view === 'settings' ? 'btn-nav-active' : ''}" data-action="open-settings">Settings</button>
          <button class="btn ${isNewInv ? 'btn-nav-active' : 'btn-primary'}" data-action="new-invoice">+ New Invoice</button>
          <button class="btn" data-action="logout">Sign Out</button>
        </div>
      </div>
    </header>
  `;
}

function renderLogin() {
  return `
    <div class="login-shell">
      <section class="login-left-panel">
        <div class="login-left-top">
          <div class="login-brand-row">
            <div class="brand-mark">${nudgeSvgIcon(18)}</div>
            <div>
              <div class="login-brand-name">Nudge</div>
              <div class="login-brand-sub">Chat-Native Invoicing &amp; Chasing</div>
            </div>
          </div>
          <h1 class="login-hero-title">
            Chase every
            <span>unpaid invoice.</span>
          </h1>
          <p class="login-hero-desc">
            Tell Claude who owes you money. Nudge hosts the live invoice link, tracks client views, and sends scheduled reminders long after the chat ends.
          </p>
        </div>

        <div class="login-orbit-stage">
          <div class="orbit-pill orbit-p1"><span class="orbit-dot"></span> 01 &nbsp;Live Invoice Links</div>
          <div class="orbit-pill orbit-p2"><span class="orbit-dot blue"></span> 02 &nbsp;View Tracking</div>
          <div class="orbit-pill orbit-p3"><span class="orbit-dot amber"></span> 03 &nbsp;Day 3/7/14 Cron</div>
          <div class="orbit-pill orbit-p4"><span class="orbit-dot green"></span> 04 &nbsp;Zero AI Keys</div>

          <svg width="260" height="200" viewBox="0 0 260 200" fill="none" aria-hidden="true">
            <ellipse cx="130" cy="100" rx="112" ry="44" transform="rotate(-14 130 100)" stroke="#c7d2fe" stroke-width="1.5"/>
            <ellipse cx="130" cy="100" rx="112" ry="44" transform="rotate(14 130 100)" stroke="#c7d2fe" stroke-width="1.5"/>
            <circle cx="48" cy="70" r="4.5" fill="#6366f1"/>
            <circle cx="212" cy="84" r="4.5" fill="#4f46e5"/>
            <circle cx="95" cy="144" r="4" fill="#10b981"/>
            <rect x="92" y="52" width="76" height="96" rx="16" fill="#ffffff" stroke="#e2e8f0" stroke-width="2"/>
            <rect x="100" y="60" width="60" height="80" rx="12" fill="url(#nudgeGrad)"/>
            <defs>
              <linearGradient id="nudgeGrad" x1="100" y1="60" x2="160" y2="140" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#4338ca"/>
                <stop offset="100%" stop-color="#6366f1"/>
              </linearGradient>
            </defs>
            <path d="M118 101l8 8 16-18" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>

        <div class="login-left-footer">
          Nudge Invoicing · Streamable HTTP MCP + Resend
        </div>
      </section>

      <section class="login-right-panel">
        <div class="login-form-wrap">
          <h2>Welcome back.</h2>
          <p class="muted" style="margin:0;">Sign in to your Nudge workspace.</p>

          <div class="login-seg">
            <button type="button" class="login-seg-btn active" data-action="fill-demo">Sign In</button>
            <button type="button" class="login-seg-btn" data-action="fill-demo">Demo Account</button>
          </div>

          <form id="login-form">
            <div class="field mb-16">
              <label>Work or Personal Email</label>
              <div class="input-icon-wrap">
                <span class="input-icon-left">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
                </span>
                <input type="email" id="login-email" value="demo@nudge.app" placeholder="demo@nudge.app" required />
              </div>
            </div>

            <div class="field mb-16">
              <label>Password</label>
              <div class="input-icon-wrap">
                <span class="input-icon-left">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                </span>
                <input type="password" id="login-password" value="password" placeholder="Enter your password" required />
                <button type="button" class="input-icon-right" data-action="toggle-pw" aria-label="Show password">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                </button>
              </div>
            </div>

            <button type="submit" class="btn btn-primary login-submit-btn">Sign in to Nudge →</button>
          </form>

          <div style="text-align:center;margin-top:16px;font-size:13px;color:var(--muted);">
            Reviewer login: <code>demo@nudge.app</code> / <code>password</code>
          </div>

          <div class="login-security-note">
            Zero AI keys inside · Token-authenticated MCP &amp; session cookies
          </div>
        </div>
      </section>
    </div>
  `;
}

function renderDashboard() {
  const invoices = state.invoices;
  const filtered = invoices.filter((inv) => {
    if (state.filter === 'all') return true;
    if (state.filter === 'unpaid') return ['draft', 'sent', 'viewed', 'overdue'].includes(inv.status);
    return inv.status === state.filter;
  });

  const unpaidCount = invoices.filter((i) => i.status !== 'paid').length;
  const overdueCount = invoices.filter((i) => i.status === 'overdue').length;
  const paidCount = invoices.filter((i) => i.status === 'paid').length;
  const pendingReminders = invoices.reduce(
    (sum, i) => sum + i.reminders.filter((r) => r.status === 'pending').length,
    0
  );

  const mcpUrl = `${window.location.origin}/mcp/${state.user.mcp_token}`;

  const filters = ['all', 'unpaid', 'overdue', 'viewed', 'sent', 'draft', 'paid'];

  return `
    ${renderTopbar()}
    <main class="container">
      <div class="mcp-banner">
        <div class="row-between">
          <div>
            <strong>Claude MCP Connector URL</strong>
            <div class="muted">In Claude: <strong>Settings → Connectors → Add custom connector</strong> (paid Claude plan required). Paste this URL and enable it in chat.</div>
          </div>
          <button class="btn btn-sm" data-action="copy-text" data-text="${esc(mcpUrl)}">Copy MCP URL</button>
        </div>
        <div class="mono-box mt-16">
          <span>${esc(mcpUrl)}</span>
        </div>
      </div>

      <div class="grid-stats">
        <div class="card">
          <div class="stat-label">Open Invoices</div>
          <div class="stat-value">${unpaidCount}</div>
        </div>
        <div class="card">
          <div class="stat-label">Overdue</div>
          <div class="stat-value" style="color:var(--danger);">${overdueCount}</div>
        </div>
        <div class="card">
          <div class="stat-label">Paid</div>
          <div class="stat-value" style="color:var(--success);">${paidCount}</div>
        </div>
        <div class="card">
          <div class="stat-label">Scheduled Nudges</div>
          <div class="stat-value" style="color:var(--primary);">${pendingReminders}</div>
        </div>
      </div>

      ${
        state.showEmailOutbox
          ? `<div class="card mb-16">
              <div class="row-between mb-16">
                <strong>Recent Email Outbox (Resend / Simulated)</strong>
                <button class="btn btn-sm" data-action="toggle-outbox">Close</button>
              </div>
              ${
                state.emails.length === 0
                  ? '<div class="muted">No emails sent yet. Click "Run Reminder Cron" or send an invoice to test.</div>'
                  : `<div class="table-wrap"><table>
                      <thead><tr><th>To</th><th>Subject</th><th>Kind</th><th>Provider</th><th>Sent At</th></tr></thead>
                      <tbody>
                        ${state.emails
                          .map(
                            (e) => `<tr>
                              <td>${esc(e.recipient_email)}</td>
                              <td>${esc(e.subject)}</td>
                              <td><span class="badge badge-sent">${esc(e.kind)}</span></td>
                              <td><span class="badge ${e.provider === 'resend' ? 'badge-paid' : 'badge-draft'}">${esc(e.provider)}</span></td>
                              <td class="muted">${esc(new Date(e.sent_at).toLocaleString())}</td>
                            </tr>`
                          )
                          .join('')}
                      </tbody>
                    </table></div>`
              }
            </div>`
          : ''
      }

      <div class="card">
        <div class="row-between mb-16">
          <div class="tabs" style="margin-bottom:0;">
            ${filters
              .map(
                (f) => `<button class="tab ${state.filter === f ? 'active' : ''}" data-action="set-filter" data-filter="${f}">${f[0].toUpperCase() + f.slice(1)}</button>`
              )
              .join('')}
          </div>
          <div class="muted">${filtered.length} invoice(s)</div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Client</th>
                <th>Amount</th>
                <th>Due Date</th>
                <th>Status</th>
                <th>Reminders</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="7" class="muted" style="text-align:center;padding:32px;">No invoices match this filter.</td></tr>`
                  : filtered
                      .map((inv) => {
                        const sentCount = inv.reminders.filter((r) => r.status === 'sent').length;
                        const totalRem = inv.reminders.length;
                        const publicUrl = `${window.location.origin}/i/${inv.id}`;
                        return `
                          <tr>
                            <td>
                              <strong>${esc(inv.invoice_number)}</strong>
                              <div class="muted" style="font-size:11px;">${esc(inv.id)}</div>
                            </td>
                            <td>
                              <div>${esc(inv.client_name)}</div>
                              <div class="muted" style="font-size:12px;">${esc(inv.client_email)}</div>
                            </td>
                            <td><strong>${esc(money(inv.total, inv.currency))}</strong></td>
                            <td>${esc(inv.due_date)}</td>
                            <td>
                              <span class="badge badge-${esc(inv.status)}">${esc(inv.status)}</span>
                              ${
                                inv.viewed_at
                                  ? `<div class="muted" style="font-size:11px;margin-top:3px;">Viewed ${inv.view_count}×</div>`
                                  : ''
                              }
                            </td>
                            <td class="muted">${totalRem > 0 ? `${sentCount}/${totalRem} sent` : 'None'}</td>
                            <td>
                              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                                <button class="btn btn-sm" data-action="edit-invoice" data-id="${esc(inv.id)}">Edit</button>
                                <a class="btn btn-sm" href="${esc(publicUrl)}" target="_blank">Public Link</a>
                                ${
                                  inv.status !== 'paid'
                                    ? `<button class="btn btn-sm" data-action="send-invoice" data-id="${esc(inv.id)}">Send</button>
                                       <button class="btn btn-sm btn-success" data-action="mark-paid" data-id="${esc(inv.id)}">Mark Paid</button>`
                                    : ''
                                }
                              </div>
                            </td>
                          </tr>
                        `;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    </main>
  `;
}

function renderEditor() {
  const inv = state.editingInvoice;
  if (!inv) return '';
  const isNew = !inv.id;
  const subtotal = inv.items.reduce((s, it) => s + Number(it.quantity || 1) * Number(it.unit_price || 0), 0);
  const publicUrl = inv.id ? `${window.location.origin}/i/${inv.id}` : '';

  return `
    ${renderTopbar()}
    <main class="container">
      <div class="row-between mb-16">
        <div style="display:flex;align-items:center;gap:10px;">
          <button class="btn btn-sm" data-action="go-home">← Back</button>
          <h2 style="margin:0;font-size:20px;">${isNew ? 'New Invoice' : `Edit ${esc(inv.invoice_number)}`}</h2>
          ${!isNew ? `<span class="badge badge-${esc(inv.status)}">${esc(inv.status)}</span>` : ''}
        </div>
        ${
          !isNew
            ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                <a class="btn btn-sm" href="${esc(publicUrl)}" target="_blank">Open Public Page ↗</a>
                <button class="btn btn-sm" data-action="send-invoice" data-id="${esc(inv.id)}">Send Email</button>
                ${
                  inv.status !== 'paid'
                    ? `<button class="btn btn-sm btn-success" data-action="mark-paid-editor" data-id="${esc(inv.id)}">Mark Paid</button>`
                    : ''
                }
                <button class="btn btn-sm btn-danger" data-action="delete-invoice" data-id="${esc(inv.id)}">Delete</button>
              </div>`
            : ''
        }
      </div>

      <form id="editor-form">
        <div class="card mb-16">
          <h3 style="margin:0 0 14px;font-size:15px;">Client &amp; Invoice Details</h3>
          <div class="form-grid">
            <div class="field">
              <label>Client Name</label>
              <input name="client_name" value="${esc(inv.client_name)}" required />
            </div>
            <div class="field">
              <label>Client Email</label>
              <input name="client_email" type="email" value="${esc(inv.client_email)}" required />
            </div>
            <div class="field">
              <label>Due Date</label>
              <input name="due_date" type="date" value="${esc(inv.due_date)}" required />
            </div>
            <div class="field">
              <label>Currency</label>
              <select name="currency">
                ${['INR', 'USD', 'EUR', 'GBP', 'SGD']
                  .map((c) => `<option value="${c}" ${inv.currency === c ? 'selected' : ''}>${c}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label>Status</label>
              <select name="status">
                ${['draft', 'sent', 'viewed', 'overdue', 'paid']
                  .map((s) => `<option value="${s}" ${inv.status === s ? 'selected' : ''}>${s.toUpperCase()}</option>`)
                  .join('')}
              </select>
            </div>
          </div>

          <div class="form-grid mt-16">
            <div class="field">
              <label>Payment Link (Stripe / Razorpay / PayPal)</label>
              <input name="payment_link" value="${esc(inv.payment_link)}" placeholder="https://buy.stripe.com/..." />
            </div>
            <div class="field">
              <label>UPI / Bank Transfer Details</label>
              <input name="payment_instructions" value="${esc(inv.payment_instructions)}" placeholder="UPI ID or Bank A/C" />
            </div>
          </div>

          <div class="field mt-16">
            <label>Notes / Terms</label>
            <textarea name="notes" rows="2">${esc(inv.notes)}</textarea>
          </div>
        </div>

        <div class="card mb-16">
          <div class="row-between mb-16">
            <h3 style="margin:0;font-size:15px;">Line Items</h3>
            <button type="button" class="btn btn-sm" data-action="add-item">+ Add Line Item</button>
          </div>
          <div id="items-list">
            ${inv.items
              .map(
                (item, idx) => `
                  <div class="form-grid mb-16" style="grid-template-columns:2fr 1fr 1fr auto;align-items:end;">
                    <div class="field">
                      <label>Description</label>
                      <input data-item-field="description" data-idx="${idx}" value="${esc(item.description)}" required />
                    </div>
                    <div class="field">
                      <label>Qty</label>
                      <input type="number" step="any" min="0.01" data-item-field="quantity" data-idx="${idx}" value="${esc(item.quantity)}" required />
                    </div>
                    <div class="field">
                      <label>Unit Price</label>
                      <input type="number" step="any" min="0" data-item-field="unit_price" data-idx="${idx}" value="${esc(item.unit_price)}" required />
                    </div>
                    <button type="button" class="btn btn-sm btn-danger" data-action="remove-item" data-idx="${idx}">✕</button>
                  </div>
                `
              )
              .join('')}
          </div>
          <div style="text-align:right;font-size:16px;font-weight:700;">
            Total: <span id="editor-total">${esc(money(subtotal, inv.currency))}</span>
          </div>
        </div>

        <div class="card mb-16">
          <div class="row-between mb-16">
            <div>
              <h3 style="margin:0;font-size:15px;">Automated Reminder Schedule</h3>
              <div class="muted">Day offset is relative to the due date (e.g. 3 = 3 days after due date).</div>
            </div>
            <button type="button" class="btn btn-sm" data-action="add-reminder">+ Add Step</button>
          </div>
          <div id="reminders-list">
            ${
              inv.reminders.length === 0
                ? '<div class="muted">No reminders scheduled. Click "+ Add Step" or ask Claude to set a schedule.</div>'
                : inv.reminders
                    .map(
                      (rem, idx) => `
                        <div class="form-grid mb-16" style="grid-template-columns:120px 1fr auto;align-items:start;padding-bottom:12px;border-bottom:1px solid var(--border);">
                          <div class="field">
                            <label>Day Offset</label>
                            <input type="number" data-rem-field="day_offset" data-idx="${idx}" value="${esc(rem.day_offset)}" required />
                            <div class="mt-16"><span class="badge badge-${esc(rem.status || 'pending')}">${esc(rem.status || 'pending')}</span></div>
                          </div>
                          <div class="field">
                            <label>Reminder Message</label>
                            <textarea rows="2" data-rem-field="message" data-idx="${idx}" required>${esc(rem.message)}</textarea>
                          </div>
                          <button type="button" class="btn btn-sm btn-danger" style="margin-top:22px;" data-action="remove-reminder" data-idx="${idx}">✕</button>
                        </div>
                      `
                    )
                    .join('')
            }
          </div>
        </div>

        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn" data-action="go-home">Cancel</button>
          <button type="submit" class="btn btn-primary">${isNew ? 'Create Invoice' : 'Save Changes &amp; Reminders'}</button>
        </div>
      </form>
    </main>
  `;
}

function renderSettings() {
  const u = state.user;
  return `
    ${renderTopbar()}
    <main class="container" style="max-width:700px;">
      <div class="row-between mb-16">
        <h2 style="margin:0;font-size:20px;">Account &amp; Payment Settings</h2>
        <button class="btn btn-sm" data-action="go-home">← Back</button>
      </div>
      <form id="settings-form" class="card">
        <div class="field mb-16">
          <label>Your Name</label>
          <input name="name" value="${esc(u.name)}" required />
        </div>
        <div class="field mb-16">
          <label>Business Name</label>
          <input name="business_name" value="${esc(u.business_name)}" required />
        </div>
        <div class="field mb-16">
          <label>Default Payment Link</label>
          <input name="payment_link" value="${esc(u.payment_link)}" />
        </div>
        <div class="field mb-16">
          <label>Default UPI / Bank Transfer Details</label>
          <textarea name="payment_instructions" rows="2">${esc(u.payment_instructions)}</textarea>
        </div>
        <button type="submit" class="btn btn-primary">Save Settings</button>
      </form>
    </main>
  `;
}

function render() {
  if (!state.user) {
    root.innerHTML = renderLogin() + (state.toast ? `<div class="toast">${esc(state.toast)}</div>` : '');
    return;
  }

  let body = '';
  if (state.view === 'editor') body = renderEditor();
  else if (state.view === 'settings') body = renderSettings();
  else body = renderDashboard();

  root.innerHTML = body + (state.toast ? `<div class="toast">${esc(state.toast)}</div>` : '');
}

// Event delegation
root.addEventListener('submit', async (e) => {
  if (e.target.id === 'login-form') {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      state.user = data.user;
      await loadDashboardData();
      await syncRoute();
    } catch (err) {
      showToast(err.message);
    }
  } else if (e.target.id === 'editor-form') {
    e.preventDefault();
    const fd = new FormData(e.target);
    const inv = state.editingInvoice;
    const payload = {
      client_name: fd.get('client_name'),
      client_email: fd.get('client_email'),
      due_date: fd.get('due_date'),
      currency: fd.get('currency'),
      status: fd.get('status'),
      payment_link: fd.get('payment_link'),
      payment_instructions: fd.get('payment_instructions'),
      notes: fd.get('notes'),
      items: inv.items,
    };
    const steps = inv.reminders.map((r) => ({
      day_offset: Number(r.day_offset),
      message: r.message,
    }));

    try {
      let savedId = inv.id;
      if (!savedId) {
        const created = await api('/api/invoices', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        savedId = created.invoice.id;
      } else {
        await api(`/api/invoices/${savedId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      await api(`/api/invoices/${savedId}/reminders`, {
        method: 'PUT',
        body: JSON.stringify({ steps }),
      });
      await loadDashboardData();
      showToast('Invoice & reminder schedule saved');
      navigate('/');
    } catch (err) {
      showToast(err.message);
    }
  } else if (e.target.id === 'settings-form') {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const data = await api('/api/auth/settings', {
        method: 'PATCH',
        body: JSON.stringify(Object.fromEntries(fd.entries())),
      });
      state.user = data.user;
      showToast('Settings saved');
      state.view = 'dashboard';
      render();
    } catch (err) {
      showToast(err.message);
    }
  }
});

root.addEventListener('input', (e) => {
  const target = e.target;
  if (state.editingInvoice && target.closest('#editor-form') && target.name) {
    state.editingInvoice[target.name] = target.value;
    if (target.name === 'currency') {
      const total = state.editingInvoice.items.reduce(
        (s, it) => s + Number(it.quantity || 1) * Number(it.unit_price || 0),
        0
      );
      const totalEl = document.getElementById('editor-total');
      if (totalEl) totalEl.textContent = money(total, state.editingInvoice.currency);
    }
  } else if (target.dataset.itemField && state.editingInvoice) {
    const idx = Number(target.dataset.idx);
    const field = target.dataset.itemField;
    state.editingInvoice.items[idx][field] =
      field === 'description' ? target.value : Number(target.value || 0);
    if (field === 'quantity' || field === 'unit_price') {
      const it = state.editingInvoice.items[idx];
      it.amount = Number(it.quantity || 1) * Number(it.unit_price || 0);
    }
    const total = state.editingInvoice.items.reduce(
      (s, it) => s + Number(it.quantity || 1) * Number(it.unit_price || 0),
      0
    );
    const totalEl = document.getElementById('editor-total');
    if (totalEl) totalEl.textContent = money(total, state.editingInvoice.currency);
  } else if (target.dataset.remField && state.editingInvoice) {
    const idx = Number(target.dataset.idx);
    const field = target.dataset.remField;
    state.editingInvoice.reminders[idx][field] =
      field === 'day_offset' ? Number(target.value || 0) : target.value;
  }
});

root.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'go-home') {
    navigate('/');
  } else if (action === 'toggle-pw') {
    const pw = document.getElementById('login-password');
    if (pw) pw.type = pw.type === 'password' ? 'text' : 'password';
  } else if (action === 'fill-demo') {
    const em = document.getElementById('login-email');
    const pw = document.getElementById('login-password');
    if (em) em.value = 'demo@nudge.app';
    if (pw) pw.value = 'password';
  } else if (action === 'new-invoice') {
    navigate('/invoices/new');
  } else if (action === 'edit-invoice') {
    navigate(`/invoices/${el.dataset.id}`);
  } else if (action === 'open-settings') {
    state.view = 'settings';
    render();
  } else if (action === 'toggle-outbox') {
    state.showEmailOutbox = !state.showEmailOutbox;
    if (state.showEmailOutbox && state.view !== 'dashboard') {
      state.view = 'dashboard';
      history.pushState({}, '', '/');
    }
    render();
  } else if (action === 'set-filter') {
    state.filter = el.dataset.filter;
    render();
  } else if (action === 'copy-text') {
    await navigator.clipboard.writeText(el.dataset.text);
    showToast('Copied MCP URL to clipboard');
  } else if (action === 'logout') {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    render();
  } else if (action === 'run-cron') {
    try {
      const res = await api('/api/cron/run', { method: 'POST', body: '{}' });
      await loadDashboardData();
      showToast(`Cron finished: ${res.processed} reminder(s) sent`);
    } catch (err) {
      showToast(err.message);
    }
  } else if (action === 'mark-paid' || action === 'mark-paid-editor') {
    try {
      await api(`/api/invoices/${el.dataset.id}/mark-paid`, { method: 'POST' });
      await loadDashboardData();
      showToast('Invoice marked as Paid');
      if (action === 'mark-paid-editor') navigate('/');
      else render();
    } catch (err) {
      showToast(err.message);
    }
  } else if (action === 'send-invoice') {
    try {
      const res = await api(`/api/invoices/${el.dataset.id}/send`, { method: 'POST' });
      if (state.view === 'editor' && state.editingInvoice && state.editingInvoice.id === el.dataset.id) {
        state.editingInvoice = res.invoice;
      }
      await loadDashboardData();
      showToast('Invoice email sent to client');
    } catch (err) {
      showToast(err.message);
    }
  } else if (action === 'delete-invoice') {
    try {
      await api(`/api/invoices/${el.dataset.id}`, { method: 'DELETE' });
      await loadDashboardData();
      showToast('Invoice deleted');
      navigate('/');
    } catch (err) {
      showToast(err.message);
    }
  } else if (action === 'add-item' && state.editingInvoice) {
    state.editingInvoice.items.push({ description: '', quantity: 1, unit_price: 0, amount: 0 });
    render();
  } else if (action === 'remove-item' && state.editingInvoice) {
    if (state.editingInvoice.items.length > 1) {
      state.editingInvoice.items.splice(Number(el.dataset.idx), 1);
      render();
    }
  } else if (action === 'add-reminder' && state.editingInvoice) {
    state.editingInvoice.reminders.push({
      day_offset: 3,
      message: 'Friendly reminder: this invoice is now due.',
      status: 'pending',
    });
    render();
  } else if (action === 'remove-reminder' && state.editingInvoice) {
    state.editingInvoice.reminders.splice(Number(el.dataset.idx), 1);
    render();
  }
});

bootstrap();
