import type React from 'react';

import { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  CalendarIcon,
  ChevronDown,
  FilterX,
  MoreHorizontal,
  Plus,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getLastPaymentByCustomerId,
  toJapanMidnight,
} from '@/Config/firestore';
import type { Payment } from '@/Config/types';
import { toast } from 'sonner';
import { collection, doc } from 'firebase/firestore';
import { getPaymentAllocations } from '@/Config/firestore';
import { writePayment } from '@/Config/paymentWrites';
import { convert, round, type Split } from '@/lib/allocations';
import AllocationEditor from '@/components/AllocationEditor';
import { db } from '@/Config/firebase';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  type ColumnDef,
  type ColumnFiltersState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
  type VisibilityState,
} from '@tanstack/react-table';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import { useNavigate } from 'react-router-dom';
import type { AppDispatch, RootState } from '@/redux/store/store';
import { useDispatch, useSelector } from 'react-redux';
import {
  addPaymentToList,
  deletePaymentFromList,
  fetchCurrencies,
  fetchCustomers,
  fetchPayments,
} from '@/redux/features/paymentSlice';
import { fetchInvoices } from '@/redux/features/invoiceSlice';
import { Spinner } from '@/components/ui/spinner';
import { format } from 'date-fns';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { comparePayments } from '@/lib/listOrder';
import { getPaginationRange, toFixed2 } from '@/lib/utils';

function formatPaymentAmount(value: number, currency: string) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency || 'USD',
  }).format(toFixed2(value));
}

export default function Payments() {
  const navigate = useNavigate();
  const dispatch = useDispatch<AppDispatch>();

  const { loading, payments, customers, currencies } = useSelector(
    (state: RootState) => state.payment
  );

  useEffect(() => {
    if (currencies.length === 0) {
      dispatch(fetchCurrencies());
    }
    if (customers.length === 0) {
      dispatch(fetchCustomers());
    }
    if (payments.length === 0) {
      dispatch(fetchPayments());
    }
  }, [dispatch, currencies.length, customers.length, payments.length]);

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [paymentId, setPaymentId] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    paymentNo: '',
    customerId: '',
    amount: '',
    localBankCharge: '',
    foreignBankCharge: '',
    exchangeRate: '',
    currency: 'USD',
    date: new Date(),
    paymentDate: new Date(),
  });

  const [selectedCustomers, setSelectedCustomers] = useState<string[]>([]);
  const [selectedCurrencies, setSelectedCurrencies] = useState<string[]>([]);
  const [splits, setSplits] = useState<Split[]>([]);
  const amount = Number(formData.amount),
    exchangeRate = Number(formData.exchangeRate);
  const foreignBankCharge = Number(formData.foreignBankCharge),
    localBankCharge = Number(formData.localBankCharge);
  const gross = convert(round(amount - foreignBankCharge), exchangeRate);
  const funds = {
    amount,
    exchangeRate,
    foreignBankCharge,
    localBankCharge,
    amountInJPY: round(gross - localBankCharge),
  };
  function refreshBalances() {
    dispatch(fetchInvoices());
    dispatch(fetchCurrencies());
    dispatch(fetchCustomers());
  }
  const generatePaymentNo = () => {
    const timestamp = Date.now().toString().slice(-6);
    return `PAY-${timestamp}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const customer = customers.find((c) => c.id === formData.customerId);
    if (!customer || !formData.paymentNo.trim())
      return toast.error(
        'Please select a customer and enter a payment number.'
      );
    if (isLoading) return;
    try {
      setIsLoading(true);
      const saved = await writePayment(
        'create',
        {
          id: doc(collection(db, 'payments')).id,
          paymentNo: formData.paymentNo,
          date: toJapanMidnight(formData.date),
          paymentDate: toJapanMidnight(formData.paymentDate),
          customerId: customer.id,
          customerName: customer.name,
          currency: formData.currency,
          ...funds,
          allocatedAmount: 0,
          createdAt: new Date(),
        },
        splits
      );
      dispatch(
        addPaymentToList({
          ...saved,
          date: formData.date,
          paymentDate: formData.paymentDate,
        })
      );
      refreshBalances();
      toast.success('Payment recorded');
      setIsDialogOpen(false);
      setFormData({
        paymentNo: '',
        customerId: '',
        amount: '',
        localBankCharge: '',
        foreignBankCharge: '',
        currency: 'USD',
        exchangeRate: '',
        date: new Date(),
        paymentDate: new Date(),
      });
      setSplits([]);
    } catch (error) {
      console.error('Error recording payment:', error);
      toast.error('Error', {
        description:
          error instanceof Error ? error.message : 'Failed to record payment',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleDelete = async (paymentId: string) => {
    if (!paymentId) return;

    try {
      setIsLoading(true);

      const payment = payments.find((p) => p.id === paymentId);
      if (
        !payment ||
        (await getLastPaymentByCustomerId(payment.customerId))?.id !== paymentId
      )
        throw Error('Only the latest payment can be deleted.');
      await writePayment(
        'delete',
        payment,
        [],
        await getPaymentAllocations(paymentId)
      );
      refreshBalances();
      dispatch(deletePaymentFromList(paymentId));

      toast.success('Success', {
        description: 'Payment deleted and allocations reversed successfully',
      });
    } catch (error) {
      console.error('Error deleting payment:', error);
      toast.error('Error', {
        description: 'Failed to delete payment',
      });
    } finally {
      setIsLoading(false);
      setIsDeleteDialogOpen(false);
    }
  };

  const columns: ColumnDef<Payment>[] = [
    // {
    //   id: 'select',
    //   header: ({ table }) => (
    //     <Checkbox
    //       checked={
    //         table.getIsAllPageRowsSelected() ||
    //         (table.getIsSomePageRowsSelected() && 'indeterminate')
    //       }
    //       onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
    //       aria-label="Select all"
    //     />
    //   ),
    //   cell: ({ row }) => (
    //     <Checkbox
    //       checked={row.getIsSelected()}
    //       onCheckedChange={(value) => row.toggleSelected(!!value)}
    //       aria-label="Select row"
    //     />
    //   ),
    //   enableSorting: false,
    //   enableHiding: false,
    // },

    {
      accessorKey: 'paymentNo',
      header: ({ column }) => {
        return (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            No
            <ArrowUpDown />
          </Button>
        );
      },
      cell: ({ row }) => (
        <div className="capitalize">{row.getValue('paymentNo')}</div>
      ),
    },
    {
      accessorKey: 'paymentDate',
      sortUndefined: false,
      sortingFn: (a, b) => comparePayments(a.original, b.original),
      header: ({ column }) => {
        return (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Payment Date
            <ArrowUpDown />
          </Button>
        );
      },
      cell: ({ row }) => {
        const value = row.getValue('paymentDate');
        if (!value) return <div>-</div>;
        return (
          <div className="capitalize">
            {new Date(value as string | number | Date).toLocaleDateString(
              'ja-JP'
            )}
          </div>
        );
      },
    },
    {
      accessorKey: 'date',
      header: ({ column }) => {
        return (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Credit Date
            <ArrowUpDown />
          </Button>
        );
      },
      cell: ({ row }) => (
        <div className="capitalize">
          {new Date(row.getValue('date')).toLocaleDateString('ja-JP')}
        </div>
      ),
    },
    {
      accessorKey: 'customerName',
      header: 'Customer Name',
      filterFn: (row, columnId, filterValue) => {
        if (!filterValue?.length) return true;
        return filterValue.includes(row.getValue(columnId));
      },
      cell: ({ row }) => (
        <div className="capitalize">{row.getValue('customerName')}</div>
      ),
    },
    {
      accessorKey: 'currency',
      header: 'Currency',
      filterFn: (row, columnId, filterValue) => {
        if (!filterValue?.length) return true;
        return filterValue.includes(row.getValue(columnId));
      },
      cell: ({ row }) => (
        <div className="capitalize">{row.getValue('currency')}</div>
      ),
    },
    {
      accessorKey: 'amount',
      header: ({ column }) => {
        return (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Amount
            <ArrowUpDown />
          </Button>
        );
      },
      cell: ({ row }) =>
        formatPaymentAmount(row.original.amount, row.original.currency),
    },
    {
      accessorKey: 'allocatedAmount',
      header: 'Allocated',
      cell: ({ row }) => {
        const { amount, allocatedAmount = 0, currency } = row.original;
        const remaining = round(amount - allocatedAmount);
        const [status, color] =
          allocatedAmount === 0
            ? ['Unallocated', 'text-red-700 dark:text-red-400']
            : remaining === 0
              ? ['Fully allocated', 'text-green-700 dark:text-green-400']
              : ['Partially allocated', 'text-orange-700 dark:text-orange-400'];
        const tooltipId = `allocation-tip-${row.original.id}`;
        return (
          <span
            tabIndex={0}
            aria-describedby={tooltipId}
            className={`group relative inline-block rounded-sm font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 ${color}`}
          >
            {formatPaymentAmount(allocatedAmount, currency)}
            <span
              id={tooltipId}
              role="tooltip"
              className="pointer-events-none invisible absolute right-0 bottom-full z-50 mb-2 w-max rounded-md bg-foreground px-2.5 py-1.5 text-xs font-normal text-background opacity-0 shadow-md transition-opacity group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100 motion-reduce:transition-none"
            >
              {status} · {formatPaymentAmount(remaining, currency)} remaining
            </span>
          </span>
        );
      },
    },
    {
      id: 'actions',
      enableHiding: false,
      cell: ({ row }) => {
        const payment = row.original;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-8 w-8 p-0">
                <span className="sr-only">Open menu</span>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Actions</DropdownMenuLabel>
              <DropdownMenuItem
                onClick={(e) => {
                  e.stopPropagation();
                  navigator.clipboard.writeText(payment.id);
                }}
              >
                Copy payment ID
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/payments/${payment.id}`);
                }}
              >
                Manage allocations
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={async (e) => {
                  e.stopPropagation();

                  const lastPayment = await getLastPaymentByCustomerId(
                    payment.customerId
                  );

                  if (lastPayment?.id === payment.id) {
                    // Safe to delete
                    setPaymentId(payment.id);
                    setIsDeleteDialogOpen(true);
                  } else {
                    toast.error('Cannot delete', {
                      description:
                        'Only the latest payment for this customer can be deleted.',
                    });
                  }
                }}
              >
                <Trash2 className="text-red-700" />
                Delete Payment
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  const [sorting, setSorting] = useState<SortingState>([
    { id: 'paymentDate', desc: false },
  ]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [rowSelection, setRowSelection] = useState({});
  const table = useReactTable({
    data: payments,
    columns,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      rowSelection,
    },
  });

  const currentPage = table.getState().pagination.pageIndex + 1;
  const totalPages = table.getPageCount();
  const paginationRange = getPaginationRange(currentPage, totalPages);

  useEffect(() => {
    table.getColumn('customerName')?.setFilterValue(selectedCustomers);
  }, [selectedCustomers, table]);

  useEffect(() => {
    table.getColumn('currency')?.setFilterValue(selectedCurrencies);
  }, [selectedCurrencies, table]);

  return (
    <div className="h-screen flex flex-col py-6 gap-6">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 px-6 md:px-8">
        <div>
          <h1 className="text-3xl font-bold">Payments</h1>
          <p className="text-muted-foreground">
            Record and track customer payments
          </p>
        </div>

        <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete Payment</DialogTitle>
              <DialogDescription>
                Are you sure you want to delete this payment? This action cannot
                be undone.
              </DialogDescription>
            </DialogHeader>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setIsDeleteDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                className="min-w-36"
                isLoading={isLoading}
                onClick={() => {
                  if (paymentId) {
                    handleDelete(paymentId);
                  }
                }}
              >
                Delete Payment
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger asChild>
            <Button
              className="min-w-36"
              onClick={() => {
                setFormData({
                  paymentNo: generatePaymentNo(),
                  customerId: '',
                  amount: '',
                  localBankCharge: '',
                  exchangeRate: '',
                  foreignBankCharge: '',
                  currency: 'USD',
                  date: new Date(),
                  paymentDate: new Date(),
                });
                setSplits([]);
              }}
            >
              <Plus className="mr-2 h-4 w-4" />
              Record Payment
            </Button>
          </DialogTrigger>
          <DialogContent
            onPointerDownOutside={(e) => e.preventDefault()}
            // onEscapeKeyDown={(e) => e.preventDefault()}
            className="overflow-y-auto max-h-[90vh]"
          >
            <DialogHeader>
              <DialogTitle>Record New Payment</DialogTitle>
              <DialogDescription>
                Save now and allocate later, or apply all or part of the payment
                below.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit}>
              <div className="grid gap-4 py-4">
                <div className="grid gap-2">
                  <Label htmlFor="paymentNo">Payment Number *</Label>
                  <Input
                    id="paymentNo"
                    value={formData.paymentNo}
                    onChange={(e) =>
                      setFormData({ ...formData, paymentNo: e.target.value })
                    }
                    placeholder="PAY-001"
                    required
                  />
                </div>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label>Payment Date</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant={'outline'}
                          className="w-full justify-start text-left font-normal"
                        >
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {formData.paymentDate ? (
                            format(formData.paymentDate, 'PPP')
                          ) : (
                            <span>Pick a date</span>
                          )}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={formData.paymentDate}
                          captionLayout="dropdown"
                          onSelect={(date) => {
                            if (date) {
                              setFormData({ ...formData, paymentDate: date });
                            }
                          }}
                        />
                      </PopoverContent>
                    </Popover>
                  </div>
                  <div className="grid gap-2">
                    <Label>CreditDate</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant={'outline'}
                          className="w-full justify-start text-left font-normal"
                        >
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {formData.date ? (
                            format(formData.date, 'PPP')
                          ) : (
                            <span>Pick a date</span>
                          )}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={formData.date}
                          captionLayout="dropdown"
                          onSelect={(date) => {
                            if (date) {
                              setFormData({ ...formData, date });
                            }
                          }}
                        />
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>
                <div className="flex flex-col md:flex-row gap-4 justify-between">
                  <div className="flex gap-4 ">
                    <div className="grid gap-2">
                      <Label htmlFor="customer">Customer *</Label>
                      <Select
                        value={formData.customerId}
                        onValueChange={(value) => {
                          const nextCurrency =
                            customers.find((c) => c.id === value)?.currency ||
                            'USD';
                          setSplits([]);
                          setFormData({
                            ...formData,
                            customerId: value,
                            amount: '',
                            localBankCharge: '',
                            foreignBankCharge: '',
                            exchangeRate: nextCurrency === 'JPY' ? '1' : '',
                            currency: nextCurrency,
                          });
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select a customer" />
                        </SelectTrigger>
                        <SelectContent>
                          {customers.map((customer) => (
                            <SelectItem key={customer.id} value={customer.id}>
                              {customer.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="currency">Currency</Label>
                      <Select
                        value={formData.currency}
                        onValueChange={(value) => {
                          setSplits([]);
                          setFormData({
                            ...formData,
                            currency: value,
                            amount: '',
                            localBankCharge: '',
                            foreignBankCharge: '',
                            exchangeRate: value === 'JPY' ? '1' : '',
                          });
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {currencies.map((currency) => (
                            <SelectItem
                              key={currency.code}
                              value={currency.code}
                            >
                              {currency.code}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
                <div className="grid md:grid-cols-2 gap-4 w-full">
                  <div className="grid gap-2 w-full">
                    <Label htmlFor="amount">Amount *</Label>
                    <Input
                      id="amount"
                      type="number"
                      step="0.01"
                      value={formData.amount}
                      disabled={!formData.customerId}
                      min="0"
                      onChange={(e) => {
                        const nextFormData = {
                          ...formData,
                          amount: e.target.value,
                        };
                        setFormData(nextFormData);
                      }}
                      placeholder="0.00"
                      required
                    />
                  </div>
                  <div className="grid gap-2 w-full">
                    <Label htmlFor="foreignBankCharge">
                      Foreign Bank Charge
                    </Label>
                    <Input
                      id="foreignBankCharge"
                      type="number"
                      step="0.01"
                      disabled={!formData.customerId}
                      value={formData.foreignBankCharge}
                      onChange={(e) => {
                        const nextFormData = {
                          ...formData,
                          foreignBankCharge: e.target.value,
                        };
                        setFormData(nextFormData);
                      }}
                      placeholder="0.00"
                    />
                  </div>
                </div>
                <div className="grid gap-4 md:grid-cols-2 w-full">
                  <div className="grid gap-2 w-full">
                    <Label htmlFor="JPYamount">Amount In JPY*</Label>
                    <Input
                      id="JPYamount"
                      type="number"
                      disabled={!formData.customerId}
                      readOnly
                      value={gross}
                      placeholder="0"
                      required
                    />
                  </div>{' '}
                  <div className="grid gap-2 w-full">
                    <Label htmlFor="exchangeRate">Exchange Rate</Label>
                    <Input
                      id="exchangeRate"
                      type="number"
                      step="0.01"
                      readOnly={formData.currency === 'JPY'}
                      disabled={!formData.customerId}
                      value={formData.exchangeRate}
                      onChange={(e) => {
                        const nextFormData = {
                          ...formData,
                          exchangeRate: e.target.value,
                        };
                        setFormData(nextFormData);
                      }}
                      placeholder="0.00"
                      required
                    />
                  </div>
                </div>{' '}
                <div className="grid md:grid-cols-2 gap-4 w-full">
                  <div className="grid gap-2 w-full">
                    <Label htmlFor="localBankCharge">Local Bank Charge</Label>
                    <Input
                      id="localBankCharge"
                      type="number"
                      step="0.01"
                      value={formData.localBankCharge}
                      disabled={!formData.customerId}
                      onChange={(e) => {
                        const nextFormData = {
                          ...formData,
                          localBankCharge: e.target.value,
                        };
                        setFormData(nextFormData);
                      }}
                      placeholder="0.00"
                    />
                  </div>
                  <div className="grid gap-2 w-full">
                    <Label htmlFor="receivedJPY">Received JPY</Label>
                    <Input
                      id="receivedJPY"
                      type="number"
                      step="0.01"
                      value={funds.amountInJPY}
                      readOnly
                      placeholder="0.00"
                    />
                  </div>
                </div>
                {formData.customerId && (
                  <AllocationEditor
                    customerId={formData.customerId}
                    currency={formData.currency}
                    funds={funds}
                    splits={splits}
                    onChange={setSplits}
                  />
                )}
              </div>
              <DialogFooter className="mt-4">
                <Button
                  type="button"
                  className="min-w-36"
                  variant={'outline'}
                  onClick={() => setIsDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  className="min-w-36"
                  type="submit"
                  isLoading={isLoading}
                >
                  Record Payment
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex-1 overflow-y-auto px-6 md:px-8 space-y-6 ">
        <Card>
          <CardHeader>
            <CardTitle>Payment History</CardTitle>
            <CardDescription>
              All recorded payments and their allocation status
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col md:flex-row items-end py-4 gap-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 w-full md:w-auto">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline">
                      Customers <ChevronDown />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="max-h-64 overflow-auto"
                  >
                    {customers.map((customer) => (
                      <DropdownMenuCheckboxItem
                        key={customer.id}
                        checked={selectedCustomers.includes(customer.name)}
                        onSelect={(e) => e.preventDefault()}
                        onCheckedChange={(checked) => {
                          setSelectedCustomers((prev) =>
                            checked
                              ? [...prev, customer.name]
                              : prev.filter((name) => name !== customer.name)
                          );
                        }}
                      >
                        {customer.name}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline">
                      Currency <ChevronDown />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {currencies.map((currency) => (
                      <DropdownMenuCheckboxItem
                        key={currency.code}
                        checked={selectedCurrencies.includes(currency.code)}
                        onSelect={(e) => e.preventDefault()}
                        onCheckedChange={(checked) => {
                          setSelectedCurrencies((prev) =>
                            checked
                              ? [...prev, currency.code]
                              : prev.filter((c) => c !== currency.code)
                          );
                        }}
                        className="capitalize"
                      >
                        {currency.code}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>

                <Button
                  onClick={() => {
                    setSelectedCustomers([]);
                    setSelectedCurrencies([]);
                    table.resetColumnFilters();
                  }}
                >
                  <FilterX className="" />
                  Reset Filters
                </Button>
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="ml-auto">
                    Columns <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {table
                    .getAllColumns()
                    .filter((column) => column.getCanHide())
                    .map((column) => {
                      return (
                        <DropdownMenuCheckboxItem
                          key={column.id}
                          className="capitalize"
                          checked={column.getIsVisible()}
                          onCheckedChange={(value) =>
                            column.toggleVisibility(!!value)
                          }
                        >
                          {column.id}
                        </DropdownMenuCheckboxItem>
                      );
                    })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <TableRow key={headerGroup.id}>
                      {headerGroup.headers.map((header) => {
                        return (
                          <TableHead key={header.id}>
                            {header.isPlaceholder
                              ? null
                              : flexRender(
                                  header.column.columnDef.header,
                                  header.getContext()
                                )}
                          </TableHead>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody>
                  {table.getRowModel().rows?.length ? (
                    table.getRowModel().rows.map((row) => (
                      <TableRow
                        key={row.id}
                        data-state={row.getIsSelected() && 'selected'}
                        className="cursor-pointer"
                        onClick={() => {
                          navigate(`/payments/${row.original.id}`);
                        }}
                      >
                        {row.getVisibleCells().map((cell) => (
                          <TableCell key={cell.id}>
                            {flexRender(
                              cell.column.columnDef.cell,
                              cell.getContext()
                            )}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))
                  ) : loading ? (
                    <TableRow>
                      <TableCell
                        colSpan={columns.length}
                        className="h-24 text-center"
                      >
                        <Spinner className="mx-auto" />
                      </TableCell>
                    </TableRow>
                  ) : (
                    <TableRow>
                      <TableCell
                        colSpan={columns.length}
                        className="h-24 text-center"
                      >
                        No Payments Found
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
          <CardFooter>
            <div className="flex flex-col justify-between gap-4 w-full md:flex-row">
              <div className="flex items-center gap-2 justify-center">
                <p className="text-sm text-muted-foreground">
                  Showing{' '}
                  {table.getState().pagination.pageIndex *
                    table.getState().pagination.pageSize +
                    1}
                  -
                  {Math.min(
                    (table.getState().pagination.pageIndex + 1) *
                      table.getState().pagination.pageSize,
                    table.getFilteredRowModel().rows.length
                  )}{' '}
                  of {table.getFilteredRowModel().rows.length} payments
                </p>
              </div>
              <Pagination>
                <PaginationContent>
                  {/* Previous Button */}
                  <PaginationItem>
                    <PaginationPrevious
                      onClick={() => table.previousPage()}
                      className={
                        !table.getCanPreviousPage()
                          ? 'pointer-events-none opacity-50'
                          : 'cursor-pointer'
                      }
                    />
                  </PaginationItem>

                  {/* Numbered Pages with Truncation */}
                  {paginationRange.map((item, idx) => (
                    <PaginationItem key={idx}>
                      {typeof item === 'string' ? (
                        <span className="px-2 text-muted-foreground">…</span>
                      ) : (
                        <PaginationLink
                          isActive={item === currentPage}
                          onClick={() => table.setPageIndex(item - 1)}
                          className="cursor-pointer"
                        >
                          {item}
                        </PaginationLink>
                      )}
                    </PaginationItem>
                  ))}

                  {/* Next Button */}
                  <PaginationItem>
                    <PaginationNext
                      onClick={() => table.nextPage()}
                      className={
                        !table.getCanNextPage()
                          ? 'pointer-events-none opacity-50'
                          : 'cursor-pointer'
                      }
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>

              <div className="flex justify-end ">
                <Select
                  value={table.getState().pagination.pageSize.toString()}
                  onValueChange={(value) => table.setPageSize(Number(value))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Rows per page" />
                  </SelectTrigger>
                  <SelectContent>
                    {[5, 10, 25, 50].map((size) => (
                      <SelectItem key={size} value={size.toString()}>
                        {size} per page
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
