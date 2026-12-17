import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate, invoiceChange, convert } from '../src/lib/allocations.ts';

const payment = {
  amount: 10000,
  foreignBankCharge: 3000,
  localBankCharge: 4000,
  exchangeRate: 1,
  amountInJPY: 3000,
};
const row = (
  invoiceId,
  allocatedAmount,
  foreignBankCharge = 0,
  localBankCharge = 0
) => ({ invoiceId, allocatedAmount, foreignBankCharge, localBankCharge });
test('unallocated cash and charges remain available', () => {
  const r = calculate(payment, []);
  assert.equal(r.error, '');
  assert.deepEqual(
    [r.remaining, r.foreignLeft, r.localLeft, r.netLeft],
    [10000, 3000, 4000, 3000]
  );
});
test('partial allocations reserve enough cash for remaining fees', () => {
  const r = calculate(payment, [row('a', 2500)]);
  assert.equal(r.error, '');
  assert.deepEqual([r.remaining, r.netLeft], [7500, 500]);
  assert.ok(calculate(payment, [row('a', 3500)]).error);
});
test('split charges reconcile, duplicates and negative or excessive amounts fail', () => {
  const r = calculate(payment, [
    row('a', 4000, 1000, 2000),
    row('b', 6000, 2000, 2000),
  ]);
  assert.equal(r.error, '');
  assert.deepEqual(
    r.rows.map((x) => x.recievedJPY),
    [1000, 2000]
  );
  for (const rows of [
    [row('a', 10000)],
    [row('a', 10001, 3000, 4000)],
    [row('a', 1), row('a', 1)],
    [row('a', 100, -1)],
    [row('a', 100, 200)],
    [row('a', 8000, 3100, 4000)],
  ])
    assert.ok(calculate(payment, rows).error);
});
test('partial reversal reopens a paid invoice, preserves other payments and rejects overpayment', () => {
  const i = {
    totalAmount: 12000,
    amountPaid: 12000,
    balance: 0,
    status: 'paid',
    foreignBankCharge: 3000,
    localBankCharge: 4000,
    recievedJPY: 5000,
  };
  const before = calculate(payment, [row('a', 10000, 3000, 4000)]).rows[0];
  assert.deepEqual(invoiceChange(i, before), {
    balance: 10000,
    amountPaid: 2000,
    status: 'partially_paid',
    foreignBankCharge: 0,
    localBankCharge: 0,
    recievedJPY: 2000,
  });
  assert.throws(() => invoiceChange(i, undefined, before));
});
test('fractional foreign exchange reconciles to recorded JPY, rejects material differences', () => {
  assert.equal(convert(2150, 142.64), 306676);
  const p = {
    ...payment,
    amount: 10,
    exchangeRate: 150.19,
    amountInJPY: 1501,
    foreignBankCharge: 0,
    localBankCharge: 0,
  };
  const rows = [row('a', 5), row('b', 5)];
  const result = calculate(p, rows);
  assert.equal(result.error, '');
  assert.equal(
    result.rows.reduce((n, r) => n + r.recievedJPY, 0),
    1501
  );
  assert.ok(calculate({ ...p, amountInJPY: 1600 }, rows).error);
});
