import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Download, Eye, Send } from "lucide-react";
import { toast } from "sonner";

import {
  getInvoiceMetadataSettings,
  getQuoteById,
  updateQuote,
} from "@/Config/firestore";
import type { Quote } from "@/Config/types";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { downloadQuotePdf, previewQuotePdf } from "@/lib/invoicePdf";

export default function QuoteDetails() {
  const navigate = useNavigate();
  const { id: quoteId } = useParams();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!quoteId) return;

    const fetchQuote = async () => {
      try {
        const data = await getQuoteById(quoteId);
        setQuote(data);
      } catch (error) {
        console.error("Error fetching quote:", error);
        toast.error("Failed to load quote");
      } finally {
        setLoading(false);
      }
    };

    fetchQuote();
  }, [quoteId]);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "draft":
        return <Badge className="bg-zinc-600 text-zinc-100">Draft</Badge>;
      case "pending":
        return <Badge className="bg-red-800 text-red-100">Pending</Badge>;
      case "sent":
        return <Badge className="bg-green-800 text-green-100">Sent</Badge>;
      default:
        return <Badge variant="secondary">{status}</Badge>;
    }
  };

  const handleMarkAsSent = async () => {
    if (!quote || quote.status !== "pending") return;

    try {
      await updateQuote(quote.id, { status: "sent" });
      setQuote({ ...quote, status: "sent" });
      toast.success("Quote marked as sent");
    } catch (error) {
      console.error("Error marking quote as sent:", error);
      toast.error("Failed to mark quote as sent");
    }
  };

  const handlePdfAction = async (mode: "preview" | "download") => {
    if (!quote || quote.status === "draft") return;

    try {
      const metadata = await getInvoiceMetadataSettings();
      if (mode === "download") {
        await downloadQuotePdf(quote, metadata);
      } else {
        await previewQuotePdf(quote, metadata);
      }
    } catch (error) {
      console.error("Error generating quote PDF:", error);
      toast.error("Failed to generate quote PDF");
    }
  };

  if (loading) {
    return (
      <div className="p-6 md:p-8">
        <Button onClick={() => navigate(-1)} variant="ghost" className="mb-4">
          <ArrowLeft className="mr-2 h-4 w-4" /> Back
        </Button>
        <div className="flex min-h-[85vh] items-center justify-center">
          <Spinner size="large" />
        </div>
      </div>
    );
  }

  if (!quote) return null;

  const quoteTotalWeight =
    quote.totalWeight ??
    (quote.itemGroups || [])
      .flatMap((group) => group.items || [])
      .reduce(
        (sum, item) =>
          sum + (item.totalWeight ?? (item.weight ?? 0) * (item.quantity ?? 0)),
        0
      );

  return (
    <div className="p-6 md:p-8">
      <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Button onClick={() => navigate(-1)} variant="ghost">
          <ArrowLeft className="h-4 w-4" /> Back
        </Button>
        <div className="flex gap-2">
          {quote.status === "pending" && (
            <Button variant="outline" onClick={handleMarkAsSent}>
              <Send className="h-4 w-4" />
              Mark as Sent
            </Button>
          )}
          <Button
            variant="outline"
            disabled={quote.status === "draft"}
            onClick={() => handlePdfAction("preview")}
          >
            <Eye className="h-4 w-4" />
            Preview PDF
          </Button>
          <Button
            disabled={quote.status === "draft"}
            onClick={() => handlePdfAction("download")}
          >
            <Download className="h-4 w-4" />
            Download PDF
          </Button>
        </div>
      </div>

      <Card>
        <CardContent>
          <CardTitle className="text-2xl font-bold">
            Quote Information
          </CardTitle>
          <CardDescription className="mb-4">{quote.quoteNo}</CardDescription>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <p className="text-sm text-muted-foreground">Customer</p>
              <p className="font-medium">{quote.customerName}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Date</p>
              <p className="font-medium">
                {quote.date.toLocaleDateString("ja-JP")}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Status</p>
              <p className="font-medium capitalize">
                {getStatusBadge(quote.status)}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Currency</p>
              <p className="font-medium capitalize">{quote.currency}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Exchange Rate</p>
              <p className="font-medium">{quote.exchangeRate ?? 1}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Total Amount</p>
              <p className="font-medium">
                {new Intl.NumberFormat("en-US", {
                  style: "currency",
                  currency: quote.currency || "JPY",
                }).format(quote.totalAmount)}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Total Weight</p>
              <p className="font-medium">{quoteTotalWeight} kg</p>
            </div>
            {(quote.invoiceNo || quote.invoiceId) && (
              <div>
                <p className="text-sm text-muted-foreground">Invoice Created</p>
                {quote.invoiceId ? (
                  <button
                    type="button"
                    className="font-medium text-blue-600 underline"
                    onClick={() => navigate(`/invoices/${quote.invoiceId}`)}
                  >
                    {quote.invoiceNo || quote.invoiceId}
                  </button>
                ) : (
                  <p className="font-medium">{quote.invoiceNo}</p>
                )}
              </div>
            )}
            {quote.remarks && (
              <div>
                <p className="text-sm text-muted-foreground">Remarks</p>
                <p className="font-medium">{quote.remarks}</p>
              </div>
            )}
            {quote.quoteLink && (
              <div>
                <p className="text-sm text-muted-foreground">Quote File</p>
                <a
                  href={quote.quoteLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-blue-600 underline"
                >
                  View Quote
                </a>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardContent>
          <CardTitle className="mb-4 text-lg font-semibold">Items</CardTitle>
          {quote.itemGroups && quote.itemGroups.length > 0 ? (
            <div className="space-y-4">
              {quote.itemGroups.map((group) => (
                <div key={group.id}>
                  {group.isShow && (
                    <h3 className="mb-2 font-medium">{group.name}</h3>
                  )}
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>No</TableHead>
                        <TableHead>Item</TableHead>
                        <TableHead>Part No</TableHead>
                        <TableHead>Qty</TableHead>
                        <TableHead>Unit Price</TableHead>
                        <TableHead>Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(group.items || []).map((item, index) => (
                        <TableRow key={`${group.id}-${index}`}>
                          <TableCell>{item.lineNo ?? index + 1}</TableCell>
                          <TableCell>{item.itemName}</TableCell>
                          <TableCell>{item.partNo || "-"}</TableCell>
                          <TableCell>{item.quantity}</TableCell>
                          <TableCell>
                            {new Intl.NumberFormat("en-US", {
                              style: "currency",
                              currency: quote.currency || "JPY",
                            }).format(item.unitPrice)}
                          </TableCell>
                          <TableCell>
                            {new Intl.NumberFormat("en-US", {
                              style: "currency",
                              currency: quote.currency || "JPY",
                            }).format(item.totalPrice)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No items found.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
