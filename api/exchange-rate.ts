type VercelRequest = {
  query: {
    date?: string | string[];
    to?: string | string[];
  };
};

type VercelResponse = {
  status: (code: number) => VercelResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
};

type FrankfurterResponse = {
  amount?: number;
  base?: string;
  date?: string;
  rates?: Record<string, number>;
};

const toSingleValue = (value?: string | string[]) =>
  Array.isArray(value) ? value[0] : value;

const isValidCurrencyCode = (value: string) => /^[A-Z]{3}$/.test(value);

const isValidDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");

  const to = toSingleValue(req.query.to)?.trim().toUpperCase();
  const date = toSingleValue(req.query.date)?.trim();

  if (!to || !isValidCurrencyCode(to)) {
    res.status(400).json({ error: "Invalid target currency" });
    return;
  }

  if (date && !isValidDate(date)) {
    res.status(400).json({ error: "Invalid date" });
    return;
  }

  if (to === "JPY") {
    res.status(200).json({ base: "JPY", rate: 1, rates: { JPY: 1 } });
    return;
  }

  const path = date || "latest";
  const url = `https://api.frankfurter.app/${path}?from=JPY&to=${encodeURIComponent(
    to
  )}`;

  try {
    const response = await fetch(url);
    const data = (await response.json()) as FrankfurterResponse;

    if (!response.ok) {
      res.status(response.status).json({
        error: "Exchange rate provider failed",
        details: data,
      });
      return;
    }

    const rate = data.rates?.[to];
    if (typeof rate !== "number") {
      res.status(502).json({
        error: "Exchange rate provider returned an unexpected response",
        details: data,
      });
      return;
    }

    res.status(200).json({
      base: data.base || "JPY",
      date: data.date,
      rate,
      rates: data.rates,
      source: "frankfurter",
    });
  } catch (error) {
    console.error("Exchange rate proxy failed:", error);
    res.status(502).json({ error: "Unable to fetch exchange rate" });
  }
}
