const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const legacyState = {
  accounts: {
    labour: [{ id: 'labour_1', name: 'Mason' }],
    material: [{ id: 'material_1', name: 'Cement' }],
    supplier: [{ id: 'supplier_1', name: 'Supplier One' }],
    client: [{ id: 'client_1', name: 'Client One' }]
  },
  profile: { name: 'UI Tester', business: 'Test Firm', phone: '', address: '' },
  transactions: [
    {
      id: 'material_primary',
      date: '2026-12-25',
      section: 'material',
      accountId: 'material_1',
      subLedger: null,
      type: 'Debit',
      amount: 41000,
      notes: 'Test purchase',
      linkGroupId: 'material_group',
      auto: false,
      createdAt: 1
    },
    {
      id: 'engineer_mirror',
      date: '2026-12-25',
      section: 'engineer',
      accountId: null,
      subLedger: null,
      type: 'Debit',
      amount: 41000,
      notes: 'Test purchase',
      linkGroupId: 'material_group',
      auto: true,
      createdAt: 2
    }
  ]
};

const fakeFirebase = [
  '(() => {',
  '  const data = ' + JSON.stringify(legacyState) + ';',
  "  const uid = 'playwright-user';",
  '  const snapshot = value => ({',
  '    exists: value !== undefined,',
  '    metadata: { fromCache: false },',
  '    data: () => value === undefined ? undefined : JSON.parse(JSON.stringify(value)),',
  '    ref: { set: () => Promise.resolve() }',
  '  });',
  '  const authApi = {',
  "    onAuthStateChanged(callback) { setTimeout(() => callback({ uid, displayName: 'UI Test User', photoURL: null }), 0); return () => {}; },",
  '    signOut: () => Promise.resolve(),',
  '    signInWithPopup: () => Promise.resolve()',
  '  };',
  '  function collection(name) {',
  '    return { doc(documentId) {',
  "      const value = name === 'siteLedgers' && documentId === uid ? data : undefined;",
  '      const snap = snapshot(value);',
  '      return {',
  '        get: async () => snap,',
  '        onSnapshot(first, second) { const callback = typeof first === "function" ? first : second; setTimeout(() => callback(snap), 0); return () => {}; },',
  '        set: async () => {}',
  '      };',
  '    }};',
  '  }',
  '  const firestoreApi = { enablePersistence: () => Promise.resolve(), collection };',
  '  const authFactory = () => authApi;',
  '  authFactory.GoogleAuthProvider = function GoogleAuthProvider() {};',
  '  window.firebase = { initializeApp() {}, auth: authFactory, firestore: () => firestoreApi };',
  '})();'
].join('\n');

let server;
let browser;

test('Site Ledger renders safely and remains usable across mobile, tablet and desktop widths', {
  timeout: 90000
}, async t => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    if (pathname !== '/' && pathname !== '/index.html') {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const serverUrl = 'http://127.0.0.1:' + server.address().port;

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.route('https://cdnjs.cloudflare.com/ajax/libs/firebase/9.23.0/firebase-app-compat.js', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: fakeFirebase })
  );
  await page.route('https://cdnjs.cloudflare.com/ajax/libs/firebase/9.23.0/firebase-auth-compat.js', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
  );
  await page.route('https://cdnjs.cloudflare.com/ajax/libs/firebase/9.23.0/firebase-firestore-compat.js', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
  );
  await page.route('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.XLSX = {};' })
  );
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.route('https://fonts.gstatic.com/**', route => route.abort());

  await page.goto(serverUrl, { waitUntil: 'domcontentloaded' });
  await page.locator('#signInGate').waitFor({ state: 'hidden' });
  await page.getByText('Database migration required', { exact: true }).waitFor();

  assert.equal(await page.locator('#appRoot').isVisible(), true);
  assert.equal(await page.locator('#legacyReadOnlyContent').getAttribute('inert'), '');
  assert.equal(await page.locator('#sidebar').getAttribute('inert'), '');
  assert.equal(await page.getByRole('button', { name: 'Back up & migrate database' }).isEnabled(), true);

  for (const width of [320, 360, 375, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(40);
    const metrics = await page.evaluate(() => ({
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      main: document.getElementById('mainContent').clientWidth
    }));
    assert.ok(
      metrics.document <= metrics.viewport + 1,
      'unexpected page-level horizontal overflow at ' + width + 'px: ' + JSON.stringify(metrics)
    );
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#ribbonSummary').click();
  await page.getByText('Database migration required', { exact: true }).waitFor();
  assert.ok((await page.locator('#mainContent').innerText()).length > 80);

  await page.locator('#ribbonAll').click();
  await page.getByText('Database migration required', { exact: true }).waitFor();
  assert.ok((await page.locator('#mainContent').innerText()).includes('All Entries'));

  await page.locator('#ribbonProfile').click();
  await page.getByText('Database migration required', { exact: true }).waitFor();
  assert.ok((await page.locator('#mainContent').innerText()).includes('My Profile'));


  // Move the already-booted page into a disposable in-memory V2 ledger.
  // This exercises the real Daily Entry DOM and handlers without Firebase writes.
  await page.evaluate(() => {
    state = {
      accounts: {
        labour: [{ id: 'labour_1', name: 'Mason' }],
        material: [{ id: 'material_1', name: 'Cement' }],
        supplier: [{ id: 'supplier_1', name: 'Supplier One' }],
        client: [{ id: 'client_1', name: 'Client One' }]
      },
      profile: { name: 'UI Tester', business: 'Test Firm', phone: '', address: '' },
      transactions: []
    };
    loaded = true;
    storageMode = 'v2';
    dataIntegrityBlocked = false;
    activeView = 'entry';
    dateFilter = '2026-12-26';
    pendingClientType = 'Credit';
    pendingLabourType = 'Credit';
    pendingMaterialType = 'Credit';
    pendingSupplierType = 'Credit';
    pendingEngineerType = 'Credit';
    saveState = async () => true;
    window.__alerts = [];
    window.alert = message => window.__alerts.push(String(message));
    window.confirm = () => true;
    render();
  });

  // Changing Credit/Debit calls setEntryType(), which re-renders the form.
  // Set the intended types before entering values so the re-render cannot clear them.
  for (const sectionIndex of [1, 2, 3, 4]) {
    await page.locator('.type-toggle').nth(sectionIndex).getByRole('button', { name: 'Debit' }).click();
  }
  await page.locator('#de_date').fill('2026-12-26');
  await page.locator('#de_client_account').selectOption('client_1:project');
  await page.locator('#de_client_amount').fill('10');
  await page.locator('#de_labour_account').selectOption('labour_1');
  await page.locator('#de_labour_amount').fill('10');
  await page.locator('#de_material_account').selectOption('material_1');
  await page.locator('#de_material_amount').fill('10');
  await page.locator('#de_supplier_account').selectOption('supplier_1');
  await page.locator('#de_supplier_amount').fill('10');
  await page.locator('#de_engineer_amount').fill('10');
  await page.getByRole('button', { name: 'Save entries' }).click();

  const savedLedger = await page.evaluate(() => ({
    transactions: state.transactions,
    totals: overallTotals(),
    alerts: window.__alerts
  }));
  assert.equal(savedLedger.transactions.filter(tx => !tx.auto).length, 5, JSON.stringify(savedLedger));
  assert.equal(savedLedger.transactions.filter(tx => tx.auto).length, 6);
  assert.equal(savedLedger.totals.credit, 10);
  assert.equal(savedLedger.totals.debit, 40);
  assert.equal(savedLedger.totals.balance, -30);

  // Deleting a linked primary through the rendered All Entries table must
  // remove its Engineer and client-project mirrors as one linked group.
  await page.evaluate(() => goTo('all'));
  const labourRow = page.locator('tr').filter({ hasText: 'Mason' }).first();
  await labourRow.locator('.del-btn').click();
  const afterDelete = await page.evaluate(() => ({
    transactions: state.transactions,
    totals: overallTotals()
  }));
  assert.equal(afterDelete.transactions.some(tx => tx.section === 'labour'), false);
  assert.equal(afterDelete.transactions.some(tx => tx.auto && tx.section === 'engineer' && tx.notes.includes('Labour:')), false);
  assert.equal(afterDelete.transactions.filter(tx => !tx.auto).length, 4);
  assert.equal(afterDelete.totals.credit, 10);
  assert.equal(afterDelete.totals.debit, 30);
  assert.equal(afterDelete.totals.balance, -20);

  assert.deepEqual(pageErrors, [], 'the browser must not report uncaught application errors');
  await page.close();
});

test.after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});
