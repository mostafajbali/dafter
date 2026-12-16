const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');

const mime = {
  '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'
};
const root = path.resolve(__dirname, '..');
let server;
let serveLegacyWorker = false;
let base = process.env.DAFTER_TEST_URL;
let browser;

before(async () => {
  if (!base) {
    server = createServer(async (request, response) => {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const file = pathname === '/' ? 'index.html' : pathname.slice(1);
      const type = mime[path.extname(file)];
      const isAllowedAsset = /^assets\/ibm-plex-sans-arabic-(?:400|500|600|700)-(?:arabic|latin)\.woff2$/.test(file) ||
        /^modules\/[\w-]+\.js$/.test(file) ||
        ['assets/noto-sans-arabic.woff2', 'assets/dashboard-welcome.webp', 'vendor/supabase.js'].includes(file);
      if (!type || (!/^[\w.-]+$/.test(file) && !isAllowedAsset)) {
        response.writeHead(404).end();
        return;
      }
      try {
        let content = await readFile(path.join(root, file));
        if (serveLegacyWorker && file === 'sw.js') {
          content = content.toString().replace(/dafter-shell-v\d+/, 'dafter-shell-v17-fixture');
        }
        response.writeHead(200, { 'Content-Type': type }).end(content);
      } catch {
        response.writeHead(404).end();
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = 'http://127.0.0.1:' + server.address().port + '/';
  }
  browser = await chromium.launch({ executablePath: process.env.DAFTER_CHROMIUM });
});

after(async () => {
  await browser?.close();
  if (server) {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test('dashboard stays readable across screen sizes', async () => {
  const page = await browser.newPage();
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('#renewalsEmpty').waitFor();
    assert((await page.evaluate(() => document.fonts.load('14px "Noto Sans Arabic"', 'العربية').then(fonts => fonts.length))) > 0);
    assert.equal(await page.locator('#paymentDueGroup').isVisible(), false);
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [fragment, screen] of [['dashboard', 'dashboard'], ['customers', 'customers'], ['inventory', 'inventory'], ['reports', 'reports'], ['new', 'editor']]) {
        await page.goto(new URL('#' + fragment, base).href);
        await page.locator('#' + screen).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, fragment);
      }
    }
    await page.goto(new URL('#dashboard', base).href);
    const sidebar = await page.locator('.sidebar').boundingBox();
    const welcome = await page.locator('.dashboard-welcome').boundingBox();
    const stats = await page.locator('#dashboard .stats').boundingBox();
    const renewals = await page.locator('#reminders').boundingBox();
    const payments = await page.locator('#payments').boundingBox();
    assert(sidebar.x >= welcome.x + welcome.width, 'Arabic navigation should sit to the right');
    assert(welcome.y + welcome.height <= stats.y && stats.y + stats.height <= renewals.y);
    assert.equal(await page.locator('#workspaceTitle').textContent(), 'لوحة التحكم');
    assert.equal(renewals.y, payments.y, 'renewals and payments should share a desktop row');
    assert(renewals.x > payments.x, 'renewals should start the row in Arabic');
    await page.locator('#languagePicker').selectOption('en');
    assert.equal(await page.locator('#workspaceTitle').textContent(), 'Dashboard');
    assert((await page.locator('#reminders').boundingBox()).x < (await page.locator('#payments').boundingBox()).x);
    assert((await page.locator('.sidebar').boundingBox()).x < (await page.locator('.dashboard-welcome').boundingBox()).x);
    await page.locator('#languagePicker').selectOption('ar');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(new URL('#dashboard', base).href);
    const mobileRenewals = await page.locator('#reminders').boundingBox();
    const mobilePayments = await page.locator('#payments').boundingBox();
    assert(mobileRenewals.y + mobileRenewals.height <= mobilePayments.y);

    const navigation = await page.locator('nav').boundingBox();
    const brand = await page.locator('.brand').boundingBox();
    const heading = await page.locator('#dashboardTitle').boundingBox();
    assert(brand.y + brand.height <= navigation.y, 'navigation should sit below the brand');
    assert(navigation.y + navigation.height <= heading.y, 'navigation should sit above the dashboard');
    assert.equal(await page.locator('nav a').count(), 7);
    assert.equal(await page.locator('.footer-contact').getAttribute('href'), 'https://wa.me/972595845086');
    await page.locator('.footer-contact img').evaluate(image => image.decode());
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('a new customer appears in the dashboard and customer search', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.clock.setFixedTime(new Date('2026-12-09T12:00:00Z'));
    await page.goto(base);
    await page.locator('#renewalsEmpty').waitFor();
    await page.locator('#add').click();
    await page.locator('[name=whatsapp]').fill('0790000000');
    await page.locator('[name=duration]').fill('2');
    await page.locator('[name=unit]').selectOption('days');
    await page.locator('[name=salePrice]').fill('10');
    await page.locator('[name=paid]').fill('4');
    await page.locator('#form [type=submit]').click();
    await page.locator('#detailTitle').getByText('0790000000', { exact: true }).waitFor();
    await page.locator('.detail-payments').getByRole('heading', { name: 'الدفعات' }).waitFor();
    await page.locator('.detail-payments').getByText('مدفوع جزئياً', { exact: true }).waitFor();
    await page.locator('nav a[href="#dashboard"]').click();
    await page.locator('#reminderList').getByText('0790000000', { exact: true }).waitFor();
    await page.locator('#paymentList').getByText('0790000000', { exact: true }).waitFor();
    assert.equal(await page.locator('#renewalsEmpty').isVisible(), false);
    await page.locator('nav a[href="#customers"]').click();
    await page.locator('#search').fill('0790000000');
    await page.locator('#records').getByText('0790000000', { exact: true }).waitFor();
    await page.reload();
    await page.locator('#records').getByText('0790000000', { exact: true }).waitFor();
    await page.locator('nav a[href="#dashboard"]').click();
    const settle = page.locator('#paymentList').getByRole('button', { name: 'تم الدفع' });
    page.once('dialog', dialog => dialog.dismiss());
    await settle.click();
    assert(await settle.isVisible());
    page.once('dialog', dialog => dialog.accept());
    await settle.click();
    await page.locator('#status').getByText('تم حفظ السداد الكامل.').waitFor();
    await page.locator('#paymentDueGroup').waitFor({ state: 'hidden' });
    await page.reload();
    await page.locator('#recentList').getByText('0790000000', { exact: true }).click();
    await page.locator('.detail-payments').getByText('مدفوع', { exact: true }).waitFor();
  } finally {
    await page.close();
  }
});

async function addTestCustomer(page, phone = '0790000001') {
  await page.locator('#add').click();
  await page.locator('[name=whatsapp]').fill(phone);
  await page.locator('#form [type=submit]').click();
  await page.waitForURL('**/#customer/phone-' + phone);
  await page.locator('#detailTitle').getByText(phone, { exact: true }).waitFor();
}

test('language and direction persist while customer input and data keep their meaning', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(base);
    await page.locator('#renewalsEmpty').waitFor();
    await page.locator('#add').click();
    await page.locator('[name=whatsapp]').fill('0790000002');
    await page.locator('#languagePicker').selectOption('en');
    await page.getByRole('heading', { name: 'Add customer and subscription' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('dir'), 'ltr');
    assert.equal(await page.locator('[name=whatsapp]').inputValue(), '0790000002');
    await page.getByRole('button', { name: 'Save record' }).click();
    await page.locator('#detailTitle').getByText('0790000002', { exact: true }).waitFor();
    assert.equal(await page.locator('#workspaceTitle').textContent(), 'Customer details');
    await page.getByRole('heading', { name: 'Shared subscription' }).waitFor();
    await page.reload();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await page.getByRole('heading', { name: 'Shared subscription' }).waitFor();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const tab of ['dashboard', 'customers', 'inventory', 'tasks', 'reports', 'cloud', 'new']) {
        await page.goto(new URL('#' + tab, base).href);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, tab);
        const title = page.locator('#workspaceTitle');
        assert.equal(await title.textContent(), await page.locator('.screen:not([hidden]) h1').textContent());
        assert(await title.isVisible());
        const controls = await page.locator('.workspace-controls').boundingBox();
        const label = await title.boundingBox();
        assert(label.y + label.height <= controls.y || label.x + label.width <= controls.x,
          'the title and controls should not overlap');
      }
    }
    await page.locator('#languagePicker').selectOption('ar');
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
    await page.getByRole('heading', { name: 'إضافة عميل واشتراك' }).waitFor();
  } finally {
    await page.close();
  }
});

test('keyboard users can skip navigation and focus the destination heading', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(base);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'skip-link');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'main-content');
    await page.locator('nav a[href="#customers"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement.id === 'customersTitle');
    await page.locator('#add').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement.id === 'formTitle');
  } finally {
    await page.close();
  }
});

async function waitForOfflineShell(page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
}

test('installed shell, translations, and records work offline', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(base);
    await page.locator('#renewalsEmpty').waitFor();
    await page.locator('#languagePicker').selectOption('en');
    await waitForOfflineShell(page);
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
    await addTestCustomer(page, '0790000003');
    await page.reload();
    await page.locator('#detailTitle').getByText('0790000003', { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Shared subscription' }).waitFor();
    await page.locator('#languagePicker').selectOption('ar');
    await page.getByRole('heading', { name: 'اشتراك مشترك' }).waitFor();
  } finally {
    await context.close();
  }
});

test('concurrent edits to an encrypted record surface a conflict and preserve both copies', async () => {
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  let remote;
  let updates = 0;
  const passphrase = 'fictional test encryption phrase';
  try {
    for (const context of contexts) {
      await context.route('https://czqwrwxegpsdkrrlvwyg.supabase.co/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        let response;
        if (url.pathname === '/auth/v1/token') response = { access_token: 'mock', refresh_token: 'mock', expires_in: 3600 };
        else if (url.pathname === '/auth/v1/user') response = { id: 'fictional-user' };
        else if (url.pathname.endsWith('/dafter_cloud_backups')) {
          if (request.method() === 'GET') response = remote ? [remote] : [];
          else {
            remote = request.postDataJSON();
            updates++;
            response = [remote];
          }
        } else return route.abort();
        await route.fulfill({ json: response });
      });
    }
    const [first, second] = await Promise.all(contexts.map(context => context.newPage()));
    async function signIn(page) {
      await page.goto(new URL('#cloud', base).href);
      await page.locator('#cloudEmail').fill('fictional@example.com');
      await page.locator('#cloudLoginPassword').fill('fictional-password');
      await page.locator('#cloudSignIn button').click();
      await page.locator('#cloudAccount').waitFor();
    }
    async function sync(page, result) {
      await page.goto(new URL('#cloud', base).href);
      await page.locator('#cloudRemember').uncheck();
      await page.locator('#cloudPassphrase').fill(passphrase);
      await page.locator('#cloudSyncForm button').first().click();
      await page.locator('#cloudStatus').getByText(result).waitFor();
    }
    await signIn(first);
    await addTestCustomer(first);
    await first.goto(new URL('#new-stock', base).href);
    await first.locator('[name=title]').fill('Cloud inventory fixture');
    await first.locator('[name=password]').fill('cloud-inventory-test-password');
    await first.locator('#form [type=submit]').click();
    await first.locator('#inventoryList').getByText('Cloud inventory fixture').waitFor();
    await sync(first, /تمت المزامنة/);
    await signIn(second);
    await sync(second, /تمت المزامنة/);
    await second.goto(new URL('#inventory', base).href);
    await second.locator('#inventoryList').getByText('Cloud inventory fixture').waitFor();
    const detail = new URL('#customer/phone-0790000001', base).href;
    for (const [page, notes] of [[first, 'Local edit one'], [second, 'Local edit two']]) {
      await page.reload();
      await page.goto(detail);
      await page.getByRole('link', { name: 'تعديل', exact: true }).click();
      await page.locator('[name=notes]').fill(notes);
      await page.locator('#form [type=submit]').click();
      await page.getByText(notes, { exact: true }).waitFor();
    }
    await sync(second, /تمت المزامنة/);
    await first.locator('#languagePicker').selectOption('en');
    await sync(first, /same record changed on two devices/);
    assert.equal(updates, 2);
    assert.equal(JSON.stringify(remote).includes('Local edit'), false);
    const decoded = await second.evaluate(({ payload, phrase }) => decryptBackup(payload, phrase), { payload: remote.payload, phrase: passphrase });
    assert.equal(decoded.records.find(record => record.type === 'sale').notes, 'Local edit two');
    assert.equal(decoded.records.find(record => record.type === 'stock').password, 'cloud-inventory-test-password');
    assert.equal(JSON.stringify(remote).includes('cloud-inventory-test-password'), false);
    await first.goto(detail);
    await first.getByText('Local edit one', { exact: true }).waitFor();
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test('service worker update replaces only the shell cache and preserves a saved customer', { skip: Boolean(process.env.DAFTER_TEST_URL) }, async () => {
  const context = await browser.newContext();
  try {
    serveLegacyWorker = true;
    let page = await context.newPage();
    await page.goto(base);
    await waitForOfflineShell(page);
    await addTestCustomer(page, '0790000004');
    assert((await page.evaluate(() => caches.keys())).includes('dafter-shell-v17-fixture'));

    serveLegacyWorker = false;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting));
    await page.close();
    page = await context.newPage();
    await page.goto(new URL('#customer/phone-0790000004', base).href);
    await page.locator('#detailTitle').getByText('0790000004', { exact: true }).waitFor();
    const expected = (await readFile(path.join(root, 'sw.js'), 'utf8')).match(/dafter-shell-v\d+/)[0];
    await page.waitForFunction(async name => {
      const keys = await caches.keys();
      return keys.includes(name) && !keys.includes('dafter-shell-v17-fixture') && Boolean(navigator.serviceWorker.controller);
    }, expected);
    await context.setOffline(true);
    await page.reload();
    await page.locator('#detailTitle').getByText('0790000004', { exact: true }).waitFor();
  } finally {
    serveLegacyWorker = false;
    await context.close();
  }
});

test('required-field messages follow the selected language', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(new URL('#new', base).href);
    const phone = page.locator('[name=whatsapp]');
    const submit = page.locator('#form [type=submit]');
    await submit.click();
    assert.equal(await phone.evaluate(input => input.validationMessage), 'هذا الحقل مطلوب.');
    await page.locator('#languagePicker').selectOption('en');
    await submit.click();
    assert.equal(await phone.evaluate(input => input.validationMessage), 'This field is required.');
    await phone.fill('0790000005');
    await submit.click();
    await page.locator('#detailTitle').getByText('0790000005', { exact: true }).waitFor();
  } finally {
    await page.close();
  }
});

test('subscription edits, payment, renewal, reporting, and deletion work together', async () => {
  const page = await browser.newPage({ timezoneId: 'UTC' });
  try {
    const errors = [];
    const failedAssets = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('response', response => {
      if (response.url().startsWith(base) && response.status() >= 400) failedAssets.push(response.status());
    });
    await page.clock.setFixedTime(new Date('2026-12-09T12:00:00Z'));
    await page.goto(base);
    await page.locator('#renewalsEmpty').waitFor();
    await page.locator('#languagePicker').selectOption('en');
    await page.locator('#add').click();
    await page.locator('[name=whatsapp]').fill('0790000099');
    await page.locator('[name=duration]').fill('2');
    await page.locator('[name=unit]').selectOption('days');
    await page.locator('[name=wholesale]').fill('40');
    await page.locator('[name=salePrice]').fill('75');
    await page.locator('[name=currency]').fill('USD');
    await page.locator('[name=paid]').fill('20');
    await page.locator('#form [type=submit]').click();
    await page.locator('.detail-payments').getByText('Partially paid', { exact: true }).waitFor();
    await page.locator('nav a[href="#dashboard"]').click();
    await page.locator('#paymentList a[href^="#edit/"]').click();
    await page.locator('[name=paid]').fill('75');
    await page.locator('[name=title]').fill('Updated service');
    await page.locator('#form [type=submit]').click();
    await page.locator('.detail-payments').getByText('Paid', { exact: true }).waitFor();
    await page.locator('.detail-card').getByText('Updated service', { exact: true }).waitFor();
    await page.locator('nav a[href="#reports"]').click();
    await page.locator('#reportResults .facts > div').filter({ has: page.getByText('Profit', { exact: true }) }).getByText('35', { exact: true }).waitFor();
    await page.locator('#reportFrom').fill('2026-12-10');
    await page.locator('#reportResults .empty').waitFor();
    await page.locator('nav a[href="#dashboard"]').click();
    assert.equal(await page.locator('#paymentDueGroup').isVisible(), false);
    await page.locator('#reminders a[href^="#renew/"]').click();
    await page.getByRole('heading', { name: 'Renew subscription', exact: true }).waitFor();
    assert.equal(await page.locator('[name=date]').inputValue(), '2026-12-11');
    assert.equal(await page.locator('[name=paid]').inputValue(), '');
    await page.locator('#form [type=submit]').click();
    await page.locator('.detail-card').nth(1).waitFor();
    assert.equal(await page.locator('.detail-card').count(), 2);
    for (let remaining = 2; remaining > 0; remaining--) {
      page.once('dialog', dialog => dialog.accept());
      await page.locator('.detail-card').first().getByRole('button', { name: 'Delete', exact: true }).click();
      await page.locator('.detail-card').nth(remaining - 1).waitFor({ state: 'hidden' });
    }
    await page.locator('#customers').waitFor();
    await page.locator('#search').fill('0790000099');
    await page.locator('#records .empty').waitFor();
    assert.deepEqual(failedAssets, []);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('tasks can be created, completed, edited and deleted', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(base);
    await page.locator('#renewalsEmpty').waitFor();
    await page.locator('#languagePicker').selectOption('en');
    await page.locator('nav a[href="#tasks"]').click();
    await page.locator('#tasks a[href="#new-task"]').click();
    await page.locator('[name=title]').fill('First test task');
    await page.locator('#form [type=submit]').click();
    await page.locator('#taskList').getByText('First test task', { exact: true }).waitFor();
    await page.locator('#taskList a[href^="#edit/"]').click();
    await page.locator('[name=title]').fill('Completed test task');
    await page.locator('[name=state]').selectOption('done');
    await page.locator('#form [type=submit]').click();
    await page.locator('#taskList').getByText('Completed test task', { exact: true }).waitFor();
    await page.locator('nav a[href="#dashboard"]').click();
    assert.equal(await page.locator('#done').textContent(), '1');
    await page.locator('nav a[href="#tasks"]').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#taskList').getByRole('button', { name: 'Delete', exact: true }).click();
    await page.locator('#taskList .empty').waitFor();
  } finally {
    await page.close();
  }
});

test('denied cloud sign-in preserves the signed-out state', async () => {
  const page = await browser.newPage();
  try {
    let refused;
    await page.route('https://czqwrwxegpsdkrrlvwyg.supabase.co/**', async route => {
      refused = new URL(route.request().url()).pathname;
      await route.fulfill({ status: 401, json: { message: 'Fixture denied access' } });
    });
    await page.goto(new URL('#cloud', base).href);
    await page.locator('#cloudEmail').fill('denied@example.test');
    await page.locator('#cloudLoginPassword').fill('fictional-password');
    await page.locator('#cloudSignIn button').click();
    await page.waitForFunction(() => document.getElementById('cloudStatus').textContent.trim() &&
      !document.querySelector('#cloudSignIn button').disabled);
    assert.equal(refused, '/auth/v1/token');
    assert(await page.locator('#cloudSignIn').isVisible());
    assert.equal(await page.locator('#cloudAccount').isVisible(), false);
    assert.equal(await page.evaluate(() => localStorage.getItem('dafter-cloud-session')), null);
  } finally {
    await page.close();
  }
});


test('multi-unit inventory subscriptions can be saved and reused without credentials or payment data', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(base);
    await page.locator('#renewalsEmpty').waitFor();
    await page.locator('nav a[href="#inventory"]').click();
    await page.locator('#inventory a[href="#new-stock"]').click();
    await page.locator('[name=title]').fill('Private test inventory');
    await page.locator('[name=plan]').selectOption('private');
    await page.locator('[name=date]').fill('2026-01-31');
    await page.locator('[name=duration]').fill('3');
    await page.locator('#expiryPreview').getByText(/2026-04-30/).waitFor();
    await page.locator('[name=supplier]').fill('Test supplier');
    await page.locator('[name=currency]').fill('USD');
    await page.locator('[name=wholesale]').fill('25');
    await page.locator('[name=email]').fill('inventory@example.test');
    await page.locator('[name=password]').fill('test-only-password');
    await page.locator('#form button[type=submit]').click();
    await page.locator('#inventoryList').getByText('Private test inventory').waitFor();
    await page.locator('#inventory a[href="#new-stock"]').click();
    await page.locator('[name=title]').fill('Shared test inventory');
    await page.locator('[name=unit]').selectOption('custom');
    await page.locator('[name=date]').fill('2026-01-31');
    await page.locator('[name=duration]').fill('2');
    await page.locator('[name=unitName]').fill('أسبوع');
    await page.locator('[name=unitDays]').fill('7');
    await page.locator('#expiryPreview').getByText(/2026-02-14/).waitFor();
    await page.locator('#form button[type=submit]').click();
    await page.locator('#inventoryList').getByText('Shared test inventory').waitFor();
    await page.reload();
    await page.locator('#inventoryList').getByText('Private test inventory').waitFor();
    await page.locator('#inventoryList .list-row').filter({ hasText: 'Shared test inventory' }).getByRole('link', { name: 'تعديل' }).click();
    assert.equal(await page.locator('[name=unitName]').inputValue(), 'أسبوع');
    assert.equal(await page.locator('[name=unitDays]').inputValue(), '7');
    assert.equal(await page.locator('[name=duration]').inputValue(), '2');
    await page.locator('#add').click();
    const reuse = page.locator('#reuseSubscription');
    const value = await reuse.locator('option').filter({ hasText: 'Private test inventory' }).getAttribute('value');
    await reuse.selectOption(value);
    assert.equal(await page.locator('[name=duration]').inputValue(), '3');
    assert.equal(await page.locator('[name=plan]').inputValue(), 'private');
    assert.equal(await page.locator('[name=supplier]').inputValue(), 'Test supplier');
    assert.equal(await page.locator('[name=currency]').inputValue(), 'USD');
    assert.equal(await page.locator('[name=wholesale]').inputValue(), '25');
    for (const name of ['whatsapp', 'email', 'password', 'paid']) {
      assert.equal(await page.locator(`[name=${name}]`).inputValue(), '');
    }
    assert.equal(await page.locator('#customersCount').textContent(), '0');
  } finally {
    await page.close();
  }
});

test('demo data, financial charts, partial payments, report breakdowns, and deduplicated expiry alerts work together', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 844 } });
  try {
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(new URL('#cloud', base).href);
    await page.locator('#loadDemoDataBtn').waitFor({ state: 'visible' });
    await page.locator('#loadDemoDataBtn').click();
    await page.locator('#status').getByText('تم تحميل البيانات التجريبية الاصطناعية بنجاح.').waitFor();

    // Dashboard charts & alerts
    await page.goto(new URL('#dashboard', base).href);
    await page.locator('#dashboardChart .chart-bar-row').first().waitFor();
    assert.equal(await page.locator('#customersCount').textContent(), '3');
    await page.locator('#alertsList .alert-row.unread').first().waitFor();
    const initialUnread = Number(await page.locator('#alertsUnreadBadge').textContent());
    assert.ok(initialUnread >= 1, 'Expected at least 1 unread expiry alert');
    await page.locator('#markAllAlertsRead').click();
    assert.equal(await page.locator('#alertsUnreadBadge').textContent(), '');
    await page.reload();
    await page.locator('#dashboardChart .chart-bar-row').first().waitFor();
    assert.equal(await page.locator('#alertsUnreadBadge').textContent(), '', 'Read alert state must persist across reload');

    // Reports breakdowns by service, supplier, and customer
    await page.goto(new URL('#reports', base).href);
    await page.locator('#reportByService .financial-row').first().waitFor();
    await page.locator('#reportBySupplier .financial-row').first().waitFor();
    await page.locator('#reportByCustomer .financial-row').first().waitFor();

    // Partial payment on customer detail without double-counting
    await page.goto(new URL('#customers', base).href);
    await page.locator('#records a').filter({ hasText: 'أحمد العتيبي' }).click();
    await page.locator('.inline-payment-form input[type=number]').fill('5');
    await page.locator('.inline-payment-form button[type=submit]').click();
    await page.locator('#status').getByText('تم تسجيل الدفعة.').waitFor();
    await page.locator('#detailContent .customer-kpi-strip').getByText(/15\s*USD/).waitFor();
    await page.locator('#detailContent .detail-card').getByText(/15\s*USD/).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('dark mode toggle, mobile bottom bar, expense editing, and sync diagnostics work cleanly', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 844 } });
  try {
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(base);
    await page.locator('#themeToggle').waitFor();

    // Desktop hides mobile bottom bar
    assert.equal(await page.locator('.mobile-bottom-bar').isVisible(), false);

    // Dark mode toggles, updates meta theme-color, and persists across reload
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#163e31');
    await page.locator('#themeToggle').click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#091310');
    await page.reload();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#091310');

    // Mobile viewport shows bottom navigation bar without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator('.mobile-bottom-bar').isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

    // Expense create + edit
    await page.goto(new URL('#expenses', base).href);
    await page.locator('#expenseTitleInput').fill('إعلان فيسبوك');
    await page.locator('#expenseAmountInput').fill('12');
    await page.locator('#expenseCurrencyInput').fill('USD');
    await page.locator('#expenseForm button[type=submit]').click();
    await page.locator('#expensesList').getByText('إعلان فيسبوك').waitFor();
    await page.locator('#expensesList .list-row').first().getByRole('button', { name: 'تعديل' }).click();
    await page.locator('#expenseTitleInput').fill('إعلان إنستغرام');
    await page.locator('#expenseAmountInput').fill('18');
    await page.locator('#expenseForm button[type=submit]').click();
    await page.locator('#expensesList').getByText('إعلان إنستغرام').waitFor();

    // Sync diagnostics card renders in #cloud
    await page.goto(new URL('#cloud', base).href);
    await page.locator('#syncDiagnosticsCard .sync-diag-item').first().waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('two-device relational sync: Browser 1 syncs customer & offline expense to Browser 2 with zero duplicates', async () => {
  const tables = { customers: new Map(), suppliers: new Map(), subscriptions: new Map(), payments: new Map(), expenses: new Map(), tasks: new Map() };
  const flushOrder = [];
  const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 844 } });
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const installSupabaseMock = async ctx => {
    await ctx.route('https://czqwrwxegpsdkrrlvwyg.supabase.co/**', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname === '/auth/v1/user') {
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'test-owner-uuid', email: 'test@mojital.local' }) });
        return;
      }
      if (url.pathname === '/auth/v1/token') {
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ access_token: 'mock-access', refresh_token: 'mock-refresh', expires_in: 3600, user: { id: 'test-owner-uuid' } }) });
        return;
      }
      const match = url.pathname.match(/^\/rest\/v1\/(customers|suppliers|subscriptions|payments|expenses|tasks)$/);
      if (match) {
        const tbl = match[1];
        const store = tables[tbl];
        if (req.method() === 'GET') {
          const rows = Array.from(store.values()).sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)));
          await route.fulfill({ contentType: 'application/json', body: JSON.stringify(rows) });
          return;
        }
        if (req.method() === 'POST' || req.method() === 'PATCH') {
          const body = req.postDataJSON();
          const items = Array.isArray(body) ? body : [body];
          const saved = [];
          for (const item of items) {
            const existing = store.get(item.id);
            const row = {
              ...(existing || {}),
              ...item,
              owner_id: 'test-owner-uuid',
              version: existing ? (existing.version || 1) + 1 : 1,
              updated_at: new Date(Date.now() + flushOrder.length * 10).toISOString()
            };
            store.set(row.id, row);
            flushOrder.push(tbl);
            saved.push(row);
          }
          const accept = req.headers()['accept'] || '';
          const payload = accept.includes('vnd.pgrst.object+json') ? saved[0] : saved;
          await route.fulfill({ status: req.method() === 'POST' ? 201 : 200, contentType: 'application/json', body: JSON.stringify(payload) });
          return;
        }
      }
      await route.fulfill({ contentType: 'application/json', body: '[]' });
    });
  };

  try {
    await Promise.all([installSupabaseMock(ctx1), installSupabaseMock(ctx2)]);
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();
    const errors = [];
    page1.on('pageerror', e => errors.push('P1: ' + e.message));
    page2.on('pageerror', e => errors.push('P2: ' + e.message));

    await Promise.all([page1.goto(base), page2.goto(base)]);
    await Promise.all([page1.locator('#renewalsEmpty').waitFor(), page2.locator('#renewalsEmpty').waitFor()]);

    const mockSession = { access_token: 'mock-access', refresh_token: 'mock-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600 };
    await page1.evaluate(s => window.DafterSync.initSupabaseClient(s), mockSession);
    await page2.evaluate(s => window.DafterSync.initSupabaseClient(s), mockSession);

    // 1. Browser 1 adds a customer & subscription -> auto-flushes to cloud in FK order
    await addTestCustomer(page1, '0790009999');
    await page1.evaluate(() => window.DafterSync.flushOutbox());
    assert.ok(tables.customers.size === 1, 'Customer must sync to cloud');
    assert.ok(tables.subscriptions.size === 1, 'Subscription must sync to cloud');
    const custIdx = flushOrder.indexOf('customers');
    const subIdx = flushOrder.indexOf('subscriptions');
    assert.ok(custIdx !== -1 && subIdx !== -1 && custIdx < subIdx, 'customers must flush before subscriptions (FK order)');

    // 2. Browser 2 pulls delta -> customer appears automatically on mobile Browser 2
    await page2.evaluate(() => window.DafterSync.deltaPullAll());
    await page2.goto(new URL('#customers', base).href);
    await page2.locator('#records').getByText('0790009999').waitFor();

    // 3. Browser 1 goes OFFLINE, adds an expense -> stays queued in outbox -> comes ONLINE -> flushes with zero duplicates
    await ctx1.setOffline(true);
    await page1.goto(new URL('#expenses', base).href);
    await page1.locator('#expenseTitleInput').fill('مصروف أوفلاين متزامن');
    await page1.locator('#expenseAmountInput').fill('25');
    await page1.locator('#expenseCurrencyInput').fill('USD');
    await page1.locator('#expenseForm button[type=submit]').click();
    await page1.locator('#expensesList').getByText('مصروف أوفلاين متزامن').waitFor();
    assert.equal(tables.expenses.size, 0, 'Offline expense must wait in outbox while offline');

    await ctx1.setOffline(false);
    await page1.evaluate(() => window.DafterSync.flushOutbox());
    assert.equal(tables.expenses.size, 1, 'Offline expense must flush automatically when back online');

    // Re-running flushOutbox produces zero duplicates
    await page1.evaluate(() => window.DafterSync.flushOutbox());
    assert.equal(tables.expenses.size, 1, 'Outbox must not duplicate flushed expense');

    // Browser 2 receives the synced expense automatically
    await page2.evaluate(() => window.DafterSync.deltaPullAll());
    await page2.goto(new URL('#expenses', base).href);
    await page2.locator('#expensesList').getByText('مصروف أوفلاين متزامن').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all([ctx1.close(), ctx2.close()]);
  }
});
