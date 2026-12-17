import type { Invoice, Payment, PaymentAllocation } from '../Config/types';

// Compare the calendar dates shown in the lists, ignoring time of day.
function day(date: Date) {
  return date.getFullYear() * 10000 + date.getMonth() * 100 + date.getDate();
}

export function comparePayments(a: Payment, b: Payment) {
  return (
    day(a.paymentDate ?? a.date) - day(b.paymentDate ?? b.date) ||
    day(a.date) - day(b.date) ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.paymentNo.localeCompare(b.paymentNo)
  );
}

const invoiceNumbers = new Intl.Collator('en', { numeric: true });

export function compareInvoices(a: Invoice, b: Invoice) {
  return (
    day(a.date) - day(b.date) ||
    invoiceNumbers.compare(a.invoiceNo, b.invoiceNo)
  );
}

// Allocation timestamps can be weeks later than the linked payment or invoice.
export async function newestLinkedFirst<T>(
  rows: PaymentAllocation[],
  field: 'invoiceId' | 'paymentId',
  load: (id: string) => Promise<T>,
  compare: (a: T, b: T) => number
) {
  if (rows.length < 2) return rows;
  const ids = [...new Set(rows.map((row) => row[field]))];
  const records = await Promise.allSettled(ids.map((id) => load(id)));
  const linked = new Map<string, T>();
  records.forEach((record, index) => {
    if (record.status === 'fulfilled') linked.set(ids[index], record.value);
  });

  // Keep allocations visible if a linked record is unavailable.
  return [...rows].sort((a, b) => {
    const left = linked.get(a[field]);
    const right = linked.get(b[field]);
    if (left === undefined) return right === undefined ? 0 : 1;
    if (right === undefined) return -1;
    return compare(right, left);
  });
}
