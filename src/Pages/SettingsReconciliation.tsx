import { assigned, reconcileCharges } from '@/lib/chargeReconciliation';
import { compareInvoices, comparePayments } from '@/lib/listOrder';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getAllPaymentAllocations,
  getInvoices,
  getPayments,
} from '@/Config/firestore';
import type { Invoice, Payment, PaymentAllocation } from '@/Config/types';
import { toFixed2 } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { toast } from 'sonner';

type ChargePair = {
  foreignBankCharge: number;
  localBankCharge: number;
};

type ReconciliationIssue = {
  id: string;
  label: string;
  currency: string;
  expectedForeign: number;
  actualForeign: number;
  expectedLocal: number;
  actualLocal: number;
};

const isClose = (a: number, b: number) => toFixed2(a) === toFixed2(b);

const formatCurrency = (value: number, currency = 'JPY') =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(value);

export default function SettingsReconciliationPage() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [allocations, setAllocations] = useState<PaymentAllocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async (showSpinner = true) => {
    try {
      if (showSpinner) setLoading(true);
      setRefreshing(true);

      const [invoiceRows, paymentRows, allocationRows] = await Promise.all([
        getInvoices(),
        getPayments(),
        getAllPaymentAllocations(),
      ]);

      setInvoices(
        invoiceRows
          .filter((invoice) => invoice.status !== 'draft')
          .sort((a, b) => compareInvoices(b, a))
      );
      setPayments(paymentRows.sort((a, b) => comparePayments(b, a)));
      setAllocations(allocationRows);
    } catch (error) {
      console.error('Failed to load reconciliation data:', error);
      toast.error('Failed to load reconciliation data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const paymentIssues = useMemo(() => {
    const byPayment = new Map<string, ChargePair>();

    allocations.forEach((alloc) => {
      const current = byPayment.get(alloc.paymentId) || {
        foreignBankCharge: 0,
        localBankCharge: 0,
      };
      byPayment.set(alloc.paymentId, {
        foreignBankCharge: toFixed2(
          current.foreignBankCharge + (alloc.foreignBankCharge || 0)
        ),
        localBankCharge: toFixed2(
          current.localBankCharge + (alloc.localBankCharge || 0)
        ),
      });
    });

    const issues: ReconciliationIssue[] = [];
    payments.forEach((payment) => {
      const allocTotals = byPayment.get(payment.id) || {
        foreignBankCharge: 0,
        localBankCharge: 0,
      };
      if (
        !isClose(
          assigned(payment).foreignBankCharge,
          allocTotals.foreignBankCharge
        ) ||
        !isClose(assigned(payment).localBankCharge, allocTotals.localBankCharge)
      ) {
        issues.push({
          id: payment.id,
          currency: payment.currency,
          label: payment.paymentNo || payment.id,
          expectedForeign: assigned(payment).foreignBankCharge,
          actualForeign: allocTotals.foreignBankCharge,
          expectedLocal: assigned(payment).localBankCharge,
          actualLocal: allocTotals.localBankCharge,
        });
      }
    });

    return issues;
  }, [allocations, payments]);

  const invoiceIssues = useMemo(() => {
    const byInvoice = new Map<string, ChargePair>();

    allocations.forEach((alloc) => {
      const current = byInvoice.get(alloc.invoiceId) || {
        foreignBankCharge: 0,
        localBankCharge: 0,
      };
      byInvoice.set(alloc.invoiceId, {
        foreignBankCharge: toFixed2(
          current.foreignBankCharge + (alloc.foreignBankCharge || 0)
        ),
        localBankCharge: toFixed2(
          current.localBankCharge + (alloc.localBankCharge || 0)
        ),
      });
    });

    const issues: ReconciliationIssue[] = [];
    invoices.forEach((invoice) => {
      const allocTotals = byInvoice.get(invoice.id) || {
        foreignBankCharge: 0,
        localBankCharge: 0,
      };
      if (
        !isClose(
          invoice.foreignBankCharge || 0,
          allocTotals.foreignBankCharge
        ) ||
        !isClose(invoice.localBankCharge || 0, allocTotals.localBankCharge)
      ) {
        issues.push({
          id: invoice.id,
          currency: invoice.currency,
          label: invoice.invoiceNo || invoice.id,
          expectedForeign: invoice.foreignBankCharge || 0,
          actualForeign: allocTotals.foreignBankCharge,
          expectedLocal: invoice.localBankCharge || 0,
          actualLocal: allocTotals.localBankCharge,
        });
      }
    });

    return issues;
  }, [allocations, invoices]);

  const { rows, invalidLinks } = useMemo(
    () => reconcileCharges(invoices, payments, allocations),
    [invoices, payments, allocations]
  );

  const hasIssues =
    rows.some((row) => !row.matched) ||
    paymentIssues.length > 0 ||
    invoiceIssues.length > 0 ||
    invalidLinks.length > 0;

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>FBC / LBC Reconciliation</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">
            Loading reconciliation data...
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div className="space-y-1">
            <CardTitle>FBC / LBC Reconciliation</CardTitle>
            <p className="text-sm text-muted-foreground">
              Compares assigned charges across payments, allocations and
              invoices. Unassigned fees stay on the payment. Allocations with
              missing or mismatched links are listed separately and excluded from totals.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={hasIssues ? 'destructive' : 'default'}>
              {hasIssues ? 'Mismatch Found' : 'All Matched'}
            </Badge>
            <Button
              type="button"
              variant="outline"
              onClick={() => loadData(false)}
              isLoading={refreshing}
            >
              Refresh Check
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Charge</TableHead>
                <TableHead className="text-right">Invoices</TableHead>
                <TableHead className="text-right">Assigned payments</TableHead>
                <TableHead className="text-right">Allocations</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.type + row.currency}>
                  <TableCell className="font-medium">
                    {row.type} · {row.currency}
                  </TableCell>
                  {[row.invoices, row.payments, row.allocations].map((amount, index) => (
                    <TableCell key={index} className="text-right tabular-nums">
                      {formatCurrency(amount, row.currency)}
                    </TableCell>
                  ))}
                  <TableCell>
                    <Badge variant={row.matched ? 'secondary' : 'destructive'}>
                      {row.matched ? 'Matched' : 'Mismatch'}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Payment vs Allocation (by Payment)</CardTitle>
        </CardHeader>
        <CardContent>
          {paymentIssues.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No mismatches found.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Payment</TableHead>
                  <TableHead className="text-right">FBC Payment</TableHead>
                  <TableHead className="text-right">FBC Alloc</TableHead>
                  <TableHead className="text-right">LBC Payment</TableHead>
                  <TableHead className="text-right">LBC Alloc</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paymentIssues.map((issue) => (
                  <TableRow key={issue.id}>
                    <TableCell className="font-medium">{issue.label}</TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(issue.expectedForeign, issue.currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(issue.actualForeign, issue.currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(issue.expectedLocal)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(issue.actualLocal)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Invoice vs Allocation (by Invoice)</CardTitle>
        </CardHeader>
        <CardContent>
          {invoiceIssues.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No mismatches found.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice</TableHead>
                  <TableHead className="text-right">FBC Invoice</TableHead>
                  <TableHead className="text-right">FBC Alloc</TableHead>
                  <TableHead className="text-right">LBC Invoice</TableHead>
                  <TableHead className="text-right">LBC Alloc</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoiceIssues.map((issue) => (
                  <TableRow key={issue.id}>
                    <TableCell className="font-medium">{issue.label}</TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(issue.expectedForeign, issue.currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(issue.actualForeign, issue.currency)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(issue.expectedLocal)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(issue.actualLocal)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Missing or mismatched allocation links</CardTitle>
        </CardHeader>
        <CardContent>
          {invalidLinks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              All allocations link to an invoice and payment in the same currency.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Allocation ID</TableHead>
                  <TableHead>Payment ID</TableHead>
                  <TableHead>Invoice ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invalidLinks.map((alloc) => (
                  <TableRow key={alloc.id}>
                    <TableCell>{alloc.id}</TableCell>
                    <TableCell>{alloc.paymentId}</TableCell>
                    <TableCell>{alloc.invoiceId}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
