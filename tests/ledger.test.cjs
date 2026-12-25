const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadApplication() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(match, 'application script must exist');

  // Exercise the actual inline application code without booting Firebase or
  // touching any real user account / Firestore data.
  const script = match[1].replace(
    /const FIREBASE_CONFIGURED\s*=\s*firebaseConfig\.apiKey\s*!==\s*"YOUR_API_KEY";/,
    'const FIREBASE_CONFIGURED = false;'
  );
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, {
          style: {},
          textContent: '',
          innerHTML: '',
          value: '',
          disabled: false
        });
      }
      return elements.get(id);
    }
  };
  const sandbox = {
    document,
    window: { addEventListener() {} },
    navigator: { onLine: true },
    console,
    alert() {},
    confirm() { return true; },
    TextEncoder,
    Blob,
    URL,
    Date,
    Math,
    JSON,
    Intl,
    Number,
    String,
    Object,
    Array,
    Set,
    Map,
    RegExp,
    Error
  };
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox, { timeout: 2000 });
  return sandbox;
}

function accounts() {
  return {
    labour: [{ id: 'labour_1', name: 'Mason' }],
    material: [{ id: 'material_1', name: 'Cement' }],
    supplier: [{ id: 'supplier_1', name: 'Supplier One' }],
    client: [{ id: 'client_1', name: 'Client One' }]
  };
}

function transaction(id, section, accountId, subLedger, type, amount, linkGroupId, auto, createdAt, date = '2026-12-25') {
  return {
    id, date, section, accountId, subLedger, type, amount,
    notes: 'test', linkGroupId, auto, createdAt
  };
}

function baseLinkedState() {
  return {
    accounts: accounts(),
    profile: { name: '', business: '', phone: '', address: '' },
    transactions: [
      transaction('primary_1', 'material', 'material_1', null, 'Debit', 41000, 'group_1', false, 1),
      transaction('engineer_1', 'engineer', null, null, 'Debit', 41000, 'group_1', true, 2),
      transaction('client_1', 'client', 'client_1', 'project', 'Debit', 41000, 'group_1', true, 3),
      transaction('supplier_1', 'supplier', 'supplier_1', null, 'Debit', 41000, 'group_1', true, 4)
    ]
  };
}

function withRemoteConcurrentEntry(state) {
  return {
    ...JSON.parse(JSON.stringify(state)),
    transactions: [
      ...JSON.parse(JSON.stringify(state.transactions)),
      transaction('remote_entry', 'client', 'client_1', 'client', 'Credit', 10000, 'remote_group', false, 5, '2026-12-26')
    ]
  };
}

test('paise arithmetic avoids floating-point drift', () => {
  const app = loadApplication();
  const totals = app.totalsFromTransactions([
    { type: 'Credit', amount: 0.10 },
    { type: 'Credit', amount: 0.20 },
    { type: 'Debit', amount: 0.05 }
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(totals)), {
    credit: 0.30, debit: 0.05, balance: 0.25
  });
});

test('credit minus debit produces the correct closing balance', () => {
  const app = loadApplication();
  const totals = app.totalsFromTransactions([
    { type: 'Credit', amount: 300000 },
    { type: 'Debit', amount: 41000 }
  ]);
  assert.equal(totals.balance, 259000);
});

test('selected-date report carries the opening balance forward', () => {
  const app = loadApplication();
  const history = [
    transaction('old_credit', 'engineer', null, null, 'Credit', 300000, 'old_group', false, 1, '2026-12-24'),
    transaction('today_debit', 'engineer', null, null, 'Debit', 41000, 'debit_group', false, 2, '2026-12-25'),
    transaction('today_credit', 'engineer', null, null, 'Credit', 20000, 'credit_group', false, 3, '2026-12-25')
  ];
  const metrics = app.ledgerPeriodMetrics(history, '2026-12-25');
  assert.equal(metrics.opening, 300000);
  assert.equal(metrics.period.balance, -21000);
  assert.equal(metrics.closing, 279000);
});

test('overall business totals exclude automatic mirror rows', () => {
  const app = loadApplication();
  const linked = baseLinkedState();
  vm.runInContext('state = ' + JSON.stringify(linked), app);
  const totals = app.overallTotals();
  assert.equal(totals.debit, 41000);
  assert.equal(totals.balance, -41000);
});

test('normalization rejects orphaned and mismatched automatic mirrors', () => {
  const app = loadApplication();
  const valid = baseLinkedState();
  const orphan = { ...valid, transactions: [valid.transactions[1]] };
  assert.throws(() => app.normalizeStateShape(orphan), /Orphan linked transaction/);

  const mismatch = JSON.parse(JSON.stringify(valid));
  mismatch.transactions[1].amount = 41001;
  assert.throws(() => app.normalizeStateShape(mismatch), /does not match its original/);
});

test('normalization rejects unsafe imported IDs', () => {
  const app = loadApplication();
  const invalidAccount = baseLinkedState();
  invalidAccount.accounts.material[0].id = 'x"><img src=x>';
  assert.throws(() => app.normalizeStateShape(invalidAccount), /Invalid account ID/);

  const invalidTransaction = baseLinkedState();
  invalidTransaction.transactions[0].id = 'x"><script>';
  assert.throws(() => app.normalizeStateShape(invalidTransaction), /Invalid transaction ID/);

  const invalidGroup = baseLinkedState();
  invalidGroup.transactions[0].linkGroupId = 'x"><script>';
  assert.throws(() => app.normalizeStateShape(invalidGroup), /Invalid transaction link group ID/);
});

test('normalization rejects zero, negative and over-precision amounts', () => {
  const app = loadApplication();
  for (const amount of [0, -1, 1.234]) {
    const invalid = baseLinkedState();
    invalid.transactions[0].amount = amount;
    assert.throws(() => app.normalizeStateShape(invalid));
  }
});

test('concurrent remote entries survive a local deletion of one mirror', () => {
  const app = loadApplication();
  const base = baseLinkedState();
  const local = JSON.parse(JSON.stringify(base));
  local.transactions = local.transactions.filter(t => t.id !== 'supplier_1');
  const remote = withRemoteConcurrentEntry(base);
  const merged = app.mergeLocalChanges(base, local, remote);
  const ids = merged.transactions.map(t => t.id);
  assert.ok(ids.includes('primary_1'));
  assert.ok(ids.includes('engineer_1'));
  assert.ok(ids.includes('client_1'));
  assert.ok(!ids.includes('supplier_1'));
  assert.ok(ids.includes('remote_entry'));
});

test('deleting a primary transaction removes its mirror group but preserves unrelated remote entries', () => {
  const app = loadApplication();
  const base = baseLinkedState();
  const local = JSON.parse(JSON.stringify(base));
  local.transactions = [];
  const remote = withRemoteConcurrentEntry(base);
  const merged = app.mergeLocalChanges(base, local, remote);
  assert.deepEqual(merged.transactions.map(t => t.id), ['remote_entry']);
});

test('concurrent independent transactions are merged instead of overwritten', () => {
  const app = loadApplication();
  const base = {
    accounts: accounts(),
    profile: { name: '', business: '', phone: '', address: '' },
    transactions: []
  };
  const local = {
    ...JSON.parse(JSON.stringify(base)),
    transactions: [transaction('local_entry', 'engineer', null, null, 'Debit', 2000, 'local_group', false, 1)]
  };
  const remote = {
    ...JSON.parse(JSON.stringify(base)),
    transactions: [transaction('remote_entry', 'engineer', null, null, 'Credit', 1000, 'remote_group', false, 2)]
  };
  const merged = app.mergeLocalChanges(base, local, remote);
  assert.deepEqual(merged.transactions.map(t => t.id).sort(), ['local_entry', 'remote_entry']);
});

test('invalid calendar dates are rejected', () => {
  const app = loadApplication();
  assert.equal(app.isValidDateString('2026-02-28'), true);
  assert.equal(app.isValidDateString('2026-02-30'), false);
  assert.equal(app.isValidDateString('26-12-2026'), false);
});

test('Firestore size guard rejects a document before the hard service limit', () => {
  const app = loadApplication();
  const belowLimit = { payload: 'x'.repeat(890 * 1024) };
  const aboveLimit = { payload: 'x'.repeat(901 * 1024) };
  assert.ok(app.assertFirestoreDocumentSize(belowLimit) < 900 * 1024);
  assert.throws(
    () => app.assertFirestoreDocumentSize(aboveLimit),
    /approaching Firestore/
  );
});
