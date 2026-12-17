import { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/Config/firebase';
import {
  calculate,
  convert,
  round,
  type Funds,
  type Split,
} from '@/lib/allocations';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { PaymentAllocation } from '@/Config/types';

type Option = { id: string; no: string; available: number; date: number };
const empty: PaymentAllocation[] = [];
export default function AllocationEditor({
  customerId,
  currency,
  funds,
  splits,
  onChange,
  original = empty,
}: {
  customerId: string;
  currency: string;
  funds: Funds;
  splits: Split[];
  onChange: (s: Split[]) => void;
  original?: PaymentAllocation[];
}) {
  const [options, setOptions] = useState<Option[]>([]);
  const [status, setStatus] = useState('Loading invoices…');
  useEffect(() => {
    let active = true;
    setOptions([]);
    setStatus('Loading invoices…');
    getDocs(
      query(collection(db, 'invoices'), where('customerId', '==', customerId))
    )
      .then((snap) => {
        if (!active) return;
        const rows = snap.docs
          .flatMap((d) => {
            const i = d.data();
            const applied =
              original.find((a) => a.invoiceId === d.id)?.allocatedAmount ?? 0;
            const available = round(i.balance + applied);
            return i.currency === currency &&
              i.status !== 'draft' &&
              available > 0
              ? [
                  {
                    id: d.id,
                    no: i.invoiceNo,
                    available,
                    date: i.date.toMillis(),
                  },
                ]
              : [];
          })
          .sort((a, b) => a.date - b.date || a.no.localeCompare(b.no));
        setOptions(rows);
        setStatus(
          rows.length
            ? ''
            : 'No open invoices in ' +
                currency +
                '. You can allocate this payment later.'
        );
      })
      .catch(() => {
        if (active) setStatus('Could not load invoices. Reopen to try again.');
      });
    return () => {
      active = false;
    };
  }, [customerId, currency, original]);
  const result = calculate(funds, splits);
  function auto() {
    let left = funds.amount;
    const rows = options.map((i) => {
      const allocatedAmount = Math.min(i.available, left);
      left = round(left - allocatedAmount);
      return {
        invoiceId: i.id,
        allocatedAmount,
        foreignBankCharge: 0,
        localBankCharge: 0,
      };
    });
    const target = rows.find(
      (r) =>
        r.allocatedAmount >= funds.foreignBankCharge &&
        convert(
          r.allocatedAmount - funds.foreignBankCharge,
          funds.exchangeRate
        ) >= funds.localBankCharge
    );
    if (target)
      Object.assign(target, {
        foreignBankCharge: funds.foreignBankCharge,
        localBankCharge: funds.localBankCharge,
      });
    onChange(rows.filter((r) => r.allocatedAmount > 0));
  }
  return (
    <section className="space-y-3 border-t pt-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto">Invoice allocations (optional)</strong>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!options.length || funds.amount <= 0}
          onClick={auto}
        >
          Auto allocate
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange([])}
        >
          Clear all
        </Button>
      </div>
      <p>
        Allocated {result.allocatedAmount} · Unallocated {result.remaining}{' '}
        {currency} · Remaining net ¥{result.netLeft}
      </p>
      <p className="text-muted-foreground">
        Unassigned charges · Foreign {result.foreignLeft} {currency} · Local ¥
        {result.localLeft}. Assign or split charges before fully allocating.
      </p>
      {funds.amount > 0 && result.error && (
        <p role="alert" className="text-destructive">
          {result.error}
        </p>
      )}
      {status && <p>{status}</p>}
      {!!options.length && (
        <p className="text-muted-foreground">
          Total available to allocate across invoices ·{' '}
          {round(options.reduce((sum, i) => sum + i.available, 0))} {currency}
        </p>
      )}
      <div className="max-h-80 overflow-y-auto space-y-2">
        {/* Display newest first without reversing the oldest-first allocation priority. */}
        {[...options].reverse().map((i) => {
          const s = splits.find((a) => a.invoiceId === i.id) ?? {
            invoiceId: i.id,
            allocatedAmount: 0,
            foreignBankCharge: 0,
            localBankCharge: 0,
          };
          function change(k: keyof Omit<Split, 'invoiceId'>, value: number) {
            const updated = { ...s, [k]: value };
            const rest = splits.filter((a) => a.invoiceId !== i.id);
            onChange(updated.allocatedAmount ? [...rest, updated] : rest);
          }
          return (
            <div key={i.id} className="border rounded-md p-3 space-y-2">
              <div className="flex justify-between gap-2">
                <strong>{i.no}</strong>
                <span>
                  Available {i.available} {currency}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    'allocatedAmount',
                    'foreignBankCharge',
                    'localBankCharge',
                  ] as const
                ).map((k, index) => (
                  <label key={k} className="text-xs">
                    {['Amount', 'Foreign fee', 'Local fee (¥)'][index]}
                    <Input
                      aria-label={i.no + ' ' + k}
                      type="number"
                      min="0"
                      step="0.01"
                      max={index === 0 ? i.available : undefined}
                      disabled={index !== 0 && !s.allocatedAmount}
                      placeholder="0"
                      value={s[k] || ''}
                      onChange={(e) => change(k, Number(e.target.value))}
                    />
                  </label>
                ))}
              </div>
              {s.allocatedAmount > 0 && (
                <div className="flex items-center justify-between gap-1">
                  <span>
                    Net ¥
                    {result.rows.find((r) => r.invoiceId === i.id)?.recievedJPY}
                  </span>
                  {(funds.localBankCharge > 0 ||
                    funds.foreignBankCharge > 0) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        onChange(
                          splits.map((a) => ({
                            ...a,
                            foreignBankCharge:
                              a.invoiceId === i.id
                                ? funds.foreignBankCharge
                                : 0,
                            localBankCharge:
                              a.invoiceId === i.id ? funds.localBankCharge : 0,
                          }))
                        )
                      }
                    >
                      Move all fees here
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
