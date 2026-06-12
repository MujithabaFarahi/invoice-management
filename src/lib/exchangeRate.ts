import { format } from "date-fns";

import { toFixed4 } from "@/lib/utils";

type ExchangeRateResponse = {
  rate?: number;
  rates?: Record<string, number>;
};

export const fetchJpyExchangeRate = async (
  currencyCode: string,
  date?: Date
): Promise<number | null> => {
  const normalizedCurrency = currencyCode.trim().toUpperCase();

  if (!normalizedCurrency) return null;
  if (normalizedCurrency === "JPY") return 1;

  const params = new URLSearchParams({ to: normalizedCurrency });
  if (date) {
    params.set("date", format(date, "yyyy-MM-dd"));
  }

  const response = await fetch(`/api/exchange-rate?${params.toString()}`, {
    headers: {
      Accept: "application/json",
    },
  });
  const contentType = response.headers.get("content-type") || "";

  if (!response.ok) {
    throw new Error(`Exchange API failed: ${response.status}`);
  }

  if (!contentType.includes("application/json")) {
    throw new Error("Exchange API returned a non-JSON response");
  }

  const data = (await response.json()) as ExchangeRateResponse;
  const rate = data.rate ?? data.rates?.[normalizedCurrency];

  return rate ? toFixed4(rate) : null;
};
