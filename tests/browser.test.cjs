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
      if (!type || (!/^[\w.-]+$/.test(file) && !['assets/noto-sans-arabic.woff2', 'assets/dashboard-welcome.webp'].includes(file))) {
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
  if (server) await new Promise(resolve => server.close(resolve));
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
      for (const [fragment, screen] of [['dashboard', 'dashboard'], ['customers', 'customers'], ['reports', 'reports'], ['new', 'editor']]) {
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
    assert.equal(renewals.y, payments.y, 'renewals and payments should share a desktop row');
    assert(renewals.x > payments.x, 'renewals should start the row in Arabic');
    await page.locator('#languagePicker').selectOption('en');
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
    assert.equal(await page.locator('nav a').count(), 4);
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
    await page.getByRole('heading', { name: 'Shared monthly subscription' }).waitFor();
    await page.reload();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await page.getByRole('heading', { name: 'Shared monthly subscription' }).waitFor();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const tab of ['dashboard', 'customers', 'tasks', 'reports', 'cloud', 'new']) {
        await page.goto(new URL('#' + tab, base).href);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, tab);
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
    await page.getByRole('heading', { name: 'Shared monthly subscription' }).waitFor();
    await page.locator('#languagePicker').selectOption('ar');
    await page.getByRole('heading', { name: 'اشتراك شهري مشترك' }).waitFor();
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
    await sync(first, /تمت المزامنة/);
    await signIn(second);
    await sync(second, /تمت المزامنة/);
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
    assert.equal(decoded.records[0].notes, 'Local edit two');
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
