import {
  collection,
  runTransaction,
  type Transaction,
  addDoc,
  getDocs,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  getDoc,
  type DocumentData,
  limit,
  Timestamp,
} from 'firebase/firestore';
import type {
  Currency,
  Customer,
  Invoice,
  InvoiceItemCatalog,
  InvoiceMetadataSettings,
  Payment,
  PaymentAllocation,
  Quote,
} from './types';
import { db } from './firebase';
import { getCountFromServer } from 'firebase/firestore';
import { toFixed2 } from '@/lib/utils';

const stripUndefinedDeep = <T>(value: T): T => {
  if (value instanceof Date || value instanceof Timestamp) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as T;
  }

  if (value && typeof value === 'object') {
    const cleaned = Object.entries(value as Record<string, unknown>).reduce(
      (acc, [key, entryValue]) => {
        if (entryValue !== undefined) {
          acc[key] = stripUndefinedDeep(entryValue);
        }
        return acc;
      },
      {} as Record<string, unknown>
    );
    return cleaned as T;
  }

  return value;
};

// Customer operations
export const addCustomer = async (customer: Omit<Customer, 'id'>) => {
  const docRef = await addDoc(collection(db, 'customers'), customer);
  return docRef.id;
};

export const getCustomerCount = async (): Promise<number> => {
  const coll = collection(db, 'customers');
  const snapshot = await getCountFromServer(coll);
  return snapshot.data().count;
};

export const getCustomers = async (): Promise<Customer[]> => {
  const querySnapshot = await getDocs(
    query(collection(db, 'customers'), orderBy('createdAt', 'desc'))
  );
  return querySnapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      createdAt: data.createdAt.toDate(),
    } as Customer;
  });
};

export const updateCustomer = async (id: string, data: Partial<Customer>) => {
  await updateDoc(doc(db, 'customers', id), data);
};

export const deleteCustomer = async (id: string) => {
  await deleteDoc(doc(db, 'customers', id));
};

// Invoice item catalog operations
export const getInvoiceItemsCatalog = async (
  includeInactive = false
): Promise<InvoiceItemCatalog[]> => {
  const querySnapshot = await getDocs(query(collection(db, 'itemsCatalog')));
  const items = querySnapshot.docs
    .map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        ...data,
        createdAt: data.createdAt?.toDate
          ? data.createdAt.toDate()
          : new Date(),
        updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : undefined,
      } as InvoiceItemCatalog;
    });

  if (includeInactive) {
    return items;
  }

  return items.filter((item) => item.isActive);
};

export const addInvoiceCatalogItem = async (
  item: Omit<InvoiceItemCatalog, 'id'>
) => {
  const docRef = await addDoc(
    collection(db, 'itemsCatalog'),
    stripUndefinedDeep(item)
  );
  return docRef.id;
};

export const updateInvoiceCatalogItem = async (
  id: string,
  data: Partial<InvoiceItemCatalog>
) => {
  await updateDoc(doc(db, 'itemsCatalog', id), stripUndefinedDeep(data));
};

export const deleteInvoiceCatalogItem = async (id: string) => {
  await deleteDoc(doc(db, 'itemsCatalog', id));
};

// Settings operations
const INVOICE_METADATA_DOC_ID = 'invoiceMetadata';

export const getInvoiceMetadataSettings =
  async (): Promise<InvoiceMetadataSettings | null> => {
    const settingsRef = doc(db, 'settings', INVOICE_METADATA_DOC_ID);
    const snap = await getDoc(settingsRef);
    if (!snap.exists()) {
      return null;
    }
    const data = snap.data();
    return {
      id: snap.id,
      ...data,
      updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : new Date(),
    } as InvoiceMetadataSettings;
  };

export const saveInvoiceMetadataSettings = async (
  data: Omit<InvoiceMetadataSettings, 'id' | 'updatedAt'>
) => {
  const settingsRef = doc(db, 'settings', INVOICE_METADATA_DOC_ID);
  const payload = stripUndefinedDeep({
    ...data,
    updatedAt: new Date(),
  });
  await setDoc(settingsRef, payload, { merge: true });
};

// Invoice operations
// Allocations own amountPaid. Invoice edits change billed and outstanding
// amounts by the same delta, counting only issued invoices.
async function adjustInvoiceTotals(
  tx: Transaction,
  changes: [Pick<Invoice, 'currency' | 'totalAmount' | 'status'>, 1 | -1][]
) {
  const deltas = new Map<string, number>();
  for (const [{ currency: code, totalAmount, status }, sign] of changes) {
    if (!code || !Number.isFinite(totalAmount))
      throw new Error('Invalid invoice total or currency.');
    if (status === 'draft') continue;
    deltas.set(code, toFixed2((deltas.get(code) ?? 0) + sign * totalAmount));
  }

  // Currency documents use generated IDs. Resolve by code, then read their
  // current values transactionally before scheduling either side of a move.
  const updates = await Promise.all(
    [...deltas]
      .filter(([, delta]) => delta !== 0)
      .map(async ([code, delta]) => {
        const matches = await getDocs(
          query(collection(db, 'currencies'), where('code', '==', code))
        );
        if (matches.size !== 1)
          throw new Error(`Check the ${code} currency record.`);
        const snapshot = await tx.get(matches.docs[0].ref);
        const current = snapshot.data();
        if (!current || current.code !== code)
          throw new Error('Currency changed. Reload and retry.');
        if (
          ![current.totalAmount ?? 0, current.amountDue ?? 0].every(
            Number.isFinite
          )
        ) {
          throw new Error(`Invalid ${code} invoice totals.`);
        }
        const totalAmount = toFixed2((current.totalAmount ?? 0) + delta);
        const amountDue = toFixed2((current.amountDue ?? 0) + delta);
        if (
          ![totalAmount, amountDue].every((n) => Number.isFinite(n) && n >= 0)
        ) {
          throw new Error(`Check the ${code} invoice totals before saving.`);
        }
        return { ref: snapshot.ref, totalAmount, amountDue };
      })
  );
  for (const { ref, totalAmount, amountDue } of updates) {
    tx.update(ref, { totalAmount, amountDue });
  }
}

export const addInvoice = async (invoice: Omit<Invoice, 'id'>) => {
  const ref = doc(collection(db, 'invoices'));
  if (
    invoice.amountPaid !== 0 ||
    invoice.balance !== invoice.totalAmount ||
    invoice.totalAmount < 0
  ) {
    throw new Error(
      'New invoices must start with the full amount outstanding.'
    );
  }
  await runTransaction(db, async (tx) => {
    await adjustInvoiceTotals(tx, [[invoice, 1]]);
    tx.set(ref, stripUndefinedDeep(invoice));
  });
  return ref.id;
};

export const getIssuedInvoiceCount = async (): Promise<number> => {
  const coll = collection(db, 'invoices');
  const snapshot = await getCountFromServer(
    query(coll, where('status', 'in', ['pending', 'partially_paid', 'paid']))
  );
  return snapshot.data().count;
};

export const getInvoices = async (): Promise<Invoice[]> => {
  const querySnapshot = await getDocs(
    query(
      collection(db, 'invoices'),
      orderBy('date', 'desc'),
      orderBy('createdAt', 'desc')
    )
  );
  return querySnapshot.docs.map((doc) => {
    const data = doc.data();

    return {
      id: doc.id,
      ...data,
      date: toJapanDate(data.date.toDate()),
      createdAt: data.createdAt.toDate(),
    } as Invoice;
  });
};

export const getInvoiceById = async (invoiceId: string): Promise<Invoice> => {
  const invoiceRef = doc(db, 'invoices', invoiceId);
  const invoiceSnap = await getDoc(invoiceRef);

  if (!invoiceSnap.exists()) {
    throw new Error('Invoice not found');
  }

  const data = invoiceSnap.data();

  return {
    id: invoiceSnap.id,
    ...data,
    date: toJapanDate(data.date.toDate()),
    createdAt: data.createdAt.toDate(),
  } as Invoice;
};

export const getCustomerInvoices = async (
  customerId: string,
  currency: string
): Promise<Invoice[]> => {
  const invoicesRef = collection(db, 'invoices');

  const q = query(
    invoicesRef,
    where('customerId', '==', customerId),
    where('currency', '==', currency),
    where('status', 'in', ['pending', 'partially_paid']),
    where('balance', '>', 0),
    orderBy('date', 'asc'),
    orderBy('createdAt', 'asc')
  );

  const querySnapshot = await getDocs(q);

  return querySnapshot.docs
    .map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      date: toJapanDate(data.date.toDate()),
      createdAt: data.createdAt.toDate(),
    } as Invoice;
    })
    .sort((a, b) => {
      const dateDiff = a.date.getTime() - b.date.getTime();
      if (dateDiff !== 0) return dateDiff;
      return a.createdAt.getTime() - b.createdAt.getTime();
    });
};

export const updateInvoice = async (id: string, data: Partial<Invoice>) => {
  const ref = doc(db, 'invoices', id);
  const patch = stripUndefinedDeep(data);
  await runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error('Invoice not found');
    const old = snapshot.data() as Invoice;
    const next = { ...old, ...patch };
    const paid = old.amountPaid ?? 0;
    if (
      (next.amountPaid ?? 0) !== paid ||
      (next.foreignBankCharge ?? 0) !== (old.foreignBankCharge ?? 0) ||
      (next.localBankCharge ?? 0) !== (old.localBankCharge ?? 0) ||
      (next.recievedJPY ?? 0) !== (old.recievedJPY ?? 0) ||
      (paid > 0 &&
        (next.currency !== old.currency ||
          next.customerId !== old.customerId ||
          next.totalAmount !== old.totalAmount ||
          next.status !== old.status))
    ) {
      throw new Error(
        'Reload the invoice and check payment allocations before editing.'
      );
    }
    if (next.totalAmount < 0) throw new Error('Invalid invoice total.');
    await adjustInvoiceTotals(tx, [
      [old, -1],
      [next, 1],
    ]);
    tx.update(ref, { ...patch, balance: toFixed2(next.totalAmount - paid) });
  });
};

export const deleteInvoice = async (id: string) => {
  const ref = doc(db, 'invoices', id);
  await runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error('Invoice not found');
    const invoice = snapshot.data() as Invoice;
    if (
      invoice.amountPaid ||
      invoice.status === 'paid' ||
      invoice.status === 'partially_paid'
    ) {
      throw new Error(
        'Remove payment allocations before deleting this invoice.'
      );
    }
    await adjustInvoiceTotals(tx, [[invoice, -1]]);
    tx.delete(ref);
  });
};

// Quote operations
export const addQuote = async (quote: Omit<Quote, 'id'>) => {
  const docRef = await addDoc(collection(db, 'quotes'), stripUndefinedDeep(quote));
  return docRef.id;
};

export const getQuotes = async (): Promise<Quote[]> => {
  const querySnapshot = await getDocs(collection(db, 'quotes'));

  return querySnapshot.docs
    .map((doc) => {
      const data = doc.data();
      const date = data.date?.toDate ? toJapanDate(data.date.toDate()) : new Date();
      const createdAt = data.createdAt?.toDate
        ? data.createdAt.toDate()
        : new Date(0);

      return {
        id: doc.id,
        ...data,
        date,
        createdAt,
      } as Quote;
    })
    .sort((a, b) => {
      const dateDiff = b.date.getTime() - a.date.getTime();
      if (dateDiff !== 0) return dateDiff;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });
};

export const getQuoteById = async (quoteId: string): Promise<Quote> => {
  const quoteRef = doc(db, 'quotes', quoteId);
  const quoteSnap = await getDoc(quoteRef);

  if (!quoteSnap.exists()) {
    throw new Error('Quote not found');
  }

  const data = quoteSnap.data();

  return {
    id: quoteSnap.id,
    ...data,
    date: toJapanDate(data.date.toDate()),
    createdAt: data.createdAt.toDate(),
  } as Quote;
};

export const updateQuote = async (id: string, data: Partial<Quote>) => {
  await updateDoc(doc(db, 'quotes', id), stripUndefinedDeep(data));
};

export const deleteQuote = async (id: string) => {
  await deleteDoc(doc(db, 'quotes', id));
};

// Payment operations
export const addPayment = async (payment: Omit<Payment, 'id'>) => {
  const docRef = await addDoc(collection(db, 'payments'), payment);
  return docRef.id;
};

export const getPaymentCount = async (): Promise<number> => {
  const coll = collection(db, 'payments');
  const snapshot = await getCountFromServer(coll);
  return snapshot.data().count;
};

export const toJapanDate = (date: Date) => {
  return new Date(date.getTime() + 9 * 60 * 60 * 1000);
};

export const getPayments = async (): Promise<Payment[]> => {
  const querySnapshot = await getDocs(
    query(
      collection(db, 'payments'),
      orderBy('date', 'desc'),
      orderBy('createdAt', 'desc')
    )
  );
  return querySnapshot.docs.map((doc) => {
    const data = doc.data();
    const storedDate = data.date.toDate();

    return {
      id: doc.id,
      ...data,
      date: toJapanDate(storedDate),
      paymentDate: data.paymentDate ? toJapanDate(data.paymentDate.toDate()) : undefined,
      createdAt: data.createdAt.toDate(),
    } as Payment;
  });
};

export const getPaymentById = async (paymentId: string): Promise<Payment> => {
  const paymentRef = doc(db, 'payments', paymentId);
  const paymentSnap = await getDoc(paymentRef);

  if (!paymentSnap.exists()) {
    throw new Error('Payment not found');
  }

  const data = paymentSnap.data();
  const storedDate = data.date.toDate();

  return {
    id: paymentSnap.id,
    ...data,
    date: toJapanDate(storedDate),
    paymentDate: data.paymentDate ? toJapanDate(data.paymentDate.toDate()) : undefined,
    createdAt: data.createdAt.toDate(),
  } as Payment;
};

export const getPaymentAllocations = async (
  paymentId: string
): Promise<PaymentAllocation[]> => {
  const allocationsRef = collection(db, 'paymentAllocations');

  const q = query(allocationsRef, where('paymentId', '==', paymentId));

  const querySnapshot = await getDocs(q);

  return querySnapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      createdAt: data.createdAt.toDate(),
    } as PaymentAllocation;
  });
};

export const getAllPaymentAllocations = async (): Promise<PaymentAllocation[]> => {
  const querySnapshot = await getDocs(collection(db, 'paymentAllocations'));

  return querySnapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : new Date(),
    } as PaymentAllocation;
  });
};

export const getPaymentAllocationsByInvoiceId = async (
  invoiceId: string
): Promise<PaymentAllocation[]> => {
  const allocationsRef = collection(db, 'paymentAllocations');

  const q = query(allocationsRef, where('invoiceId', '==', invoiceId));

  const querySnapshot = await getDocs(q);

  return querySnapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
      createdAt: data.createdAt.toDate(),
    } as PaymentAllocation;
  });
};

export const getCurrencies = async (): Promise<Currency[]> => {
  const querySnapshot = await getDocs(query(collection(db, 'currencies')));
  return querySnapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      ...data,
    } as Currency;
  });
};

export const getLastPaymentByCustomerId = async (
  customerId: string
): Promise<Payment | null> => {
  const paymentsQuery = query(
    collection(db, 'payments'),
    where('customerId', '==', customerId),
    orderBy('createdAt', 'desc'),
    limit(1)
  );

  const paymentsSnap = await getDocs(paymentsQuery);
  if (paymentsSnap.empty) return null;

  const docSnap = paymentsSnap.docs[0];
  const data = docSnap.data();

  return {
    id: docSnap.id,
    ...data,
    date: toJapanDate(data.date.toDate()),
    paymentDate: data.paymentDate ? toJapanDate(data.paymentDate.toDate()) : undefined,
    createdAt: data.createdAt.toDate(),
  } as Payment;
};

// export const migratePaymentDates = async () => {
//   const snapshot = await getDocs(collection(db, 'payments'));

//   const updates = snapshot.docs.map(async (d) => {
//     const data = d.data() as DocumentData;

//     // ✅ Skip if already a Timestamp
//     if (data.date instanceof Timestamp) {
//       return;
//     }

//     // Only process if it's a string
//     if (typeof data.date === 'string') {
//       try {
//         // Parse string into JS Date (works for "YYYY/MM/DD")
//         const parsedDate = new Date(data.date);

//         if (isNaN(parsedDate.getTime())) {
//           console.warn(`Skipping invalid date for doc ${d.id}:`, data.date);
//           return;
//         }

//         // Convert to Firestore Timestamp
//         const ts = Timestamp.fromDate(parsedDate);

//         await updateDoc(doc(db, 'payments', d.id), { date: ts });
//         console.log(`✅ Updated ${d.id}: ${data.date} → ${ts.toDate()}`);
//       } catch (err) {
//         console.error(`❌ Failed to update ${d.id}:`, err);
//       }
//     }
//   });

//   await Promise.all(updates);
//   console.log('🎉 Migration complete (idempotent)');
// };

export const migratePaymentDates = async () => {
  const snapshot = await getDocs(collection(db, 'invoices'));

  const updates = snapshot.docs.map(async (d) => {
    const data = d.data() as DocumentData;

    let date: Date | null = null;

    if (data.date instanceof Timestamp) {
      // Already a Timestamp → normalize it
      date = data.date.toDate();
    } else if (typeof data.date === 'string') {
      // Parse string date
      const parsed = new Date(data.date);
      if (isNaN(parsed.getTime())) {
        console.warn(`Skipping invalid date for doc ${d.id}:`, data.date);
        return;
      }
      date = parsed;
    } else {
      console.warn(`Skipping unknown date format for doc ${d.id}:`, data.date);
      return;
    }

    // Normalize to UTC midnight
    const utcMidnight = toJapanMidnight(date);

    // Only update if different
    const newTs = Timestamp.fromDate(utcMidnight);
    if (!(data.date instanceof Timestamp && data.date.isEqual(newTs))) {
      await updateDoc(doc(db, 'invoices', d.id), { date: newTs });
      console.log(
        `✅ Updated ${
          d.id
        }: ${date.toISOString()} → ${utcMidnight.toISOString()}`
      );
    }
  });

  await Promise.all(updates);
  console.log('🎉 Migration complete (idempotent, UTC midnight enforced)');
};

export const toJapanMidnight = (date: Date) => {
  return new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0) -
      9 * 60 * 60 * 1000
  );
};
