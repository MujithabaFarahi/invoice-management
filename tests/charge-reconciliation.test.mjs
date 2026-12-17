import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileCharges } from '../src/lib/chargeReconciliation.ts';

const record = (currency, foreignBankCharge, localBankCharge = 0) => ({
  id: currency, currency, foreignBankCharge, localBankCharge,
});
const allocation = ({ id, foreignBankCharge, localBankCharge }) => ({
  invoiceId: id, paymentId: id, foreignBankCharge, localBankCharge,
});

test('FBC stays in each currency and assigned LBC is always JPY', () => {
  const invoices = [
    record('JPY', 48000, 131500),
    record('USD', 1200, 75000),
    record('EUR', 0),
  ];
  const payments = [...invoices];
  payments[1] = {
    ...record('USD', 1205, 75100), unassignedForeign: 5, unassignedLocal: 100,
  };
  const { rows } = reconcileCharges(invoices, payments, invoices.map(allocation));
  assert.ok(rows.every(r => r.matched));
  assert.deepEqual(rows.map(r => [r.type, r.currency, r.invoices]), [
    ['FBC', 'EUR', 0], ['FBC', 'JPY', 48000], ['FBC', 'USD', 1200],
    ['LBC', 'JPY', 206500],
  ]);
});

test('opposite one-cent discrepancies cannot cancel across currencies', () => {
  const invoices = [record('USD', 1), record('EUR', 1)];
  const payments = [record('USD', 1.01), record('EUR', 0.99)];
  const { rows } = reconcileCharges(invoices, payments, invoices.map(allocation));
  assert.equal(rows.filter(r => !r.matched).length, 2);
});

test('missing and conflicting links are flagged without guessing currency', () => {
  const records = [record('JPY', 0), record('USD', 0)];
  const links = ['missing', 'USD'].map(invoiceId => ({
    ...allocation(record('JPY', 50)), invoiceId,
  }));
  const { rows, invalidLinks } = reconcileCharges(records, records, links);
  assert.deepEqual(invalidLinks, links);
  assert.ok(rows.every(r => r.allocations === 0));
});
