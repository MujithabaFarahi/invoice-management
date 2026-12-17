import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Run the actual transaction callback against isolated documents, without Firebase credentials.
const { outputFiles } = await build({
  entryPoints: ['src/Config/paymentWrites.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  plugins: [
    {
      name: 'memory',
      setup(b) {
        b.onResolve({ filter: /^(firebase\/firestore|\.\/firebase)$/ }, () => ({
          path: 'store',
          namespace: 'memory',
        }));
        b.onLoad({ filter: /.*/, namespace: 'memory' }, () => ({
          contents: `
 export const db=globalThis.testStore
 export const collection=(_,name)=>name,query=()=>{},where=()=>{},increment=n=>({delta:n})
 export const doc=(c,t,id)=>id?t+'/'+id:c+'/'+crypto.randomUUID()
 export const getDocs=async()=>({size:1,docs:[{ref:'currencies/JPY'}]})
 export async function runTransaction(_,fn){
 const data=structuredClone(db)
 await fn({get:async ref=>({id:ref.split('/')[1],ref,data:()=>data[ref],exists:()=>!!data[ref]}),
 set:(ref,v)=>data[ref]=v,delete:ref=>delete data[ref],
 update:(ref,v)=>{for(const [k,n] of Object.entries(v))data[ref][k]=n?.delta!==undefined?(data[ref][k]??0)+n.delta:n}})
 for(const k in db)delete db[k]
 Object.assign(db,data)
 }
 `,
        }));
      },
    },
  ],
});
const invoice = {
  customerId: 'c',
  currency: 'JPY',
  amountPaid: 0,
  balance: 10000,
  totalAmount: 10000,
  status: 'pending',
};
const db = (globalThis.testStore = {
  'customers/c': { amountInJPY: 0 },
  'currencies/JPY': { amountDue: 20000, amountPaid: 0 },
  'invoices/a': { ...invoice, invoiceNo: 'a' },
  'invoices/b': { ...invoice, invoiceNo: 'b' },
});
const { writePayment } = await import(
  'data:text/javascript;base64,' +
    Buffer.from(outputFiles[0].contents).toString('base64')
);
const old = () =>
  Object.entries(db)
    .filter(([k]) => k.startsWith('paymentAllocations/'))
    .map(([k, v]) => ({ ...v, id: k.split('/')[1] }));
test('record, partially allocate, move, clear and delete without duplicating receipts', async () => {
  let p = await writePayment(
    'create',
    {
      id: 'p',
      customerId: 'c',
      currency: 'JPY',
      amount: 10000,
      amountInJPY: 9000,
      exchangeRate: 1,
      foreignBankCharge: 600,
      localBankCharge: 400,
    },
    []
  );
  assert.equal(p.unassignedForeign, 600);
  assert.equal(db['currencies/JPY'].amountDue, 20000);
  const first = p;
  const row = {
    invoiceId: 'a',
    allocatedAmount: 5000,
    foreignBankCharge: 600,
    localBankCharge: 400,
  };
  p = await writePayment('edit', p, [row], []);
  assert.equal(db['invoices/a'].balance, 5000);
  await assert.rejects(writePayment('edit', first, [], []), /changed/);
  p = await writePayment(
    'edit',
    p,
    [{ ...row, allocatedAmount: 10000, invoiceId: 'b' }],
    old()
  );
  assert.equal(db['invoices/a'].status, 'pending');
  assert.equal(db['invoices/a'].localBankCharge, 0);
  assert.equal(db['invoices/b'].status, 'paid');
  assert.equal(db['invoices/b'].recievedJPY, 9000);
  assert.equal(db['currencies/JPY'].amountDue, 10000);
  assert.equal(old().length, 1);
  p = await writePayment('edit', p, [], old());
  assert.equal(db['customers/c'].amountInJPY, 9000);
  assert.equal(db['currencies/JPY'].amountDue, 20000);
  assert.equal(db['currencies/JPY'].localBankCharge, 400);
  assert.equal(old().length, 0);
  p = await writePayment('edit', p, [row], []);
  await writePayment('delete', p, [], old());
  assert.equal(db['customers/c'].amountInJPY, 0);
  assert.equal(db['currencies/JPY'].amountDue, 20000);
  assert.equal(db['currencies/JPY'].foreignBankCharge, 0);
  assert.equal(db['invoices/a'].balance, 10000);
  assert.equal(old().length, 0);
});
