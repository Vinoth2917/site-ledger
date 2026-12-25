import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';

const projectId = 'demo-site-ledger-rules';
const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules }
  });
});

after(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

test('an authenticated owner can read and write their legacy ledger', async () => {
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'siteLedgers/alice'), { profile: { name: 'Alice' } });
  });

  const db = testEnv.authenticatedContext('alice').firestore();
  const legacyRef = doc(db, 'siteLedgers/alice');
  assert.equal((await assertSucceeds(getDoc(legacyRef))).data().profile.name, 'Alice');
  await assertSucceeds(setDoc(legacyRef, { profile: { name: 'Alice Updated' } }));
});

test('a user cannot read or overwrite another users legacy ledger', async () => {
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'siteLedgers/alice'), { balance: 9000 });
  });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const aliceLedger = doc(bobDb, 'siteLedgers/alice');
  await assertFails(getDoc(aliceLedger));
  await assertFails(setDoc(aliceLedger, { balance: 0 }));
});

test('an authenticated owner can use the V2 metadata, accounts and transaction collections', async () => {
  const db = testEnv.authenticatedContext('alice').firestore();
  await assertSucceeds(setDoc(doc(db, 'siteLedgerV2/alice'), {
    schemaVersion: 2,
    migrationState: 'complete',
    profile: { name: 'Alice' }
  }));
  await assertSucceeds(setDoc(doc(db, 'siteLedgerV2/alice/accounts/material_1'), {
    id: 'material_1',
    section: 'material',
    name: 'Cement'
  }));
  await assertSucceeds(setDoc(doc(db, 'siteLedgerV2/alice/transactions/tx_1'), {
    id: 'tx_1',
    type: 'Debit',
    amount: 1250
  }));

  assert.equal((await assertSucceeds(getDoc(doc(db, 'siteLedgerV2/alice')))).data().schemaVersion, 2);
  assert.equal((await assertSucceeds(getDoc(doc(db, 'siteLedgerV2/alice/accounts/material_1')))).data().name, 'Cement');
  assert.equal((await assertSucceeds(getDoc(doc(db, 'siteLedgerV2/alice/transactions/tx_1')))).data().amount, 1250);
});

test('a user cannot read or write another users V2 root or subcollections', async () => {
  await testEnv.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'siteLedgerV2/alice'), { schemaVersion: 2 });
    await setDoc(doc(db, 'siteLedgerV2/alice/accounts/material_1'), { name: 'Cement' });
    await setDoc(doc(db, 'siteLedgerV2/alice/transactions/tx_1'), { amount: 100 });
  });

  const bobDb = testEnv.authenticatedContext('bob').firestore();
  for (const path of [
    'siteLedgerV2/alice',
    'siteLedgerV2/alice/accounts/material_1',
    'siteLedgerV2/alice/transactions/tx_1'
  ]) {
    await assertFails(getDoc(doc(bobDb, path)));
    await assertFails(setDoc(doc(bobDb, path), { hacked: true }));
  }
});

test('unauthenticated clients cannot access either storage schema', async () => {
  const db = testEnv.unauthenticatedContext().firestore();
  for (const path of [
    'siteLedgers/alice',
    'siteLedgerV2/alice',
    'siteLedgerV2/alice/accounts/material_1',
    'siteLedgerV2/alice/transactions/tx_1'
  ]) {
    await assertFails(getDoc(doc(db, path)));
    await assertFails(setDoc(doc(db, path), { unauthenticated: true }));
  }
});

test('an authenticated owner cannot access an arbitrary users collection', async () => {
  const db = testEnv.authenticatedContext('alice').firestore();
  await assertFails(setDoc(doc(db, 'privateData/alice'), { secret: 'not allowed' }));
  await assertFails(getDoc(doc(db, 'privateData/alice')));
});


test('legacy ledger remains readable but cannot be changed during or after migration', async () => {
  const db = testEnv.authenticatedContext('alice').firestore();
  const legacyRef = doc(db, 'siteLedgers/alice');

  for (const migrationState of ['copying', 'complete']) {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'siteLedgers/alice'), { legacyBalance: 1000 });
      await setDoc(doc(context.firestore(), 'siteLedgerV2/alice'), {
        schemaVersion: 2,
        migrationState
      });
    });

    assert.equal((await assertSucceeds(getDoc(legacyRef))).data().legacyBalance, 1000);
    await assertFails(setDoc(legacyRef, { legacyBalance: 0 }));
  }
});
