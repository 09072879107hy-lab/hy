import { mkdir, writeFile } from 'node:fs/promises';

const symbols = [
  { output: 'SPY', query: 'SPY' },
  { output: 'QQQ', query: 'QQQ' },
  { output: 'GLD', query: 'GLD' },
  { output: 'ACW', query: 'ACWI' },
  { output: 'ACWI', query: 'ACWI' },
];

function normalizeBars(bars) {
  return bars
    .filter((bar) =>
      [bar.open, bar.high, bar.low, bar.close].every((number) => Number.isFinite(number)),
    )
    .sort((a, b) => a.time.localeCompare(b.time));
}

async function fetchYahooDaily(symbol) {
  const params = new URLSearchParams({
    range: '10y',
    interval: '1d',
    includePrePost: 'false',
    events: 'div,splits',
  });
  const response = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?${params.toString()}`,
    {
      headers: {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
        accept: 'application/json',
      },
    },
  );
  if (!response.ok) throw new Error(`Yahoo HTTP ${response.status}`);
  const payload = await response.json();
  const result = payload.chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) throw new Error('Yahoo returned no data');

  const bars = normalizeBars(
    result.timestamp.map((timestamp, index) => ({
      time: new Date(timestamp * 1000).toISOString().slice(0, 10),
      open: Number(quote.open?.[index]),
      high: Number(quote.high?.[index]),
      low: Number(quote.low?.[index]),
      close: Number(quote.close?.[index]),
    })),
  );
  if (!bars.length) throw new Error('Yahoo returned empty bars');
  return { bars, source: 'yahoo-finance-snapshot' };
}

async function fetchStooqDaily(symbol) {
  const response = await fetch(`https://stooq.com/q/d/l/?s=${symbol.toLowerCase()}.us&i=d`, {
    headers: { 'user-agent': 'Mozilla/5.0' },
  });
  if (!response.ok) throw new Error(`Stooq HTTP ${response.status}`);
  const text = await response.text();
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2 || /no data/i.test(text)) throw new Error('Stooq returned no data');

  const bars = normalizeBars(
    lines.slice(1).map((line) => {
      const [date, open, high, low, close] = line.split(',');
      return {
        time: date,
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
      };
    }),
  );
  if (!bars.length) throw new Error('Stooq returned empty bars');
  return { bars, source: 'stooq-snapshot' };
}

async function fetchDaily(symbol) {
  try {
    return await fetchYahooDaily(symbol);
  } catch (firstError) {
    try {
      return await fetchStooqDaily(symbol);
    } catch (secondError) {
      throw new Error(`${firstError.message}; ${secondError.message}`);
    }
  }
}

await mkdir('data', { recursive: true });

for (const symbol of symbols) {
  const result = await fetchDaily(symbol.query);
  const payload = {
    ...result,
    symbol: symbol.output,
    generatedAt: new Date().toISOString(),
  };
  await writeFile(`data/${symbol.output}.json`, JSON.stringify(payload), 'utf8');
  console.log(`${symbol.output}: ${payload.bars.length} bars from ${payload.source}`);
}
