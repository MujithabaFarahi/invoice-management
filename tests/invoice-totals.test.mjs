import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  getFirestore,
  setDoc,
} from 'firebase/firestore';

// FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node --test tests/invoice-totals.test.mjs
const host = process.env.FIRESTORE_EMULATOR_HOST;
test(
  'invoice and currency totals move together',
  { skip: !host },
  async (t) => {
    assert.match(host, /^127\.0\.0\.1:\d+$/);
    const projectId = 'demo-invoice-' + crypto.randomUUID().slice(0, 8);
    const app = initializeApp({ projectId }, projectId);
    t.after(() => deleteApp(app));
    const db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', Number(host.split(':')[1]));

    // Use the real invoice functions with an isolated demo database.
    const { outputFiles } = await build({
      entryPoints: ['src/Config/firestore.ts'],
      bundle: true,
      write: false,
      format: 'esm',
      tsconfig: 'tsconfig.app.json',
      plugins: [
        {
          name: 'emulator',
          setup(b) {
            b.onResolve({ filter: /^\.\/firebase$/ }, () => ({
              path: 'db',
              namespace: 'test',
            }));
            b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
              contents: `import { getApp } from 'firebase/app';
            import { getFirestore } from 'firebase/firestore';
            export const db = getFirestore(getApp('${projectId}'));`,
            }));
            b.onResolve({ filter: /^firebase\// }, ({ path }) => ({
              path: import.meta.resolve(path),
              external: true,
            }));
          },
        },
      ],
    });
    const { getIssuedInvoiceCount, addInvoice, updateInvoice, deleteInvoice } = await import(
      'data:text/javascript;base64,' +
        Buffer.from(outputFiles[0].contents).toString('base64')
    );
    const ref = (id) => doc(db, 'invoices', id);
    const read = async (r) => (await getDoc(r)).data();
    const invoice = (totalAmount) => ({
      totalAmount,
      balance: totalAmount,
      amountPaid: 0,
      currency: 'JPY',
      status: 'pending',
      customerId: 'customer',
      foreignBankCharge: 0,
      localBankCharge: 0,
      recievedJPY: 0,
    });
    const jpy = doc(db, 'currencies', 'first');
    const usd = doc(db, 'currencies', 'second');
    const initial = {
      code: 'JPY',
      totalAmount: 100,
      amountPaid: 40,
      amountDue: 60,
    };
    await setDoc(jpy, initial);
    await setDoc(usd, { code: 'USD', totalAmount: 0, amountDue: 0 });
    await t.test('drafts contribute only when issued, exactly once', async () => {
      const empty = await read(usd);
      const draft = await addInvoice({ ...invoice(100), status: 'draft' });
      assert.deepEqual(await read(jpy), initial);
      await updateInvoice(draft, { currency: 'USD', totalAmount: 13246 });
      assert.equal((await read(ref(draft))).balance, 13246);
      assert.equal(await getIssuedInvoiceCount(), 0);
      assert.deepEqual(await read(jpy), initial);
      assert.deepEqual(await read(usd), empty);
      await deleteInvoice(draft);
      assert.deepEqual(await read(usd), empty);

      const id = await addInvoice({ ...invoice(0), status: 'draft' });
      await updateInvoice(id, { totalAmount: 200 });
      assert.deepEqual(await read(jpy), initial);
      await updateInvoice(id, { status: 'pending' });
      await updateInvoice(id, { status: 'pending' });
      assert.equal(await getIssuedInvoiceCount(), 1);
      assert.deepEqual(await read(jpy), {
        ...initial,
        totalAmount: 300,
        amountDue: 260,
      });
      await deleteInvoice(id);
      assert.deepEqual(await read(jpy), initial);
    });
    const [a, b] = await Promise.all([
      addInvoice(invoice(150)),
      addInvoice(invoice(200)),
    ]);
    assert.deepEqual(await read(jpy), {
      ...initial,
      totalAmount: 450,
      amountDue: 410,
    });
    await updateInvoice(a, { totalAmount: 125 });
    await updateInvoice(a, { remarks: 'No change to totals' });
    assert.equal((await read(ref(a))).balance, 125);
    assert.deepEqual(await read(jpy), {
      ...initial,
      totalAmount: 425,
      amountDue: 385,
    });
    await assert.rejects(updateInvoice(a, { currency: 'EUR' }), /EUR/);
    assert.equal((await read(ref(a))).currency, 'JPY');
    assert.deepEqual(await read(jpy), {
      ...initial,
      totalAmount: 425,
      amountDue: 385,
    });
    await updateInvoice(a, { currency: 'USD', totalAmount: 10.25 });
    assert.deepEqual(await read(usd), {
      code: 'USD',
      totalAmount: 10.25,
      amountDue: 10.25,
    });
    await deleteInvoice(b);
    await deleteInvoice(a);
    assert.deepEqual(await read(jpy), initial);
    assert.deepEqual(await read(usd), {
      code: 'USD',
      totalAmount: 0,
      amountDue: 0,
    });
    assert.equal(await read(ref(a)), undefined);
    await setDoc(ref('partial'), {
      ...invoice(100),
      amountPaid: 40,
      balance: 60,
      status: 'partially_paid',
    });
    await updateInvoice('partial', { remarks: 'Keep payments' });
    await setDoc(ref('legacy'), {
      currency: 'JPY',
      totalAmount: 0,
      balance: 0,
      status: 'draft',
    });
    await updateInvoice('legacy', {
      foreignBankCharge: 0,
      localBankCharge: 0,
      recievedJPY: 0,
    });
    assert.equal((await read(ref('legacy'))).localBankCharge, 0);
    await deleteInvoice('legacy');
    await assert.rejects(updateInvoice('partial', invoice(100)), /allocations/);
    await assert.rejects(deleteInvoice('partial'), /allocations/);
    assert.equal((await read(ref('partial'))).balance, 60);
    assert.deepEqual(await read(jpy), initial);
  }
);
