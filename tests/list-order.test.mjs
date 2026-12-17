import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInvoices, comparePayments } from '../src/lib/listOrder.ts';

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
