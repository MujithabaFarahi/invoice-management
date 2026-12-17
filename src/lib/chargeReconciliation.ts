import type { Invoice, Payment, PaymentAllocation } from '../Config/types';
import { toFixed2 } from './utils.ts';

export const assigned = (p: Payment) => ({
  foreignBankCharge: toFixed2(
    (p.foreignBankCharge ?? 0) - (p.unassignedForeign ?? 0)
  ),
  localBankCharge: toFixed2(
    (p.localBankCharge ?? 0) - (p.unassignedLocal ?? 0)
  ),
});

const emptyTotals = () => ({ invoices: 0, payments: 0, allocations: 0 });
type Totals = ReturnType<typeof emptyTotals>;

export function reconcileCharges(
  invoices: Invoice[],
  payments: Payment[],
  allocations: PaymentAllocation[]
) {
  const foreign = new Map<string, Totals>();
  const local = emptyTotals();
  const invoiceCodes = new Map(invoices.map(i => [i.id, i.currency]));
  const paymentCodes = new Map(payments.map(p => [p.id, p.currency]));
  const invalidLinks: PaymentAllocation[] = [];

  function add(
    source: keyof Totals,
    currency: string,
    charges: Pick<PaymentAllocation, 'foreignBankCharge' | 'localBankCharge'>
  ) {
    const totals = foreign.get(currency) ?? emptyTotals();
    totals[source] = toFixed2(totals[source] + (charges.foreignBankCharge ?? 0));
    foreign.set(currency, totals);
    local[source] = toFixed2(local[source] + (charges.localBankCharge ?? 0));
  }

  for (const invoice of invoices) add('invoices', invoice.currency, invoice);
  for (const payment of payments) add('payments', payment.currency, assigned(payment));
  for (const allocation of allocations) {
    // Allocations have no currency field. Both linked records must agree.
    const currency = paymentCodes.get(allocation.paymentId);
    if (!currency || currency !== invoiceCodes.get(allocation.invoiceId)) {
      invalidLinks.push(allocation);
      continue;
    }
    add('allocations', currency, allocation);
  }

  const rows = [
    ...Array.from(foreign, ([currency, totals]) => ({
      type: 'FBC', currency, ...totals,
    })).sort((a, b) => a.currency.localeCompare(b.currency)),
    { type: 'LBC', currency: 'JPY', ...local },
  ].map(row => ({
    ...row,
    matched: row.invoices === row.payments && row.invoices === row.allocations,
  }));
  return { rows, invalidLinks };
}
