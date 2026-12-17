import {
  collection,
  doc,
  getDocs,
  query,
  where,
  runTransaction,
  increment,
} from 'firebase/firestore';
import { db } from './firebase';
import type { Invoice, Payment, PaymentAllocation } from './types';
import {
  calculate,
  invoiceChange,
  round,
  type Split,
} from '../lib/allocations';

export async function writePayment(
  mode: 'create' | 'edit' | 'delete',
  p: Payment,
  splits: Split[],
  old: PaymentAllocation[] = []
) {
  const result = calculate(p, splits);
  if (mode !== 'delete' && result.error) throw Error(result.error);
  const currencies = await getDocs(
    query(collection(db, 'currencies'), where('code', '==', p.currency))
  );
  if (currencies.size !== 1)
    throw Error('Check the currency record before saving.');
  const payment = doc(db, 'payments', p.id);
  const previous = new Map(old.map((a) => [a.invoiceId, a]));
  const next = new Map(result.rows.map((a) => [a.invoiceId, a]));
  const ids = [...new Set([...previous.keys(), ...next.keys()])];
  const stale = 'This payment changed. Reload the page before saving.';
  await runTransaction(db, async (tx) => {
    const current = await tx.get(payment);
    if (mode === 'create') {
      if (current.exists()) throw Error(stale);
    } else {
      const data = current.data();
      if (
        !data ||
        [
          'customerId',
          'currency',
          'amount',
          'exchangeRate',
          'amountInJPY',
          'foreignBankCharge',
          'localBankCharge',
          'allocationVersion',
          'allocatedAmount',
        ].some((k) => data[k] !== p[k as keyof Payment])
      )
        throw Error(stale);
      if (
        previous.size !== old.length ||
        round(old.reduce((n, a) => n + a.allocatedAmount, 0)) !==
          p.allocatedAmount
      )
        throw Error(stale);
      for (const a of old) {
        const saved = (
          await tx.get(doc(db, 'paymentAllocations', a.id))
        ).data();
        if (
          !saved ||
          saved.paymentId !== p.id ||
          [
            'invoiceId',
            'allocatedAmount',
            'recievedJPY',
            'foreignBankCharge',
            'localBankCharge',
          ].some((k) => saved[k] !== a[k as keyof PaymentAllocation])
        )
          throw Error(stale);
      }
    }
    const invoices = await Promise.all(
      ids.map((id) => tx.get(doc(db, 'invoices', id)))
    );
    for (const snap of invoices) {
      const i = snap.data() as Invoice;
      if (!i || i.customerId !== p.customerId || i.currency !== p.currency)
        throw Error('Invoice customer or currency mismatch.');
      const before = previous.get(snap.id),
        after = next.get(snap.id);
      tx.update(snap.ref, invoiceChange(i, before, after));
      const ref = before
        ? doc(db, 'paymentAllocations', before.id)
        : doc(collection(db, 'paymentAllocations'));
      if (after) {
        const fields = {
          ...after,
          paymentId: p.id,
          invoiceNo: i.invoiceNo,
          exchangeRate: p.exchangeRate,
        };
        if (before) tx.update(ref, fields);
        else tx.set(ref, { ...fields, createdAt: new Date() });
      } else tx.delete(ref);
    }
    const fields = {
      allocatedAmount: result.allocatedAmount,
      unassignedForeign: result.foreignLeft,
      unassignedLocal: result.localLeft,
      allocationVersion: (p.allocationVersion ?? 0) + 1,
    };
    if (mode === 'delete') tx.delete(payment);
    else if (mode === 'create') {
      const data: Partial<Payment> = { ...p };
      delete data.id;
      tx.set(payment, { ...data, ...fields });
    } else tx.update(payment, fields);

    const delta = round(
      result.allocatedAmount - (mode === 'create' ? 0 : p.allocatedAmount)
    );
    const sign = mode === 'delete' ? -1 : 1;
    if (mode !== 'edit')
      tx.update(doc(db, 'customers', p.customerId), {
        amountInJPY: increment(sign * p.amountInJPY),
      });
    if (delta || mode !== 'edit')
      tx.update(currencies.docs[0].ref, {
        amountPaid: increment(delta),
        amountDue: increment(-delta),
        ...(mode === 'edit'
          ? {}
          : {
              amountInJPY: increment(sign * p.amountInJPY),
              foreignBankCharge: increment(sign * (p.foreignBankCharge || 0)),
              localBankCharge: increment(sign * (p.localBankCharge || 0)),
            }),
      });
  });
  return {
    ...p,
    allocatedAmount: result.allocatedAmount,
    unassignedForeign: result.foreignLeft,
    unassignedLocal: result.localLeft,
    allocationVersion: (p.allocationVersion ?? 0) + 1,
  };
}
