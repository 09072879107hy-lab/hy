import { createElement, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  createChart,
} from 'lightweight-charts';

const h = createElement;
const viteEnv = import.meta.env || {};
const API_KEY =
  window.__ETF_ENV__?.VITE_ALPHA_VANTAGE_API_KEY || viteEnv.VITE_ALPHA_VANTAGE_API_KEY;

const ASSETS = [
  {
    symbol: 'SPY',
    nameJa: 'S&P500 ETF',
    description: '米国大型株の代表指数',
    annualReturn: 0.06,
    querySymbols: ['SPY'],
  },
  {
    symbol: 'QQQ',
    nameJa: 'NASDAQ100 ETF',
    description: '米国大型グロース中心',
    annualReturn: 0.07,
    querySymbols: ['QQQ'],
  },
  {
    symbol: 'GLD',
    nameJa: '金ETF',
    description: '金価格連動の大型ETF',
    annualReturn: 0.03,
    querySymbols: ['GLD'],
  },
  {
    symbol: 'ACW',
    nameJa: '全世界株式ETF',
    description: '全世界株式の確認用',
    annualReturn: 0.05,
    querySymbols: ['ACW', 'ACWI'],
  },
];

const PERIODS = [
  { key: '1M', label: '1ヶ月', days: 31 },
  { key: '3M', label: '3ヶ月', days: 92 },
  { key: '6M', label: '6ヶ月', days: 184 },
  { key: '1Y', label: '1年', days: 366 },
  { key: '5Y', label: '5年', days: 366 * 5 },
  { key: '10Y', label: '10年', days: 366 * 10 },
  { key: '2018', label: '2018年〜', start: '2018-01-01' },
];

const yenFormatter = new Intl.NumberFormat('ja-JP', {
  style: 'currency',
  currency: 'JPY',
  maximumFractionDigits: 0,
});

function parseAlphaVantageDaily(payload) {
  const series = payload['Time Series (Daily)'];
  if (!series) {
    const message =
      payload.Note ||
      payload.Information ||
      payload['Error Message'] ||
      '日足データを取得できませんでした。APIキー、銘柄、利用制限を確認してください。';
    throw new Error(message);
  }

  return Object.entries(series)
    .map(([date, value]) => ({
      time: date,
      open: Number(value['1. open']),
      high: Number(value['2. high']),
      low: Number(value['3. low']),
      close: Number(value['4. close']),
    }))
    .filter((bar) =>
      [bar.open, bar.high, bar.low, bar.close].every((number) => Number.isFinite(number)),
    )
    .sort((a, b) => a.time.localeCompare(b.time));
}

function createFallbackBars(asset) {
  const bars = [];
  const today = new Date();
  const base = asset.symbol === 'QQQ' ? 440 : asset.nameJa.includes('金') ? 190 : 490;
  let close = base;

  for (let index = 900; index >= 0; index -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - index);
    const day = date.getDay();
    if (day === 0 || day === 6) continue;

    const wave = Math.sin(index / 19) * 0.008 + Math.cos(index / 43) * 0.005;
    const drift = asset.annualReturn / 252;
    const shock = index % 173 === 0 ? -0.035 : 0;
    const nextClose = Math.max(10, close * (1 + drift + wave + shock));
    const open = close * (1 + Math.sin(index / 11) * 0.004);
    const high = Math.max(open, nextClose) * (1 + 0.006 + Math.abs(Math.sin(index)) * 0.006);
    const low = Math.min(open, nextClose) * (1 - 0.006 - Math.abs(Math.cos(index)) * 0.005);

    bars.push({
      time: date.toISOString().slice(0, 10),
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(nextClose.toFixed(2)),
    });
    close = nextClose;
  }

  return bars;
}

async function fetchDailyBars(asset) {
  let lastError;
  for (const querySymbol of asset.querySymbols) {
    const params = new URLSearchParams({ symbol: querySymbol });
    const dataUrl = `data/${encodeURIComponent(querySymbol)}.json`;
    const apiUrl = `api/daily?${params.toString()}`;
    const isGitHubPages = window.location.hostname.endsWith('github.io');
    const candidates = isGitHubPages ? [dataUrl, apiUrl] : [apiUrl, dataUrl];

    for (const url of candidates) {
      try {
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) {
          const errorPayload = await response.json().catch(() => ({}));
          throw new Error(errorPayload.error || `HTTP ${response.status}`);
        }
        const payload = await response.json();
        return {
          bars: payload.bars,
          source: payload.source || 'github-pages-data',
          queriedSymbol: payload.symbol || querySymbol,
        };
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw lastError || new Error('?????????????????');
}

function convertBarsToYen(data, usdJpy) {
  return data.map((bar) => ({
    time: bar.time,
    open: Number((bar.open * usdJpy).toFixed(0)),
    high: Number((bar.high * usdJpy).toFixed(0)),
    low: Number((bar.low * usdJpy).toFixed(0)),
    close: Number((bar.close * usdJpy).toFixed(0)),
  }));
}

function filterByPeriod(data, periodKey) {
  const period = PERIODS.find((item) => item.key === periodKey) ?? PERIODS[3];
  if (!data.length) return [];
  if (period.start) {
    return data.filter((bar) => bar.time >= period.start);
  }
  const last = new Date(data[data.length - 1].time);
  const start = new Date(last);
  start.setDate(last.getDate() - period.days);
  return data.filter((bar) => new Date(bar.time) >= start);
}

function calculateDrawdown(data) {
  if (data.length < 2) return 0;
  let peak = data[0].close;
  let maxDrop = 0;
  data.forEach((bar) => {
    peak = Math.max(peak, bar.close);
    maxDrop = Math.min(maxDrop, (bar.close - peak) / peak);
  });
  return maxDrop;
}

function calculateProjection({ monthlyContribution, currentAge, retirementAge, annualReturn }) {
  const months = Math.max(0, (retirementAge - currentAge) * 12);
  const monthlyRate = Math.pow(1 + annualReturn, 1 / 12) - 1;
  if (months === 0) return 0;
  if (monthlyRate === 0) return monthlyContribution * months;
  return monthlyContribution * ((Math.pow(1 + monthlyRate, months) - 1) / monthlyRate);
}

function useDailyBars(asset) {
  const [state, setState] = useState({
    data: [],
    loading: true,
    error: '',
    source: '',
    queriedSymbol: asset.symbol,
  });

  useEffect(() => {
    let alive = true;
    setState((current) => ({ ...current, loading: true, error: '' }));

    fetchDailyBars(asset)
      .then((result) => {
        if (!alive) return;
        setState({
          data: result.bars,
          loading: false,
          error: '',
          source: result.source,
          queriedSymbol: result.queriedSymbol,
        });
      })
      .catch((error) => {
        if (!alive) return;
        setState({
          data: [],
          loading: false,
          error: error.message,
          source: '',
          queriedSymbol: asset.symbol,
        });
      });

    return () => {
      alive = false;
    };
  }, [asset]);

  return state;
}

function ChartPanel({ data, periodKey, usdJpy }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const candleRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current) return undefined;

    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#111827' },
        textColor: '#d7deea',
        fontFamily: "'Inter', 'Noto Sans JP', system-ui, sans-serif",
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.12)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.12)' },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.25)',
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.25)',
        timeVisible: false,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
      handleScale: { pinch: true, axisPressedMouseMove: true, mouseWheel: true },
    });

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: '#16c784',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#16c784',
      wickDownColor: '#ef4444',
      priceFormat: {
        type: 'custom',
        formatter: (price) => yenFormatter.format(price),
      },
    });
    chartRef.current = chart;
    candleRef.current = candles;

    return () => chart.remove();
  }, []);

  useEffect(() => {
    if (!chartRef.current || !candleRef.current) return;

    const visibleData = filterByPeriod(data, periodKey);
    const yenVisibleData = convertBarsToYen(visibleData, usdJpy);

    candleRef.current.setData(yenVisibleData);
    chartRef.current.timeScale().fitContent();
  }, [data, periodKey, usdJpy]);

  return h('div', {
    ref: containerRef,
    className: 'chartSurface',
    'aria-label': '日足ローソク足チャート',
  });
}

function Metric({ label, value, tone = 'neutral' }) {
  return h(
    'div',
    { className: `metric metric-${tone}` },
    h('span', null, label),
    h('strong', null, value),
  );
}

function App() {
  const [selectedSymbol, setSelectedSymbol] = useState('SPY');
  const [periodKey, setPeriodKey] = useState('2018');
  const [monthlyContribution, setMonthlyContribution] = useState(50000);
  const [currentAge, setCurrentAge] = useState(35);
  const [retirementAge, setRetirementAge] = useState(65);
  const [usdJpy, setUsdJpy] = useState(155);
  const [syncState, setSyncState] = useState('standby');

  const selectedAsset = ASSETS.find((asset) => asset.symbol === selectedSymbol) ?? ASSETS[0];
  const { data, loading, error, source, queriedSymbol } = useDailyBars(selectedAsset);
  const visibleData = useMemo(() => filterByPeriod(data, periodKey), [data, periodKey]);
  const latest = visibleData[visibleData.length - 1];
  const previous = visibleData[visibleData.length - 2];
  const first = visibleData[0];
  const returnRate = first && latest ? (latest.close - first.close) / first.close : 0;
  const dailyChangeRate = previous && latest ? (latest.close - previous.close) / previous.close : 0;
  const dailyChangeAmountJPY = previous && latest ? (latest.close - previous.close) * usdJpy : 0;
  const drawdown = calculateDrawdown(visibleData);
  const projectedAsset = calculateProjection({
    monthlyContribution,
    currentAge,
    retirementAge,
    annualReturn: selectedAsset.annualReturn,
  });
  const crashLevel =
    drawdown <= -0.2 ? 'danger' : drawdown <= -0.1 || returnRate <= -0.08 ? 'warning' : 'calm';

  const lifeCeoPayload = useMemo(
    () => ({
      destination: '人生統括CEO',
      purpose: 'chart-check-only',
      symbol: selectedAsset.symbol,
      nameJa: selectedAsset.nameJa,
      period: periodKey,
      monthlyContribution,
      currentAge,
      retirementAge,
      projectedAsset65: Math.round(projectedAsset),
      crashLevel,
      usdJpy,
      latestCloseUSD: latest?.close ?? null,
      latestCloseJPY: latest ? Math.round(latest.close * usdJpy) : null,
      dailyChangePercent: Number((dailyChangeRate * 100).toFixed(2)),
      dailyChangeAmountJPY: Math.round(dailyChangeAmountJPY),
      updatedAt: new Date().toISOString(),
    }),
    [
      crashLevel,
      currentAge,
      dailyChangeAmountJPY,
      dailyChangeRate,
      latest?.close,
      monthlyContribution,
      periodKey,
      projectedAsset,
      retirementAge,
      selectedAsset.nameJa,
      selectedAsset.symbol,
      usdJpy,
    ],
  );

  function syncLifeCeo() {
    localStorage.setItem('lifeCeoEtfConsole', JSON.stringify(lifeCeoPayload));
    window.dispatchEvent(new CustomEvent('life-ceo-sync', { detail: lifeCeoPayload }));
    setSyncState('synced');
    window.setTimeout(() => setSyncState('standby'), 1800);
  }

  return h(
    'main',
    { className: 'appShell' },
    h(
      'section',
      { className: 'topBar' },
      h('div', null, h('p', { className: 'eyebrow' }, '投資判断ではなくチャート確認用'), h('h1', null, 'ETF日足ローソク足')),
      h(
        'div',
        { className: `crashBadge ${crashLevel}` },
        h('span', null, '暴落警報'),
        h('strong', null, crashLevel === 'danger' ? '警戒' : crashLevel === 'warning' ? '注意' : '平常'),
      ),
    ),
    h(
      'section',
      { className: 'symbolRail', 'aria-label': '銘柄切替' },
      ASSETS.map((asset) =>
        h(
          'button',
          {
            className: asset.symbol === selectedSymbol ? 'assetButton active' : 'assetButton',
            key: asset.symbol,
            onClick: () => setSelectedSymbol(asset.symbol),
            type: 'button',
          },
          h('strong', null, asset.symbol),
          h('span', null, asset.nameJa),
        ),
      ),
    ),
    h(
      'section',
      { className: 'workspace' },
      h(
        'div',
        { className: 'chartBlock' },
        h(
          'div',
          { className: 'chartHeader' },
          h(
            'div',
            null,
            h('p', { className: 'eyebrow' }, selectedAsset.nameJa),
            h('h2', null, selectedAsset.symbol),
            h('span', null, selectedAsset.description),
          ),
          h(
            'div',
            { className: 'periodControl', 'aria-label': '期間切替' },
            PERIODS.map((period) =>
              h(
                'button',
                {
                  className: period.key === periodKey ? 'periodButton active' : 'periodButton',
                  key: period.key,
                  onClick: () => setPeriodKey(period.key),
                  type: 'button',
                },
                period.label,
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'chartWrap' },
          h(ChartPanel, { data, periodKey, usdJpy }),
          loading ? h('div', { className: 'overlay' }, 'データ取得中') : null,
          error ? h('div', { className: 'overlay error' }, error) : null,
        ),
        h(
          'div',
          { className: 'legend' },
          h('span', { className: 'legendItem candle' }, '日足ローソク'),
        ),
      ),
      h(
        'aside',
        { className: 'sidePanel' },
        h(
          'div',
          { className: 'panelSection' },
          h('h3', null, '市場スナップ'),
          h(
            'div',
            { className: 'metricsGrid' },
            h(Metric, {
              label: '終値',
              value: latest ? yenFormatter.format(latest.close * usdJpy) : '-',
            }),
            h(Metric, {
              label: '前日比',
              value: previous
                ? `${(dailyChangeRate * 100).toFixed(2)}% / ${dailyChangeAmountJPY >= 0 ? '+' : ''}${yenFormatter.format(dailyChangeAmountJPY)}`
                : '-',
              tone: dailyChangeRate < 0 ? 'bad' : 'good',
            }),
            h(Metric, {
              label: '期間騰落',
              value: `${(returnRate * 100).toFixed(2)}%`,
              tone: returnRate < 0 ? 'bad' : 'good',
            }),
            h(Metric, {
              label: '最大下落',
              value: `${(drawdown * 100).toFixed(2)}%`,
              tone: drawdown <= -0.1 ? 'bad' : 'neutral',
            }),
            h(Metric, {
              label: 'データ',
              value: source === 'sample' ? 'サンプル' : queriedSymbol,
              tone: source === 'sample' ? 'neutral' : 'good',
            }),
          ),
        ),
        h(
          'div',
          { className: 'panelSection' },
          h('h3', null, '65歳予測資産'),
          h(
            'label',
            { className: 'inputRow' },
            h('span', null, '毎月の積立額'),
            h('input', {
              inputMode: 'numeric',
              min: '0',
              step: '1000',
              type: 'number',
              value: monthlyContribution,
              onChange: (event) => setMonthlyContribution(Number(event.target.value)),
            }),
          ),
          h(
            'label',
            { className: 'inputRow' },
            h('span', null, 'USD/JPY'),
            h('input', {
              inputMode: 'decimal',
              min: '1',
              step: '0.1',
              type: 'number',
              value: usdJpy,
              onChange: (event) => setUsdJpy(Number(event.target.value) || 1),
            }),
          ),
          h(
            'label',
            { className: 'inputRow split' },
            h('span', null, '現在年齢'),
            h('input', {
              inputMode: 'numeric',
              min: '0',
              max: '100',
              type: 'number',
              value: currentAge,
              onChange: (event) => setCurrentAge(Number(event.target.value)),
            }),
          ),
          h(
            'label',
            { className: 'inputRow split' },
            h('span', null, '予測年齢'),
            h('input', {
              inputMode: 'numeric',
              min: '1',
              max: '100',
              type: 'number',
              value: retirementAge,
              onChange: (event) => setRetirementAge(Number(event.target.value)),
            }),
          ),
          h(
            'div',
            { className: 'projection' },
            h('span', null, `${selectedAsset.symbol}想定リターン年${(selectedAsset.annualReturn * 100).toFixed(1)}%`),
            h('strong', null, yenFormatter.format(projectedAsset)),
          ),
        ),
        h(
          'div',
          { className: 'panelSection lifeCeo' },
          h('h3', null, '人生統括CEO 連携'),
          h('p', null, '選択銘柄、期間、積立条件、暴落警報をローカル連携データとして保存します。'),
          h(
            'button',
            { className: 'syncButton', type: 'button', onClick: syncLifeCeo },
            syncState === 'synced' ? '連携済み' : '連携する',
          ),
        ),
      ),
    ),
    h(
      'footer',
      null,
      h('span', null, 'Alpha Vantage TIME_SERIES_DAILY / TradingView Lightweight Charts'),
      h('a', { href: 'https://www.tradingview.com/', target: '_blank', rel: 'noreferrer' }, 'TradingView'),
    ),
  );
}

createRoot(document.getElementById('root')).render(h(App));
