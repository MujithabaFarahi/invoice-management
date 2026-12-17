import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInvoices, comparePayments, newestLinkedFirst } from '../src/lib/listOrder.ts';

const date = (day, hour = 0) => new Date(2025, 10, day, hour);

test('payments sort by sent day, received day, then creation time', () => {
  const payment = (paymentNo, sent, received, created) => ({
    paymentNo,
    paymentDate: sent,
    date: date(received),
    createdAt: date(created),
  });
  const payments = [
    payment('C', date(21), 26, 30),
    payment('B', date(21, 17), 26, 29),
    payment('D', date(24), 25, 28),
    payment('E', undefined, 27, 28),
    payment('A', date(21, 21), 25, 30),
  ];
  assert.deepEqual(
    payments.sort(comparePayments).map((p) => p.paymentNo),
    ['A', 'B', 'C', 'D', 'E']
  );
});

test('invoice dates take priority and same-day numbers sort numerically', () => {
  const invoices = [
    { invoiceNo: '10', date: date(10) },
    { invoiceNo: '2', date: date(10, 18) },
    { invoiceNo: '11', date: date(9) },
  ];
  assert.deepEqual(
    invoices.sort(compareInvoices).map((i) => i.invoiceNo),
    ['11', '2', '10']
  );
});

test('linked invoices display newest first and missing records stay visible', async () => {
  const rows = ['old', 'missing', 'new'].map((invoiceId) => ({ invoiceId }));
  const sorted = await newestLinkedFirst(
    rows,
    'invoiceId',
    async (id) => {
      if (id === 'missing') throw new Error('Missing invoice');
      return { invoiceNo: id, date: date(id === 'new' ? 25 : 21) };
    },
    compareInvoices
  );
  assert.deepEqual(sorted, [rows[2], rows[0], rows[1]]);
});

test('linked payments use the newest sent date before receipt date', async () => {
  const rows = [{ paymentId: 'old' }, { paymentId: 'new' }];
  const sorted = await newestLinkedFirst(
    rows,
    'paymentId',
    async (id) => ({
      paymentDate: date(id === 'new' ? 25 : 21),
      date: date(id === 'new' ? 26 : 28),
    }),
    comparePayments
  );
  assert.deepEqual(sorted, [rows[1], rows[0]]);
});
