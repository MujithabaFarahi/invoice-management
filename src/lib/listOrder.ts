import type { Invoice, Payment } from '../Config/types';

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
