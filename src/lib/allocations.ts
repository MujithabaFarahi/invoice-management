import type { Invoice, Payment, SelectedInvoice } from '../Config/types';

export type Funds = Pick<
  Payment,
  | 'amount'
  | 'exchangeRate'
  | 'foreignBankCharge'
  | 'localBankCharge'
  | 'amountInJPY'
>;
export type Split = Pick<
  SelectedInvoice,
  'invoiceId' | 'allocatedAmount' | 'foreignBankCharge' | 'localBankCharge'
>;
export const round = (n: number) => Number(n.toFixed(2));
export const convert = (amount: number, rate: number) =>
  Math.floor((Math.round(amount * 100) * Math.round(rate * 100)) / 10000);

export function calculate(funds: Funds, splits: Split[]) {
  const {
    amount,
    exchangeRate: rate,
    foreignBankCharge: f,
    localBankCharge: l,
    amountInJPY: net,
  } = funds;
  let error = '';
  const valid = (n: number) => Number.isFinite(n) && n >= 0 && round(n) === n;
  if (![amount, rate, f, l, net].every(valid) || !amount || !rate || f > amount)
    error = 'Check the payment amount, exchange rate and bank charges.';
  const seen = new Set<string>();
  const rows = splits
    .map((s) => {
      if (seen.has(s.invoiceId)) error = 'Each invoice can appear only once.';
      seen.add(s.invoiceId);
      const {
        allocatedAmount: a,
        foreignBankCharge: foreign,
        localBankCharge: local,
      } = s;
      const recievedJPY = round(convert(a - foreign, rate) - local);
      if (
        ![a, foreign, local, recievedJPY].every(valid) ||
        foreign > a ||
        (!a && (foreign || local))
      )
        error = 'Each allocation must cover its assigned charges.';
      return { ...s, recievedJPY };
    })
    .filter((s) => s.allocatedAmount > 0);
  const allocatedAmount = round(
    rows.reduce((v, s) => v + s.allocatedAmount, 0)
  );
  const remaining = round(amount - allocatedAmount);
  const foreignLeft = round(
    f - rows.reduce((v, s) => v + s.foreignBankCharge, 0)
  );
  const localLeft = round(l - rows.reduce((v, s) => v + s.localBankCharge, 0));
  let netLeft = round(net - rows.reduce((v, s) => v + s.recievedJPY, 0));
  if (remaining < 0) error = 'Allocations exceed the payment.';
  else if (foreignLeft < 0 || localLeft < 0)
    error = 'Assigned charges exceed the payment charges.';
  else if (!remaining && (foreignLeft || localLeft))
    error = 'Assign all bank charges to finish allocating this payment.';
  else if (
    remaining < foreignLeft ||
    convert(remaining - foreignLeft, rate) < localLeft
  )
    error =
      'Assign more charges to invoices so the remainder covers the unassigned charges.';
  else if (!remaining && rows.length) {
    // Distribute only the yen lost to flooring individual conversions.
    const adjustment = rows.reduce((largest, row) =>
      row.recievedJPY > largest.recievedJPY ? row : largest
    );
    if (
      Math.abs(round(net - (convert(amount - f, rate) - l))) > 1 ||
      adjustment.recievedJPY + netLeft < 0
    )
      error =
        'The converted total differs from the recorded receipt. Check the exchange rate.';
    else {
      adjustment.recievedJPY = round(adjustment.recievedJPY + netLeft);
      netLeft = 0;
    }
  } else if (netLeft < 0) error = 'Assigned receipts exceed the payment.';
  return {
    rows,
    allocatedAmount,
    remaining,
    foreignLeft,
    localLeft,
    netLeft,
    error,
  };
}

type Contribution = Split & { recievedJPY: number };
export function invoiceChange(
  i: Invoice,
  before?: Contribution,
  after?: Contribution
) {
  const adjust = (value: number, k: keyof Omit<Contribution, 'invoiceId'>) => {
    const result = round((value ?? 0) - (before?.[k] ?? 0) + (after?.[k] ?? 0));
    if (!Number.isFinite(result) || result < 0)
      throw Error(
        'Inconsistent totals on ' +
          i.invoiceNo +
          '. Refresh and review the invoice.'
      );
    return result;
  };
  const amountPaid = adjust(i.amountPaid, 'allocatedAmount');
  const balance = round(i.totalAmount - amountPaid);
  if (
    balance < 0 ||
    !Number.isFinite(balance) ||
    i.status === 'draft' ||
    round(i.totalAmount - i.amountPaid) !== i.balance
  )
    throw Error('Check the current balance of ' + i.invoiceNo + '.');
  return {
    amountPaid,
    balance,
    status: balance === 0 ? 'paid' : amountPaid ? 'partially_paid' : 'pending',
    foreignBankCharge: adjust(i.foreignBankCharge, 'foreignBankCharge'),
    localBankCharge: adjust(i.localBankCharge, 'localBankCharge'),
    recievedJPY: adjust(i.recievedJPY, 'recievedJPY'),
  };
}
