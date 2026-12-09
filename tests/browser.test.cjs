const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');

const mime = {
  '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json'
};
const root = path.resolve(__dirname, '..');
let server;
let base = process.env.DAFTER_TEST_URL;
let browser;

before(async () => {
  if (!base) {
    server = createServer(async (request, response) => {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const file = pathname === '/' ? 'index.html' : pathname.slice(1);
      const type = mime[path.extname(file)];
      if (!type || !/^[\w.-]+$/.test(file)) {
        response.writeHead(404).end();
        return;
      }
      try {
        const content = await readFile(path.join(root, file));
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
    assert.equal(await page.locator('#paymentDueGroup').isVisible(), false);
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [fragment, screen] of [['dashboard', 'dashboard'], ['customers', 'customers'], ['reports', 'reports'], ['new', 'editor']]) {
        await page.goto(new URL('#' + fragment, base).href);
        await page.locator('#' + screen).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, fragment);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(new URL('#dashboard', base).href);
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
