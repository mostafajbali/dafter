const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../sync-core.js');

const REPO = path.resolve(__dirname, '..');

test('computeFinancialMetrics calculates daily, weekly, monthly, cumulative, expenses, and net profit per currency', () => {
  const sales = [
    { id: '1', saleDate: '2026-12-14', wholesale: '10', salePrice: '25', currency: 'usd' }, // today: +15
    { id: '2', saleDate: '2026-12-10', wholesale: '5', salePrice: '15', currency: 'USD' },  // within 7d & month: +10
    { id: '3', saleDate: '2026-12-01', wholesale: '8', salePrice: '20', currency: 'USD' },  // month only: +12
    { id: '4', saleDate: '2026-11-15', wholesale: '10', salePrice: '30', currency: 'USD' }, // total only: +20
    { id: '5', saleDate: '2026-12-14', wholesale: '4', salePrice: '10', currency: 'JOD' },  // today JOD: +6
    { id: '6', saleDate: '2026-12-20', wholesale: '1', salePrice: '99', currency: 'USD' },  // future: ignored
    { id: '7', saleDate: '2026-12-14', wholesale: '1', salePrice: '50', currency: 'USD', deleted_at: '2026-12-14T10:00:00Z' } // soft-deleted: ignored
  ];
  const expenses = [
    { id: 'e1', expense_date: '2026-12-14', amount: 5, currency: 'USD' },
    { id: 'e2', expense_date: '2026-12-05', amount: 7, currency: 'USD' },
    { id: 'e3', expense_date: '2026-12-14', amount: 2, currency: 'JOD' },
    { id: 'e4', expense_date: '2026-12-14', amount: 100, currency: 'USD', deleted_at: '2026-12-14T11:00:00Z' }
  ];

  const res = core.computeFinancialMetrics({ sales, expenses, todayIso: '2026-12-14' });

  assert.equal(res.weekStart, '2026-12-08');
  assert.equal(res.periods.day.get('USD').grossProfit, 15);
  assert.equal(res.periods.day.get('USD').expenses, 5);
  assert.equal(res.periods.day.get('USD').netProfit, 10);

  assert.equal(res.periods.week.get('USD').grossProfit, 25);
  assert.equal(res.periods.week.get('USD').expenses, 5);
  assert.equal(res.periods.week.get('USD').netProfit, 20);

  assert.equal(res.periods.month.get('USD').grossProfit, 37);
  assert.equal(res.periods.month.get('USD').expenses, 12);
  assert.equal(res.periods.month.get('USD').netProfit, 25);

  assert.equal(res.periods.total.get('USD').grossProfit, 57);
  assert.equal(res.periods.total.get('USD').netProfit, 45);

  assert.equal(res.periods.day.get('JOD').grossProfit, 6);
  assert.equal(res.periods.day.get('JOD').netProfit, 4);
});

test('computeSubscriptionBalance aggregates multiple payments without double counting and ignores soft-deleted entries', () => {
  const sub = { id: 'sub-1', total_amount: 30, sale_price: 30 };
  const payments = [
    { id: 'p1', subscription_id: 'sub-1', amount: 10, deleted_at: null },
    { id: 'p2', subscription_id: 'sub-1', amount: 12, deleted_at: null },
    { id: 'p3', subscription_id: 'sub-1', amount: 8, deleted_at: '2026-12-14T00:00:00Z' },
    { id: 'p4', subscription_id: 'sub-2', amount: 99, deleted_at: null }
  ];
  const bal = core.computeSubscriptionBalance(sub, payments);
  assert.equal(bal.total, 30);
  assert.equal(bal.paid, 22);
  assert.equal(bal.due, 8);
  assert.equal(bal.entries.length, 2);
});

test('hybrid AES-GCM-256 credential encryption protects secrets and rejects wrong passphrase', async () => {
  const secretCreds = {
    email: 'vip-client@example.com',
    password: 'SuperSecretPassword!2026',
    extra: 'Profile #2 PIN 4455',
    reference: 'vault-entry-12'
  };
  const passphrase = 'mojital-strong-test-passphrase';
  const encrypted = await core.encryptCredentials(secretCreds, passphrase, { iterations: 10000 });

  assert.equal(encrypted.version, 2);
  const serialized = JSON.stringify(encrypted);
  assert.ok(!serialized.includes('SuperSecretPassword'));
  assert.ok(!serialized.includes('vip-client@example.com'));

  const decrypted = await core.decryptCredentials(encrypted, passphrase, { iterations: 10000 });
  assert.deepEqual(decrypted, secretCreds);

  await assert.rejects(
    () => core.decryptCredentials(encrypted, 'wrong-passphrase-value', { iterations: 10000 })
  );
});

test('migrateLegacyRecords is deterministic, deduplicates customers & suppliers, and preserves idempotency', async () => {
  const legacy = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      type: 'sale',
      date: '2026-12-01',
      saleDate: '2026-12-01',
      title: 'Netflix',
      plan: 'shared',
      whatsapp: '+962 79 111 2222',
      customer: 'Ahmad',
      supplier: 'Alpha Store',
      supplierUrl: 'https://alpha.example',
      wholesale: '4',
      salePrice: '10',
      currency: 'USD',
      paid: '6',
      email: 'acc1@example.com',
      password: 'pw1'
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      type: 'sale',
      date: '2026-12-10',
      saleDate: '2026-12-10',
      title: 'Spotify',
      plan: 'private',
      whatsapp: '00962791112222',
      supplier: 'alpha store',
      wholesale: '3',
      salePrice: '8',
      currency: 'USD',
      paid: '8'
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      type: 'task',
      date: '2026-12-14',
      title: 'Follow up renewals',
      state: 'open'
    }
  ];

  const run1 = await core.migrateLegacyRecords(legacy, { passphrase: 'test-passphrase-1234', iterations: 10000 });
  const run2 = await core.migrateLegacyRecords(legacy, { passphrase: 'test-passphrase-1234', iterations: 10000 });

  assert.equal(run1.customers.length, 1);
  assert.equal(run1.customers[0].full_name, 'Ahmad');
  assert.equal(run1.customers[0].whatsapp_normalized, '962791112222');
  assert.equal(run1.suppliers.length, 1);
  assert.equal(run1.subscriptions.length, 2);
  assert.equal(run1.payments.length, 2);
  assert.equal(run1.tasks.length, 1);
  assert.ok(run1.subscriptions[0].credentials_encrypted?.ciphertext);

  // Idempotency: IDs and payment idempotency keys match exactly across reruns
  assert.equal(run1.customers[0].id, run2.customers[0].id);
  assert.equal(run1.suppliers[0].id, run2.suppliers[0].id);
  assert.equal(run1.payments[0].id, run2.payments[0].id);
  assert.equal(run1.payments[0].idempotency_key, run2.payments[0].idempotency_key);
});

test('mergeEntityConflict auto-merges non-overlapping edits and flags true same-field conflicts', () => {
  const base = { id: '1', title: 'Netflix', notes: 'old', sale_price: 10, version: 1 };
  const localDiff = { id: '1', title: 'Netflix 4K', notes: 'old', sale_price: 10, version: 1 };
  const remoteDiff = { id: '1', title: 'Netflix', notes: 'updated remotely', sale_price: 10, version: 2 };

  const mergedRes = core.mergeEntityConflict(base, localDiff, remoteDiff);
  assert.equal(mergedRes.status, 'merged');
  assert.equal(mergedRes.merged.title, 'Netflix 4K');
  assert.equal(mergedRes.merged.notes, 'updated remotely');

  const localCollide = { id: '1', title: 'Local Title', notes: 'old', sale_price: 12, version: 1 };
  const remoteCollide = { id: '1', title: 'Remote Title', notes: 'old', sale_price: 12, version: 2 };
  const conflictRes = core.mergeEntityConflict(base, localCollide, remoteCollide);
  assert.equal(conflictRes.status, 'conflict');
  assert.equal(conflictRes.collidingFields.length, 1);
  assert.equal(conflictRes.collidingFields[0].field, 'title');
});

test('computeBackoffMs increases monotonically and caps safely', () => {
  assert.equal(core.computeBackoffMs(0), 2000);
  assert.equal(core.computeBackoffMs(1), 5000);
  assert.equal(core.computeBackoffMs(2), 15000);
  assert.equal(core.computeBackoffMs(10), 120000);
});

test('security audit: no service_role key in frontend and SQL migrations enforce strict RLS & encryption', () => {
  const frontendFiles = ['index.html', 'app.js', 'cloud.js', 'cloud-device.js', 'backup.js', 'env-config.js', 'sync-core.js', 'sync-engine.js', 'sw.js'];
  for (const file of frontendFiles) {
    const text = fs.readFileSync(path.join(REPO, file), 'utf8');
    assert.ok(!/service_role/i.test(text), `service_role must never appear in ${file}`);
  }

  const envConfig = fs.readFileSync(path.join(REPO, 'env-config.js'), 'utf8');
  assert.ok(envConfig.includes('czqwrwxegpsdkrrlvwyg'), 'Production ref must remain preserved');

  const schemaSql = fs.readFileSync(path.join(REPO, 'supabase', 'migrations', '20261214140000_relational_sync_schema.sql'), 'utf8');
  assert.ok(schemaSql.includes('enable row level security'));
  assert.ok(schemaSql.includes('to authenticated'));
  assert.ok(!schemaSql.includes('auth.role()'), 'Deprecated auth.role() must not be used');
  assert.ok(schemaSql.includes('with check'));
  assert.ok(schemaSql.includes('security invoker'));
  assert.ok(schemaSql.includes('grant select, insert, update on table'));
  assert.ok(!schemaSql.includes('grant select, insert, update, delete'), 'Soft-delete only: no client DELETE grant');
  assert.ok(schemaSql.includes('credentials_encrypted'));
  assert.ok(schemaSql.includes('supabase_realtime'));

  const remSql = fs.readFileSync(path.join(REPO, 'supabase', 'migrations', '20261214141000_relational_reminders.sql'), 'utf8');
  assert.ok(remSql.includes('revoke all on function public.dafter_due_pushes() from public, anon, authenticated'));
  assert.ok(remSql.includes('grant execute on function public.dafter_due_pushes() to service_role'));
});

test('financial accounting separates collected cash, receivables, realized profit, and expected profit', () => {
  const sales = [
    // Fully paid: sale 20, cost 8 -> expectedProfit 12, collected 20, due 0, realizedProfit 12
    { id: 's1', saleDate: '2026-12-14', title: 'ChatGPT Plus', supplier: 'SupA', customer: 'Ali', currency: 'USD', wholesale: '8', salePrice: '20', amount: '20', paid: '20' },
    // Partially paid: sale 30, cost 12, paid 15 -> expectedProfit 18, collected 15, due 15, realizedProfit 3 (15-12)
    { id: 's2', saleDate: '2026-12-14', title: 'Canva Pro', supplier: 'SupA', customer: 'Sara', currency: 'USD', wholesale: '12', salePrice: '30', amount: '30', paid: '15' },
    // Unpaid debt: sale 25, cost 10, paid 0 -> expectedProfit 15, collected 0, due 25, realizedProfit 0 (debt never counted as profit!)
    { id: 's3', saleDate: '2026-12-14', title: 'Netflix', supplier: 'SupB', customer: 'Omar', currency: 'USD', wholesale: '10', salePrice: '25', amount: '25', paid: '0' }
  ];
  const expenses = [
    { id: 'e1', expense_date: '2026-12-14', amount: 5, currency: 'USD' }
  ];
  const metrics = core.computeFinancialMetrics({ sales, payments: [], expenses, todayIso: '2026-12-14' });
  const usd = metrics.periods.total.get('USD');

  assert.equal(usd.sales, 75);
  assert.equal(usd.cost, 30);
  assert.equal(usd.expectedProfit, 45);
  assert.equal(usd.collected, 35);
  assert.equal(usd.receivables, 40);
  // Realized profit = (12 + 3 + 0) - 5 expenses = 10 (never includes uncollected debt!)
  assert.equal(usd.realizedProfit, 10);
  // Net cash flow = 35 collected - 30 cost - 5 expenses = 0
  assert.equal(usd.netCashFlow, 0);
  // Net expected profit = 45 - 5 = 40
  assert.equal(usd.netProfit, 40);

  const breakdowns = core.computeBreakdownReports({ sales, payments: [] });
  assert.equal(breakdowns.byService.length, 3);
  assert.equal(breakdowns.bySupplier.length, 2);
  assert.equal(breakdowns.byCustomer.length, 3);
  const supA = breakdowns.bySupplier.find(r => r.label === 'SupA');
  assert.equal(supA.sales, 50);
  assert.equal(supA.collected, 35);
  assert.equal(supA.receivables, 15);
  assert.equal(supA.expectedProfit, 30);
  assert.equal(supA.realizedProfit, 15);
});

test('Phase 1 security: CSV formula injection neutralized, CSP tightened without wildcard, and 10MB import cap enforced', () => {
  assert.equal(core.sanitizeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(core.sanitizeCsvCell('+962790001001'), `"'` + `+962790001001"`);
  assert.equal(core.sanitizeCsvCell('-1+1'), `"'-1+1"`);
  assert.equal(core.sanitizeCsvCell('@SUM(A1:A5)'), `"'@SUM(A1:A5)"`);
  assert.equal(core.sanitizeCsvCell(42.5), '"42.5"');
  assert.equal(core.sanitizeCsvCell(-12.5), '"-12.5"');
  assert.equal(core.sanitizeCsvCell('أحمد العتيبي'), '"أحمد العتيبي"');

  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  assert.ok(!html.includes('*.supabase.co'), 'index.html CSP must not contain *.supabase.co wildcard');

  const vercelJson = JSON.parse(fs.readFileSync(path.join(REPO, 'vercel.json'), 'utf8'));
  const catchAll = vercelJson.headers.find(h => h.source === '/(.*)');
  const cspHeader = catchAll?.headers?.find(h => h.key === 'Content-Security-Policy');
  assert.ok(cspHeader, 'vercel.json must deliver Content-Security-Policy HTTP header');
  assert.ok(cspHeader.value.includes("frame-ancestors 'none'"), 'CSP HTTP header must enforce frame-ancestors none');
  assert.ok(!cspHeader.value.includes('*.supabase.co'), 'vercel.json CSP must not contain *.supabase.co wildcard');
});

test('auth-gate preserves email confirmation success message after switching to sign-in mode', async () => {
  const vm = require('node:vm');
  const code = fs.readFileSync(path.join(REPO, 'modules', 'auth-gate.js'), 'utf8');

  const makeEl = (id = '') => {
    const classes = new Set();
    const attrs = new Map();
    return {
      id,
      value: '',
      textContent: '',
      hidden: false,
      disabled: false,
      required: false,
      type: 'text',
      autocomplete: '',
      style: {},
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        contains: c => classes.has(c)
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k),
      addEventListener: () => {},
      querySelectorAll: () => [],
      focus: () => {}
    };
  };

  const els = new Map();
  for (const id of [
    'authGate', 'authGateForm', 'authTabSignIn', 'authTabSignUp', 'authSignUpFields',
    'authGateName', 'authGateStore', 'authGatePhone', 'authGateEmail', 'authGatePassword',
    'authConfirmWrap', 'authGateConfirm', 'authTogglePassword', 'authPasswordStrength',
    'authStrengthFill', 'authStrengthLabel', 'authSignInHelpers', 'authForgotBtn',
    'authGateMessage', 'authGateSubmit', 'topSignOutBtn', 'topUserBadge', 'status'
  ]) {
    els.set(id, makeEl(id));
  }

  const sandbox = {
    DAFTER_ENV: { isStaging: true },
    DafterSync: {
      signUpWithEmail: async () => ({ needsConfirmation: true, user: { id: 'qa-user-1' } }),
      getUser: async () => null
    },
    document: {
      querySelector: () => makeEl('appShell'),
      addEventListener: () => {},
      removeEventListener: () => {},
      contains: () => false
    },
    setTimeout,
    addEventListener: () => {},
    HTMLElement: function HTMLElement() {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(code, sandbox);
  assert.ok(sandbox.DafterAuthGate?.initAuthGate, 'DafterAuthGate module must register');

  sandbox.DafterAuthGate.initAuthGate({
    byId: id => els.get(id) || null,
    t: s => s,
    onSignedIn: async () => {},
    onSignedOut: async () => {}
  });

  // Switch to signup mode and fill valid fields
  els.get('authTabSignUp').onclick();
  els.get('authGateName').value = 'QA Staging User';
  els.get('authGateEmail').value = 'qa.confirm@example.com';
  els.get('authGatePassword').value = 'StrongPass!123';
  els.get('authGateConfirm').value = 'StrongPass!123';

  await els.get('authGateForm').onsubmit({ preventDefault: () => {} });

  const msgEl = els.get('authGateMessage');
  assert.equal(els.get('authTabSignIn').classList.contains('active'), true, 'must switch back to sign-in tab');
  assert.equal(els.get('authSignUpFields').hidden, true, 'must hide sign-up fields');
  assert.equal(msgEl.classList.contains('success'), true, 'confirmation message must keep .success class');
  assert.ok(msgEl.textContent.includes('تأكيد الحساب'), 'confirmation message must remain visible and not be cleared by setMode(signin)');
});

test('sync-engine never advances cursor from unordered Realtime events and reconciles on reload/reconnect', () => {
  const syncEngine = fs.readFileSync(path.join(REPO, 'sync-engine.js'), 'utf8');
  const rtStart = syncEngine.indexOf('function subscribeRealtime()');
  const rtEnd = syncEngine.indexOf('async function pushSingleOp(');
  assert.ok(rtStart > -1 && rtEnd > rtStart, 'subscribeRealtime block must exist');
  const rtBlock = syncEngine.slice(rtStart, rtEnd);

  assert.ok(!rtBlock.includes("'cursor:' + entity"), 'subscribeRealtime must NOT advance sync_meta cursor from unordered events');
  assert.ok(rtBlock.includes('deltaPullAll()'), 'subscribeRealtime must run deltaPullAll on SUBSCRIBED reconnect');
  assert.ok(syncEngine.includes('deltaPullAll({ full = false } = {})'), 'deltaPullAll must support full reconciliation mode');
  assert.ok(syncEngine.includes('deltaPullAll({ full: true })'), 'activateSignedInSession must run full background reconciliation on reload');
  assert.ok(syncEngine.includes('parsedMs - 5000'), 'incremental deltaPullAll must apply 5s overlap window');
});

test('editor supports invite-only email activation without password and flexible supplier contact', () => {
  const vm = require('node:vm');
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const appCode = fs.readFileSync(path.join(REPO, 'app.js'), 'utf8');
  const editorCode = fs.readFileSync(path.join(REPO, 'modules', 'editor-fields.js'), 'utf8');

  assert.ok(html.includes('name="activationType"'), 'index.html must include activationType selector');
  assert.ok(html.includes('value="invite"'), 'activationType must include invite-only option');
  assert.ok(!appCode.includes('أدخل رقم جوال المورّد أو رابط موقع أو واتساب صالح'), 'supplier contact must not block plain phone/handle/contact text');

  // Verify editor-fields hides and disables password when invite mode is selected
  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(editorCode, sandbox);

  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { id, hidden: false, disabled: false, textContent: '', value: '' });
    return nodes.get(id);
  };
  const fields = {
    type: { value: 'sale' },
    plan: { value: 'shared' },
    customPlan: { disabled: false, required: false },
    term: { value: 'duration' },
    unit: { value: 'months', disabled: false },
    duration: { value: '1', disabled: false, required: false },
    unitName: { value: '', disabled: false, required: false },
    unitDays: { value: '', disabled: false, required: false },
    endDate: { value: '', disabled: false, required: false, min: '' },
    date: { value: '2026-12-17' },
    time: { disabled: false },
    whatsapp: { required: false },
    saleDate: { required: false },
    title: { required: false },
    state: { disabled: false },
    currency: { value: 'USD' },
    salePrice: { value: '20' },
    wholesale: { value: '10' },
    amount: { value: '20' },
    paid: { value: '20' },
    activationType: { value: 'invite' },
    password: { disabled: false }
  };
  sandbox.DafterEditorFields.updateEditorFields({
    byId: node,
    form: { querySelectorAll: () => [] },
    fields,
    t: s => s,
    endDate: () => '2027-01-17',
    durationFromForm: () => ({ duration: '1', unit: 'months' }),
    profit: () => 10,
    payment: () => ({ due: 0 }),
    money: v => String(v)
  });

  assert.equal(node('passwordField').hidden, true, 'passwordField must hide in invite-only mode');
  assert.equal(fields.password.disabled, true, 'password input must be disabled in invite-only mode');
  assert.ok(node('emailFieldLabel').textContent.includes('دعوة'), 'email label must clarify invite-only mode');
});

test('inventory supports multi-subscriber shared accounts with one-click add-subscriber flow', () => {
  const appCode = fs.readFileSync(path.join(REPO, 'app.js'), 'utf8');
  const cssCode = fs.readFileSync(path.join(REPO, 'style.css'), 'utf8');
  assert.ok(appCode.includes('function renderInventory('), 'renderInventory must exist');
  assert.ok(appCode.includes('#new-from-stock/'), 'inventory cards must link to #new-from-stock/ flow');
  assert.ok(appCode.includes("route === 'new-from-stock'"), 'showRoute must handle new-from-stock route');
  assert.ok(cssCode.includes('.inventory-account-card'), 'style.css must style inventory account cards');
  const htmlCode = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  assert.ok(htmlCode.includes('id="existingCustomerPicker"'), 'editor must include existing customer picker dropdown');
  assert.ok(appCode.includes('function renderExistingCustomerOptions('), 'app.js must populate existing customer picker');
  assert.ok(appCode.includes('inventory-finance-bar'), 'inventory cards must render live cost-recovery finance bar');
  assert.ok(appCode.includes('inventory-quick-add'), 'inventory cards must include inline quick-add existing member form');
  assert.ok(appCode.includes('المتبقي لتغطية التكلفة'), 'inventory finance bar must compute remaining cost to recover');
});
