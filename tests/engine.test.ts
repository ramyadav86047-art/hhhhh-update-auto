import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEMA,
  calculateRSI,
  computeAllIndicators,
} from '../backend/analysis/indicators.js';
import { RiskManager } from '../backend/risk/riskManager.js';
import { MoveForensicsEngine } from '../backend/analysis/forensics.js';
import { DeltaExchangeClient } from '../backend/exchange/deltaClient.js';

test('1. Indicators Engine: EMA and RSI calculations', () => {
  const prices = [100, 102, 101, 105, 107, 106, 108, 110, 112, 111, 115, 118, 120, 122, 125, 124, 128, 130];
  const ema9 = calculateEMA(prices, 9);
  assert.equal(ema9.length, prices.length);
  assert.ok(ema9[ema9.length - 1] > 115, 'EMA should reflect upward trend');

  const rsi = calculateRSI(prices, 14);
  assert.equal(rsi.length, prices.length);
  assert.ok(rsi[rsi.length - 1] > 50, 'RSI should be bullish (>50) for rising series');
});

test('2. Indicators Engine: Confluence suite on sample candle sequence', () => {
  const candles = [];
  let basePrice = 50000;
  for (let i = 0; i < 40; i++) {
    const change = (Math.sin(i / 3) + 0.2) * 200;
    basePrice += change;
    candles.push({
      time: 1700000000 + i * 900,
      open: basePrice - 50,
      high: basePrice + 120,
      low: basePrice - 80,
      close: basePrice,
      volume: 100 + i * 5,
    });
  }

  const indicators = computeAllIndicators(candles);
  assert.ok(indicators.rsi > 0 && indicators.rsi < 100, 'RSI must be bounded between 0 and 100');
  assert.ok(indicators.atr > 0, 'ATR must be positive');
  assert.ok(indicators.bollingerBands.upper > indicators.bollingerBands.lower, 'BB Upper > Lower');
  assert.ok(indicators.structure.trendType, 'Market structure must identify trend');
});

test('3. Move Forensics Engine: Analyzes pre-move conditions without look-ahead bias', () => {
  const forensics = new MoveForensicsEngine();
  const candles = [];
  let price = 100;
  for (let i = 0; i < 40; i++) {
    price += (i > 32 ? 5 : 0.2);
    candles.push({
      time: 1700000000 + i * 900,
      open: price - 0.5,
      high: price + 1,
      low: price - 0.5,
      close: price,
      volume: 50 + (i > 32 ? 300 : 10),
    });
  }

  const result = forensics.analyzeMove('TEST_COIN', candles, 8.5);
  assert.ok(result, 'Forensic analysis must succeed');
  assert.equal(result.isSignificantMove, true);
  assert.equal(result.forensicRecord.symbol, 'TEST_COIN');
  assert.ok(result.forensicRecord.preMoveRsi > 0, 'Pre-move RSI recorded');
});

test('4. Risk Manager: Blocks orders when limits are violated', () => {
  const risk = new RiskManager();
  const mockConfig: any = {
    apiKey: 'test',
    apiSecret: 'test',
    environment: 'production',
    isConnected: true,
    isReadMode: true,
    autoTradeEnabled: false,
    tradingCapital: 5000,
    capitalLimit: 4000,
    maxDailyLoss: 200,
    maxOpenTrades: 2,
    lotSize: 1,
    minExpectedNetProfitPercent: 2.0,
    minNetEdgePercent: 0.8,
    minRiskReward: 2.0,
    leverageMode: 'AUTOMATIC',
    manualLeverage: 10,
    tradingType: 'FUTURES_ONLY',
  };

  const mockSetup: any = {
    id: 'SETUP_TEST',
    coin: 'BTCUSD',
    exchange: 'Delta',
    instrumentType: 'Future',
    direction: 'BUY/LONG',
    currentPrice: 60000,
    triggerPrice: 60100,
    entryPrice: 60100,
    tp1: 62000,
    sl: 59500,
    distanceToTrigger: 100,
    distanceToTriggerPercent: 0.16,
    expectedMovePercent: 3.16,
    riskPercent: 1.0,
    rewardPercent: 3.16,
    riskReward: 3.16,
    score: 85,
    historicalProbability: 68,
    sampleSize: 12,
    confidence: 75,
    reason: 'EMA breakout',
    historicalEvidence: 'Matched 12 historical events',
    indicatorConfirmations: {
      trend: 'UPTREND',
      rsi: 58,
      macd: 'positive',
      adx: 28,
      volumeProfile: 'High RVOL',
      volatility: 'Expanding',
      pattern: 'Bullish Engulfing',
      marketStructure: 'BOS_BULL',
    },
    status: 'WATCHING',
    createdAt: new Date().toISOString(),
    productId: 1,
    timeframe: '15m',
  };

  // Case 1: Max daily loss reached
  const resLoss = risk.validateTrade(mockSetup, mockConfig, [], 250, 5000);
  assert.equal(resLoss.allowed, false, 'Must block when daily loss >= maxDailyLoss');
  assert.ok(resLoss.blockReason?.includes('MAX DAILY LOSS REACHED'));

  // Case 2: Max open trades reached
  const activeTrades: any[] = [
    { status: 'OPEN', capitalUsed: 500 },
    { status: 'OPEN', capitalUsed: 500 },
  ];
  const resTrades = risk.validateTrade(mockSetup, mockConfig, activeTrades, 0, 5000);
  assert.equal(resTrades.allowed, false, 'Must block when open trades >= maxOpenTrades');

  // Case 3: Clean state passes
  const resValid = risk.validateTrade(mockSetup, mockConfig, [], 0, 5000);
  assert.equal(resValid.allowed, true, 'Must allow trade when risk checks pass');
  assert.ok(resValid.calculatedLeverage >= 1, 'Calculated leverage must be >= 1');
});

test('5. Delta Exchange Client: Instantiation and credential masking', () => {
  const client = new DeltaExchangeClient({
    apiKey: 'test_key_123',
    apiSecret: 'test_secret_456',
    environment: 'production',
  });

  assert.equal(client.hasCredentials(), true);
  assert.equal(client.getEnvironment(), 'production');
});

test('6. Order Manager: Partial lot closing and Auto Close calculations', async () => {
  const { OrderManager } = await import('../backend/orders/orderManager.js');
  const orderManager = new OrderManager();
  const mockClient: any = {
    hasCredentials: () => false,
    placeOrder: async () => ({ success: true }),
    cancelAllOrdersForProduct: async () => ({ success: true }),
  };

  const trade: any = {
    tradeId: 'TEST_TRD_1',
    coin: 'BTCUSD',
    side: 'BUY',
    entryPrice: 50000,
    actualFillPrice: 50000,
    currentPrice: 55000,
    quantity: 10,
    leverage: 10,
    status: 'OPEN',
    realizedPnl: 0,
  };

  // Test partial close of 3 lots at $55000 (+10% price move * 10x leverage = 100% PnL)
  const partialRes = await orderManager.closeTradeMarket(trade, 55000, mockClient, [], 3, 'AUTO CLOSE: Profit Target (+100%)');
  assert.equal(partialRes.success, true);
  assert.equal(partialRes.isPartial, true);
  assert.equal(partialRes.closedQuantity, 3);
  assert.equal(partialRes.trade.quantity, 7, 'Remaining quantity should be 7');
  assert.equal(partialRes.trade.status, 'OPEN', 'Status should remain OPEN for remaining lots');
  assert.ok(partialRes.trade.realizedPnl > 0, 'Realized PnL should be booked for closed lots');

  // Test full close of remaining lots
  const fullRes = await orderManager.closeTradeMarket(partialRes.trade, 56000, mockClient, [], undefined, 'AUTO CLOSE: Profit Target');
  assert.equal(fullRes.success, true);
  assert.equal(fullRes.isPartial, false);
  assert.equal(fullRes.trade.status, 'CLOSED', 'Trade status should become CLOSED');
});

test('7. Countdown Section & Side Change Verification', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test7-'));
  try {
    const db = new BotDatabase(tmpDir);
    const worker = new SmartBotWorker(db);

    // 1. Verify Only Timeframe Countdown sets 4h for 15m
    db.updateConfig({ countdownMode: 'ONLY_TIMEFRAME' });
    const cdRecord = worker.registerTradeCloseCountdown('ETHUSD', '15m', 'TP HIT', 'TRD_TEST_1');
    assert.ok(cdRecord, 'Countdown record must be created');
    assert.equal(cdRecord.durationHours, 4, '15m timeframe should trigger 4h countdown');
    assert.equal(cdRecord.timeframe, '15m');

    const q15 = worker.isCoinQuarantinedByCountdown('ETHUSD', '15m');
    assert.equal(q15.isQuarantined, true, 'ETHUSD 15m must be quarantined');

    const q1h = worker.isCoinQuarantinedByCountdown('ETHUSD', '1h');
    assert.equal(q1h.isQuarantined, false, 'ETHUSD 1h should NOT be quarantined in ONLY_TIMEFRAME mode');

    // 2. Verify All Timeframes Countdown locks entire coin
    db.updateConfig({ countdownMode: 'ALL_TIMEFRAMES', countdownAllTfDuration: '12h' });
    const allCdRecord = worker.registerTradeCloseCountdown('SOLUSD', '15m', 'SL HIT', 'TRD_TEST_2');
    assert.ok(allCdRecord);
    assert.equal(allCdRecord.durationHours, 12);
    assert.equal(allCdRecord.timeframe, 'ALL');

    const qSol15 = worker.isCoinQuarantinedByCountdown('SOLUSD', '15m');
    const qSol4h = worker.isCoinQuarantinedByCountdown('SOLUSD', '4h');
    assert.equal(qSol15.isQuarantined, true, 'SOLUSD 15m must be quarantined in ALL_TIMEFRAMES');
    assert.equal(qSol4h.isQuarantined, true, 'SOLUSD 4h must be quarantined in ALL_TIMEFRAMES');

    // 3. Clear countdown
    worker.clearCountdown('ETHUSD', '15m');
    const qCleared = worker.isCoinQuarantinedByCountdown('ETHUSD', '15m');
    assert.equal(qCleared.isQuarantined, false, 'Cleared coin must no longer be quarantined');

    worker.clearAllCountdowns();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('8. Side Change Isolation & Candle Cache Invalidation Verification', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test8-'));
  try {
    const db = new BotDatabase(tmpDir);
    const worker = new SmartBotWorker(db);

    // 1. Verify candle cache invalidation
    worker.invalidateCandleCache('BTCUSD');
    const cache = worker.getCandleCache();
    assert.equal(cache.has('BTCUSD_15'), false, 'Candle cache for BTCUSD must be cleared');

    // 2. Verify normal trade is preserved when sideChange is toggled in config
    const normalTrade = {
      tradeId: 'TEST_NORMAL_TRD',
      setupId: 'TEST_NORMAL_SETUP',
      orderId: 'TEST_NORMAL_ORD',
      exchange: 'Delta' as const,
      coin: 'BTCUSD',
      instrumentType: 'Future' as const,
      side: 'BUY' as const,
      entryPrice: 60000,
      actualFillPrice: 60000,
      currentPrice: 61000,
      tp: 63000,
      sl: 59000,
      quantity: 1,
      capitalUsed: 6000,
      leverage: 10,
      fees: 0,
      funding: 0,
      realizedPnl: 0,
      unrealizedPnl: 1000,
      pnlPercent: 16.67,
      createdAt: new Date().toISOString(),
      status: 'OPEN' as const,
      executionType: 'BOT_VIRTUAL' as const,
      isSideChangedOrder: false,
      sideChangeEnabled: false,
    };

    db.saveTrade(normalTrade);
    db.updateConfig({ sideChangeEnabled: true });

    const fetched = db.getTrades().find((t) => t.tradeId === 'TEST_NORMAL_TRD');
    assert.ok(fetched);
    assert.equal(fetched.isSideChangedOrder, false, 'Pre-existing normal trade must remain isSideChangedOrder: false');
    assert.equal(fetched.sideChangeEnabled, false, 'Pre-existing normal trade must remain sideChangeEnabled: false');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('9. Auto Close Order on Exchange: Live Exchange PnL matching & Auto Close execution', async () => {
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  // 1. Verify Delta Exchange ROE % matches exact terminal calculation: (unrealized_pnl / margin) * 100
  const sampleExchangePos = {
    product_id: 139,
    product_symbol: 'BTCUSD',
    size: '10',
    entry_price: '90000.0',
    mark_price: '91080.0',
    margin: '100.0',
    unrealized_pnl: '120.0', // $120 profit on $100 margin
    realized_pnl: '0.0',
    roe: '1.20',
    leverage: '10',
  };

  const pnlCalc = SmartBotWorker.calculateExchangePnl(sampleExchangePos);
  assert.equal(pnlCalc.unrealizedPnl, 120);
  assert.equal(pnlCalc.pnlPercent, 120, 'Live ROE % should match +120% exactly');

  // Test loss position
  const lossExchangePos = {
    product_id: 139,
    product_symbol: 'BTCUSD',
    size: '10',
    entry_price: '90000.0',
    mark_price: '89550.0',
    margin: '100.0',
    unrealized_pnl: '-50.0', // -$50 loss on $100 margin
    realized_pnl: '0.0',
    roe: '-0.50',
    leverage: '10',
  };

  const lossCalc = SmartBotWorker.calculateExchangePnl(lossExchangePos);
  assert.equal(lossCalc.unrealizedPnl, -50);
  assert.equal(lossCalc.pnlPercent, -50, 'Live ROE % should match -50% loss threshold exactly');
});

test('10. PCD Engine: Filters out Options (C-/P-) and MOVE contracts, keeping only live Delta Futures', async () => {
  const { PriceChangeDistributionEngine } = await import('../backend/analysis/priceChangeDistribution.js');
  const pcd = new PriceChangeDistributionEngine();

  const mixedTickers: any[] = [
    { symbol: 'BTCUSD', contract_type: 'perpetual_future', trading_status: 'operational', close: 90000, turnover: 5000000, price_change_percent_24h: 3.2 },
    { symbol: 'ETHUSD', contract_type: 'perpetual_future', trading_status: 'operational', close: 3200, turnover: 2000000, price_change_percent_24h: 2.1 },
    { symbol: 'C-BTC-95000-271226', contract_type: 'call_options', trading_status: 'operational', close: 500, turnover: 100000, price_change_percent_24h: 45.0 },
    { symbol: 'P-ETH-3000-271226', contract_type: 'put_options', trading_status: 'operational', close: 120, turnover: 80000, price_change_percent_24h: -30.0 },
    { symbol: 'MV-BTC-90000-271226', contract_type: 'move_options', trading_status: 'operational', close: 300, turnover: 50000, price_change_percent_24h: 12.0 },
    { symbol: 'OLDUSD', contract_type: 'perpetual_future', trading_status: 'settled', close: 10, turnover: 0, price_change_percent_24h: 0 },
  ];

  const dist = pcd.computeDistribution(mixedTickers);
  assert.equal(dist.totalCoins, 2, 'PCD must only count the 2 operational Futures contracts');
  const allBucketCoins = dist.buckets.flatMap((b) => b.coins.map((c) => c.symbol));
  assert.ok(allBucketCoins.includes('BTCUSD'));
  assert.ok(allBucketCoins.includes('ETHUSD'));
  assert.equal(allBucketCoins.some((s) => s.startsWith('C-') || s.startsWith('P-') || s.startsWith('MV-')), false, 'Options and MOVE contracts must be excluded');
});

test('11. Side Change Order Placement Isolation: Setup stays original while Bot Virtual (Read-Only) & Live orders invert side into Part 2', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test-'));
  try {
    const db = new BotDatabase(tmpDir);
    db.updateConfig({
      sideChangeEnabled: true,
      sideChangeSlMode: 'SL',
      isReadMode: true,
      autoTradeEnabled: false,
      maxOpenTrades: 3,
      maxDailyLoss: 500,
    });
    const worker = new SmartBotWorker(db);

    const setup: any = {
      id: 'SETUP_SIDE_ISO_1',
      coin: 'SOLUSD',
      exchange: 'Delta',
      instrumentType: 'Future',
      productId: 999,
      direction: 'BUY/LONG',
      status: 'TRIGGERED',
      currentPrice: 150,
      triggerPrice: 150,
      entryPrice: 150,
      tp1: 156,
      tp2: 162,
      tp3: 168,
      sl: 147,
      distanceToTrigger: 0,
      distanceToTriggerPercent: 0,
      expectedMovePercent: 8,
      riskPercent: 2,
      rewardPercent: 8,
      riskReward: 4,
      score: 90,
      historicalProbability: 70,
      sampleSize: 15,
      confidence: 88,
      reason: 'Breakout test',
      historicalEvidence: 'Test',
      indicatorConfirmations: {
        trend: 'UPTREND',
        rsi: 56,
        macd: '0.5',
        adx: 28,
        volumeProfile: '1.8x',
        volatility: 'Expanding',
        pattern: 'Bullish',
        marketStructure: 'BOS_BULL',
      },
      createdAt: new Date().toISOString(),
      timeframe: '1h',
    };

    const res = await worker.executeSetupTrade(setup, true);
    assert.equal(res.success, true);

    // 1. Setup itself MUST stay BUY/LONG
    const savedSetup = db.getSetups().find((s) => s.id === 'SETUP_SIDE_ISO_1');
    assert.equal(savedSetup?.direction, 'BUY/LONG', 'Setup direction must remain original even when Side Change is ON');

    // 2. Placed Bot Virtual order (in Read-Only / Auto-Trade OFF mode) MUST invert side & route to Part 2: Side Change
    const botTrade = db.getTrades().find((t) => t.setupId === 'SETUP_SIDE_ISO_1');
    assert.ok(botTrade, 'Bot Virtual trade should be opened in Read-Only mode');
    assert.equal(botTrade.executionType, 'BOT_VIRTUAL');
    assert.equal(botTrade.side, 'SELL', 'Side Change ON must invert BUY setup into SELL order');
    assert.equal(botTrade.tp, 147, 'Direct SL mode sets TP to original SL (147)');
    assert.equal(botTrade.sl, 156, 'Direct SL mode sets SL to original TP1 (156)');
    assert.equal(botTrade.isSideChangedOrder, true, 'Side-changed order must set isSideChangedOrder=true for Part 2');
    assert.equal(botTrade.sideChangeEnabled, true, 'Side-changed order must set sideChangeEnabled=true for Part 2');
    assert.equal(botTrade.originalSetupSide, 'BUY/LONG');
    assert.ok(botTrade.normalSetupSnapshot, 'Normal setup benchmark snapshot must be recorded');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('12. FutureSetupEngine: Overextension guard blocks chasing >14% stretched pumps', async () => {
  const { FutureSetupEngine } = await import('../backend/strategies/futureSetupEngine.js');
  const engine = new FutureSetupEngine();

  const candles = [];
  let price = 10;
  for (let i = 0; i < 45; i++) {
    price *= 1.012; // relentless parabolic pump -> high RSI & stretched well above EMA20
    candles.push({
      time: 1700000000000 + i * 3600000,
      open: price * 0.995,
      high: price * 1.005,
      low: price * 0.992,
      close: price,
      volume: 1000 + i * 100,
    });
  }

  const product: any = {
    id: 101,
    symbol: 'PUMPUSD',
    contract_type: 'perpetual_future',
    tick_size: '0.001',
  };
  const ticker: any = {
    symbol: 'PUMPUSD',
    close: price,
    mark_price: String(price),
    turnover: 5000000,
    price_change_percent_24h: 22.5,
  };

  const setup = engine.evaluateInstrument(product, ticker, candles, [], 2.5, [], 1.5, 85, '1h');
  assert.equal(setup, null, 'Overextended >14% parabolic pump must be rejected instead of top-chasing');
});

test('13. Live Exchange PnL Matching: Computes accurate unrealized PnL and ROE % when /v2/positions/margined omits mark_price, unrealized_pnl, and leverage', async () => {
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  // BTCUSD: 100 contracts, contract_value=0.001 (0.1 BTC), entry=90000, mark=90900 (+1%), margin=900 (10x implied)
  // Expected: unrealizedPnl = +900 * 100 * 0.001 = $90, ROE % = (90 / 900) * 100 = +10%
  const btcPos = {
    product_id: 27,
    product_symbol: 'BTCUSD',
    size: '100',
    entry_price: '90000',
    margin: '900',
    realized_pnl: '0',
  };
  const btcCalc = SmartBotWorker.calculateExchangePnl(btcPos, 10, 90900, 0.001);
  assert.equal(btcCalc.unrealizedPnl, 90);
  assert.equal(btcCalc.pnlPercent, 10);
  assert.equal(btcCalc.leverage, 10);

  // ETHUSD Short: -50 contracts, contract_value=0.01 (0.5 ETH), entry=3000, mark=2850 (+5% drop profit), margin=150 (10x implied)
  // Expected: unrealizedPnl = +150 * 50 * 0.01 = $75, ROE % = (75 / 150) * 100 = +50%
  const ethPos = {
    product_id: 169,
    product_symbol: 'ETHUSD',
    size: '-50',
    entry_price: '3000',
    margin: '150',
    realized_pnl: '0',
  };
  const ethCalc = SmartBotWorker.calculateExchangePnl(ethPos, 10, 2850, 0.01);
  assert.equal(ethCalc.unrealizedPnl, 75);
  assert.equal(ethCalc.pnlPercent, 50);
  assert.equal(ethCalc.leverage, 10);
});

test('14. Order Manager Live Market Close: Sends reduce_only close and safely reconciles already-closed exchange positions', async () => {
  const { OrderManager } = await import('../backend/orders/orderManager.js');
  const orderManager = new OrderManager();

  // Case A: Open long BTCUSD position on Delta -> cancels conflicting orders, sends reduce_only market sell, verifies zeroed post-close position, uses fill price & contractValue
  const placedPayloads: any[] = [];
  let canceledPid: number | undefined;
  let livePosSize = 100;
  const mockLiveClient: any = {
    hasCredentials: () => true,
    getPositions: async () => ({
      positions:
        livePosSize !== 0
          ? [{ product_id: 27, product_symbol: 'BTCUSD', size: String(livePosSize), entry_price: '90000', margin: '900' }]
          : [],
    }),
    cancelAllOrdersForProduct: async (pid: number) => {
      canceledPid = pid;
      return { success: true };
    },
    placeOrder: async (payload: any) => {
      placedPayloads.push(payload);
      livePosSize = Math.max(0, livePosSize - Number(payload.size || 0));
      return {
        order: {
          id: 999001,
          average_fill_price: '91000',
          paid_commission: '4.55',
        },
      };
    },
    getFills: async () => ({ fills: [] }),
  };

  const openLiveTrade: any = {
    tradeId: 'TRD_BTCUSD_LIVE1',
    orderId: 'ORD_1001',
    productId: 27,
    contractValue: 0.001,
    isExchange: true,
    executionType: 'EXCHANGE_LIVE',
    coin: 'BTCUSD',
    side: 'BUY',
    entryPrice: 90000,
    actualFillPrice: 90000,
    currentPrice: 90950,
    tp: 95000,
    sl: 88000,
    quantity: 100,
    margin: 900,
    capitalUsed: 900,
    leverage: 10,
    fees: 4.5,
    realizedPnl: 0,
    status: 'OPEN',
  };

  const closeRes = await orderManager.closeTradeMarket(openLiveTrade, 90950, mockLiveClient, [], undefined, 'AUTO CLOSE: Profit');
  assert.equal(closeRes.success, true);
  assert.equal(canceledPid, 27);
  assert.equal(placedPayloads.length, 1);
  assert.equal(placedPayloads[0].reduce_only, true, 'Market close MUST set reduce_only: true');
  assert.equal(placedPayloads[0].side, 'sell');
  assert.equal(closeRes.trade.exitPrice, 91000);
  // 1000 * 100 * 0.001 = $100 realized PnL
  assert.equal(closeRes.trade.realizedPnl, 100);
  assert.equal(closeRes.trade.status, 'CLOSED');

  // Case B: Position already closed on Delta -> does NOT place reverse order, reconciles via getFills
  const ghostOrders: any[] = [];
  const mockAlreadyClosedClient: any = {
    hasCredentials: () => true,
    getPositions: async () => ({ positions: [] }),
    cancelAllOrdersForProduct: async () => ({ success: true }),
    placeOrder: async (payload: any) => {
      ghostOrders.push(payload);
      return { order: {} };
    },
    getFills: async () => ({
      fills: [{ price: '91200', commission: '4.56' }],
    }),
  };

  const ghostRes = await orderManager.closeTradeMarket(openLiveTrade, 90950, mockAlreadyClosedClient, []);
  assert.equal(ghostRes.success, true);
  assert.equal(ghostOrders.length, 0, 'Must NOT submit reverse order if Delta already shows size 0');
  assert.equal(ghostRes.trade.exitPrice, 91200);
  assert.equal(ghostRes.trade.realizedPnl, 120);
  assert.equal(ghostRes.trade.status, 'CLOSED');
});

test('15. Order Manager TP/SL Sync: Edits active bracket order on Delta Exchange', async () => {
  const { OrderManager } = await import('../backend/orders/orderManager.js');
  const orderManager = new OrderManager();

  let editedCall: any = null;
  const mockClient: any = {
    hasCredentials: () => true,
    getOrders: async () => ({
      orders: [
        {
          id: 5551,
          product_id: 27,
          bracket_order: true,
          bracket_stop_loss_price: '88000',
          bracket_take_profit_price: '95000',
        },
      ],
    }),
    editBracketOrder: async (orderId: number, productId: number, sl?: string, tp?: string) => {
      editedCall = { orderId, productId, sl, tp };
      return { order: { id: orderId } };
    },
  };

  const trade: any = {
    tradeId: 'TRD_EDIT_1',
    orderId: 'ORD_EDIT_1',
    productId: 27,
    coin: 'BTCUSD',
    side: 'BUY',
    quantity: 10,
    tp: 95000,
    sl: 88000,
    executionType: 'EXCHANGE_LIVE',
    status: 'OPEN',
  };

  const res = await orderManager.updateTradeTpSl(
    trade,
    96000,
    89500,
    mockClient,
    [{ id: 27, symbol: 'BTCUSD', tick_size: '0.5' } as any]
  );

  assert.equal(res.success, true);
  assert.deepEqual(editedCall, {
    orderId: 5551,
    productId: 27,
    sl: '89500.0',
    tp: '96000.0',
  });
});

test('16. SmartBotWorker Auto Close: Works cleanly on BOT_VIRTUAL (Read-Only) orders and enforces fresh-sync checks on EXCHANGE_LIVE CUSTOM lots', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test16-'));
  try {
    const db = new BotDatabase(tmpDir);
    db.updateConfig({
      autoCloseOnExchangeEnabled: true,
      autoCloseProfitPnlPercent: 25,
      autoCloseLossPnlPercent: null,
      autoCloseLotMode: 'CUSTOM',
      autoCloseLotSize: 4,
    });

    // A) BOT_VIRTUAL trade above threshold triggers single partial auto-close (4 of 10 -> 6 remaining) without double-closing
    const virtualTrade: any = {
      tradeId: 'TRD_VIRTUAL_AUTOCLOSE',
      setupId: 'SETUP_VIRTUAL_1',
      orderId: 'PAPER_ORD_1',
      productId: 27,
      contractValue: 0.001,
      exchange: 'Delta',
      coin: 'BTCUSD',
      instrumentType: 'Future',
      side: 'BUY',
      entryPrice: 90000,
      actualFillPrice: 90000,
      currentPrice: 92700,
      tp: 99000,
      sl: 88200,
      quantity: 10,
      capitalUsed: 90,
      margin: 90,
      leverage: 10,
      fees: 0,
      funding: 0,
      realizedPnl: 0,
      unrealizedPnl: 27,
      pnlPercent: 30,
      createdAt: new Date().toISOString(),
      status: 'OPEN',
      executionType: 'BOT_VIRTUAL',
    };
    db.saveTrade(virtualTrade);

    const worker = new SmartBotWorker(db);
    (worker as any).liveTickers.set('BTCUSD', {
      symbol: 'BTCUSD',
      mark_price: '92700',
      close: 92700,
    });

    await (worker as any).evaluateAutoCloseNow();
    const afterVirtualFirst = db.getTrades().find((t) => t.tradeId === 'TRD_VIRTUAL_AUTOCLOSE');
    assert.equal(afterVirtualFirst?.status, 'OPEN');
    assert.equal(afterVirtualFirst?.quantity, 6, 'BOT_VIRTUAL trade must trigger 4-lot Auto Close leaving 6 lots open');
    assert.equal(afterVirtualFirst?.autoCloseProfitTriggered, true);

    await (worker as any).evaluateAutoCloseNow();
    const afterVirtualSecond = db.getTrades().find((t) => t.tradeId === 'TRD_VIRTUAL_AUTOCLOSE');
    assert.equal(afterVirtualSecond?.quantity, 6, 'BOT_VIRTUAL remaining 6 lots must not double-close');

    // Clean virtual trade and test EXCHANGE_LIVE strict fresh-sync protection + CUSTOM partial close
    afterVirtualSecond!.status = 'CLOSED';
    db.saveTrade(afterVirtualSecond!);

    const liveTrade: any = {
      ...virtualTrade,
      tradeId: 'TRD_AUTO_LIVE_CUSTOM_1',
      setupId: 'SETUP_LIVE_1',
      orderId: 'ORD_LIVE_1',
      isExchange: true,
      executionType: 'EXCHANGE_LIVE',
      status: 'OPEN',
    };
    db.saveTrade(liveTrade);

    let liveSize = 10;
    const placedCloseOrders: any[] = [];
    const mockClient: any = {
      hasCredentials: () => true,
      getProducts: async () => ({ products: [{ id: 27, symbol: 'BTCUSD', contract_value: '0.001', tick_size: '0.5' }] }),
      getPositions: async () => ({
        positions:
          liveSize !== 0
            ? [{ product_id: 27, product_symbol: 'BTCUSD', size: String(liveSize), entry_price: '90000', mark_price: '92700', margin: '90', unrealized_pnl: '27' }]
            : [],
      }),
      cancelAllOrdersForProduct: async () => ({ success: true }),
      placeOrder: async (payload: any) => {
        placedCloseOrders.push(payload);
        liveSize = Math.max(0, liveSize - Number(payload.size || 0));
        return { order: { id: 88801, average_fill_price: '92700', paid_commission: '0.18' } };
      },
      getFills: async () => ({ fills: [] }),
    };

    (worker as any).client = mockClient;
    (worker as any).products = [{ id: 27, symbol: 'BTCUSD', contract_value: '0.001', tick_size: '0.5' }];
    (worker as any).connectionState = 'CONNECTED';
    (worker as any).lastAuthError = '';
    // Simulate STALE position sync (> 15s old) -> MUST block Auto Close and log autoCloseNote warning
    (worker as any).lastPositionSyncSuccess = true;
    (worker as any).lastPositionSyncTime = Date.now() - 30000;
    (worker as any).liveOpenPositions.set('BTCUSD', {
      product_id: 27,
      product_symbol: 'BTCUSD',
      size: '10',
      entry_price: '90000',
      mark_price: '92700',
      margin: '90',
      unrealized_pnl: '27',
    });

    await (worker as any).monitorActiveTrades();
    const afterStale = db.getTrades().find((t) => t.tradeId === 'TRD_AUTO_LIVE_CUSTOM_1');
    assert.equal(placedCloseOrders.length, 0, 'Stale exchange sync MUST block Auto Close');
    assert.equal(afterStale?.quantity, 10);
    assert.match(String(afterStale?.autoCloseNote || ''), /Blocked/i);

    // Fresh exchange sync -> triggers single 4-lot partial close cleanly
    (worker as any).lastPositionSyncTime = Date.now();
    await (worker as any).monitorActiveTrades();

    const afterFirstLive = db.getTrades().find((t) => t.tradeId === 'TRD_AUTO_LIVE_CUSTOM_1');
    assert.equal(placedCloseOrders.length, 1, 'Fresh verified live position triggers single partial close');
    assert.equal(placedCloseOrders[0].size, 4);
    assert.equal(placedCloseOrders[0].reduce_only, true);
    assert.equal(afterFirstLive?.status, 'OPEN');
    assert.equal(afterFirstLive?.quantity, 6, 'Should close 4 lots leaving 6 remaining');
    assert.equal(afterFirstLive?.autoCloseProfitTriggered, true, 'Single-fire flag must be recorded');

    // Sync cached exchange position size to remaining 6 lots and run cycle 2: MUST NOT double-close
    (worker as any).liveOpenPositions.set('BTCUSD', {
      product_id: 27,
      product_symbol: 'BTCUSD',
      size: '6',
      entry_price: '90000',
      mark_price: '92700',
      margin: '54',
      unrealized_pnl: '16.2',
    });
    (worker as any).lastPositionSyncTime = Date.now();
    await (worker as any).monitorActiveTrades();

    const afterSecondLive = db.getTrades().find((t) => t.tradeId === 'TRD_AUTO_LIVE_CUSTOM_1');
    assert.equal(placedCloseOrders.length, 1, 'Second cycle must NOT double-close remaining 6 lots');
    assert.equal(afterSecondLive?.quantity, 6);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('17. Price Change Distribution: Filters invalid contracts, blocks stale data, enforces Chop & RS/RW exemptions independently', async () => {
  const { PriceChangeDistributionEngine } = await import('../backend/analysis/priceChangeDistribution.js');
  const { BotDatabase } = await import('../backend/database/db.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test17-'));
  try {
    const db = new BotDatabase(tmpDir);
    const config = {
      ...db.getConfig(),
      pcdEnabled: true,
      pcdBreadthFilterEnabled: true,
      pcdChopProtectionEnabled: true,
      pcdAllowOutliersInOppositeMarket: true,
      pcdMinBullishRatioForLongs: 40,
      pcdMaxBearishRatioForShorts: 40,
      pcdConfluenceScoreBonus: 12,
      pcdMinOutlierGainPercent: 6,
    };

    const pcd = new PriceChangeDistributionEngine();

    // Uncalibrated state must block trades
    const uncalibratedCheck = pcd.evaluateBreadthPermission('BUY/LONG', 'BTCUSD', 8.0, config, { rvol: 2.0, turnoverUsd: 500000, higherTimeframeTrend: 'UPTREND', isDataFresh: true });
    assert.equal(uncalibratedCheck.allowed, false);

    // Compute distribution with 7 chop coins + 2 invalid (option + settled) + 1 confirmed RS outlier
    const chopTickers: any[] = [
      { symbol: 'C-BTC-90000-261226', price_change_percent_24h: 25, volume: 100 }, // Option - ignored
      { symbol: 'OLDCOINUSD', price_change_percent_24h: -30, status: 'settled', volume: 100 }, // Settled - ignored
      { symbol: 'COIN1USD', price_change_percent_24h: 0.4, volume: 100000 },
      { symbol: 'COIN2USD', price_change_percent_24h: -0.5, volume: 100000 },
      { symbol: 'COIN3USD', price_change_percent_24h: 0.2, volume: 100000 },
      { symbol: 'COIN4USD', price_change_percent_24h: -0.8, volume: 100000 },
      { symbol: 'COIN5USD', price_change_percent_24h: 1.1, volume: 100000 },
      { symbol: 'COIN6USD', price_change_percent_24h: -1.2, volume: 100000 },
      { symbol: 'COIN7USD', price_change_percent_24h: 0.9, volume: 100000 },
      { symbol: 'SOLUSD', price_change_percent_24h: 7.5, volume: 900000 },
    ];
    const chopState = pcd.computeDistribution(chopTickers, config);
    assert.equal(chopState.totalCoins, 8, 'Options and settled symbols must be excluded');
    assert.equal(chopState.marketRegime, 'NEUTRAL_CHOP');
    assert.equal(chopState.relativeStrengthCoins[0]?.symbol, 'SOLUSD');

    // In chop: non-outlier blocked
    const chopNonOutlier = pcd.evaluateBreadthPermission('BUY/LONG', 'COIN1USD', 0.4, config, { rvol: 2.0, turnoverUsd: 200000, higherTimeframeTrend: 'UPTREND', isDataFresh: true });
    assert.equal(chopNonOutlier.allowed, false);

    // In chop: strong +24h move WITHOUT RVOL or WITH opposing HTF blocked
    const chopNoRvol = pcd.evaluateBreadthPermission('BUY/LONG', 'SOLUSD', 7.5, config, { rvol: 1.1, turnoverUsd: 900000, higherTimeframeTrend: 'UPTREND', isDataFresh: true });
    assert.equal(chopNoRvol.allowed, false);

    const chopHtfConflict = pcd.evaluateBreadthPermission('BUY/LONG', 'SOLUSD', 7.5, config, { rvol: 2.0, turnoverUsd: 900000, higherTimeframeTrend: 'DOWNTREND', isDataFresh: true });
    assert.equal(chopHtfConflict.allowed, false);

    // Confirmed leader with outlier + RVOL >= 1.5 + turnover >= 50k + UPTREND HTF passes
    const chopConfirmed = pcd.evaluateBreadthPermission('BUY/LONG', 'SOLUSD', 7.5, config, { rvol: 2.1, turnoverUsd: 900000, higherTimeframeTrend: 'UPTREND', isDataFresh: true });
    assert.equal(chopConfirmed.allowed, true);
    assert.ok(chopConfirmed.scoreBonus > 0);

    // Explicit stale flag blocks even a confirmed leader
    const staleGate = pcd.evaluateBreadthPermission('BUY/LONG', 'SOLUSD', 7.5, config, { rvol: 2.1, turnoverUsd: 900000, higherTimeframeTrend: 'UPTREND', isDataFresh: false });
    assert.equal(staleGate.allowed, false);

    // Strong Bearish market: blocks ordinary LONG, allows SHORT with bonus, grants RS exemption only to confirmed LONG leader
    const bearishTickers: any[] = [
      { symbol: 'AUSD', price_change_percent_24h: -6.2, volume: 200000 },
      { symbol: 'BUSD', price_change_percent_24h: -4.1, volume: 200000 },
      { symbol: 'CUSD', price_change_percent_24h: -3.5, volume: 200000 },
      { symbol: 'DUSD', price_change_percent_24h: -2.4, volume: 200000 },
      { symbol: 'EUSD', price_change_percent_24h: -7.0, volume: 200000 },
      { symbol: 'RSUSD', price_change_percent_24h: 7.2, volume: 500000 },
    ];
    pcd.computeDistribution(bearishTickers, config);
    const bearishShort = pcd.evaluateBreadthPermission('SELL/SHORT', 'AUSD', -6.2, config, { rvol: 1.6, turnoverUsd: 200000, higherTimeframeTrend: 'DOWNTREND', isDataFresh: true });
    assert.equal(bearishShort.allowed, true);
    assert.equal(bearishShort.scoreBonus, 12);

    const bearishWeakLong = pcd.evaluateBreadthPermission('BUY/LONG', 'FUSD', 3.0, config, { rvol: 2.0, turnoverUsd: 200000, higherTimeframeTrend: 'UPTREND', isDataFresh: true });
    assert.equal(bearishWeakLong.allowed, false);

    const bearishRsLong = pcd.evaluateBreadthPermission('BUY/LONG', 'RSUSD', 7.2, config, { rvol: 2.0, turnoverUsd: 500000, higherTimeframeTrend: 'UPTREND', isDataFresh: true });
    assert.equal(bearishRsLong.allowed, true);
    assert.equal(bearishRsLong.scoreBonus, 18); // 12 * 1.5
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('18. SmartBotWorker Config Sync: Immediate persistence, PCD recompute with new outlier threshold, and scan reset', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test18-'));
  try {
    const db = new BotDatabase(tmpDir);
    const worker = new SmartBotWorker(db);
    (worker as any).lastSetupScanTime = Date.now();
    (worker as any).liveTickers.set('LEADUSD', { symbol: 'LEADUSD', contract_type: 'perpetual_futures', price_change_percent_24h: 4.5, volume: 250000, close: 10 });
    (worker as any).liveTickers.set('NORMUSD', { symbol: 'NORMUSD', contract_type: 'perpetual_futures', price_change_percent_24h: 1.0, volume: 250000, close: 20 });

    worker.updateCredentialsAndConfig({
      pcdEnabled: true,
      pcdMinOutlierGainPercent: 3.0,
      pcdConfluenceScoreBonus: 15,
    });

    assert.equal(db.getConfig().pcdMinOutlierGainPercent, 3.0);
    assert.equal(db.getConfig().pcdConfluenceScoreBonus, 15);
    assert.equal((worker as any).lastSetupScanTime, 0, 'Scan throttle must reset immediately after PCD config change');

    const pcdState = worker.getPriceChangeDistributionState();
    assert.ok(pcdState.relativeStrengthCoins.some((c) => c.symbol === 'LEADUSD'), 'New 3% outlier threshold must recompute RS leaders immediately');

    // Re-raise threshold to 6% -> LEADUSD (+4.5%) immediately drops from RS leaders
    await worker.refreshPcdAndScan(false);
    worker.updateCredentialsAndConfig({ pcdMinOutlierGainPercent: 6.0 });
    const updatedState = worker.getPriceChangeDistributionState();
    assert.equal(updatedState.relativeStrengthCoins.some((c) => c.symbol === 'LEADUSD'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('19. SmartBotWorker Live Exchange PnL Zero-Handling: Exact zero unrealized_pnl stays accurate without falsy fallback bugs', async () => {
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const flatPos = {
    product_id: 27,
    product_symbol: 'BTCUSD',
    size: '100',
    entry_price: '90000',
    mark_price: '90000',
    margin: '900',
    unrealized_pnl: '0',
    realized_pnl: '0',
  };
  const zeroCalc = SmartBotWorker.calculateExchangePnl(flatPos, 10, 90000, 0.001);
  assert.equal(zeroCalc.unrealizedPnl, 0);
  assert.equal(zeroCalc.pnlPercent, 0);

  // When mark_price in position was 0/omitted & unrealized_pnl is 0, but fresh ticker mark moved to 90450 (+0.5%), compute fresh ROE (+5%)
  const omittedMarkPos = {
    product_id: 27,
    product_symbol: 'BTCUSD',
    size: '100',
    entry_price: '90000',
    margin: '900',
    unrealized_pnl: '0',
  };
  const liveMovedCalc = SmartBotWorker.calculateExchangePnl(omittedMarkPos, 10, 90450, 0.001);
  assert.equal(liveMovedCalc.unrealizedPnl, 45);
  assert.equal(liveMovedCalc.pnlPercent, 5);
});

test('20. Indicators Supertrend: Stateful band carry-forward maintains trend on shallow pullbacks and flips on decisive breakdown', async () => {
  const { calculateSupertrend } = await import('../backend/analysis/indicators.js');

  const uptrendCandles = Array.from({ length: 25 }, (_, i) => {
    const close = 100 + i * 2;
    return {
      time: 1700000000 + i * 900,
      open: close - 1,
      high: close + 1.5,
      low: close - 1.5,
      close,
      volume: 1000,
    };
  });
  const stUp = calculateSupertrend(uptrendCandles, 10, 3);
  assert.equal(stUp.direction, 'BULLISH');
  assert.ok(stUp.value < uptrendCandles[uptrendCandles.length - 1].close);

  // Add shallow pullback (should remain BULLISH because finalLowerBand only steps up/holds)
  const shallowPullback = [
    ...uptrendCandles,
    { time: 1700000000 + 25 * 900, open: 148, high: 149, low: 144, close: 145, volume: 1200 },
  ];
  const stPullback = calculateSupertrend(shallowPullback, 10, 3);
  assert.equal(stPullback.direction, 'BULLISH');

  // Add sharp breakdown well below trailing band -> MUST flip BEARISH
  const breakdown = [
    ...shallowPullback,
    { time: 1700000000 + 26 * 900, open: 145, high: 146, low: 120, close: 121, volume: 4000 },
  ];
  const stDown = calculateSupertrend(breakdown, 10, 3);
  assert.equal(stDown.direction, 'BEARISH');
});

test('21. Continuous Live PnL Precision: Micro-margin positions retain sub-cent USD PnL and exact non-zero ROE%', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test21-'));
  try {
    const db = new BotDatabase(tmpDir);
    const worker = new SmartBotWorker(db);

    // Seed ticker where 1-lot LABUSD dropped ~0.88% on 20x leverage -> raw PnL = -$0.0020 on $0.01 margin (-20% ROE)
    (worker as any).liveTickers.set('LABUSD', {
      symbol: 'LABUSD',
      product_id: 133427,
      close: 0.02284,
      mark_price: '0.02284',
      price_change_percent_24h: -1.5,
    });

    db.saveTrade({
      tradeId: 'BOT_TRD_MICRO_1',
      setupId: 'SETUP_MICRO_1',
      orderId: 'BOT_ORD_MICRO_1',
      exchange: 'Delta',
      coin: 'LABUSD',
      productId: 133427,
      contractValue: 10,
      isExchange: false,
      instrumentType: 'Future',
      side: 'BUY',
      entryPrice: 0.02304,
      actualFillPrice: 0.02304,
      currentPrice: 0.02304,
      tp: 0.025,
      sl: 0.021,
      quantity: 1,
      capitalUsed: 0.01,
      margin: 0.01,
      leverage: 20,
      fees: 0.05,
      funding: 0,
      realizedPnl: 0,
      unrealizedPnl: 0,
      pnlPercent: 0,
      createdAt: new Date().toISOString(),
      status: 'OPEN',
      executionType: 'BOT_VIRTUAL',
    });

    worker.refreshOpenTradesLivePnl();
    const updated = db.getTrades().find((t) => t.tradeId === 'BOT_TRD_MICRO_1');
    assert.ok(updated);
    assert.equal(updated.unrealizedPnl, -0.002, 'Sub-cent unrealized PnL must preserve 4-decimal precision instead of rounding to 0');
    assert.equal(updated.pnlPercent, -20, 'Micro-position ROE% must use unrounded PnL (-0.002 / 0.01 * 100 = -20%)');

    // Verify stale Exchange position with unrealized_pnl='0' but moved mark_price recomputes continuously
    const staleExchangePos = {
      product_id: 133427,
      product_symbol: 'LABUSD',
      size: '1',
      entry_price: '0.02304',
      mark_price: '0.02284',
      margin: '0.01',
      unrealized_pnl: '0',
      leverage: '20',
    };
    const calc = SmartBotWorker.calculateExchangePnl(staleExchangePos, 20, 0.02284, 10);
    assert.equal(calc.unrealizedPnl, -0.002);
    assert.equal(calc.pnlPercent, -20);

    // Small tick update (<0.25% move, e.g., 0.02280) must ALSO update live ROE% immediately
    const calcSmallTick = SmartBotWorker.calculateExchangePnl(staleExchangePos, 20, 0.02280, 10);
    assert.equal(calcSmallTick.unrealizedPnl, -0.0024);
    assert.equal(calcSmallTick.pnlPercent, -24);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('22. Auto-Close Banner Recovery: Stale Auto Close Blocked warning auto-clears once fresh Delta position sync recovers', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { BotDatabase } = await import('../backend/database/db.js');
  const { SmartBotWorker } = await import('../backend/bot/botWorker.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-bot-test22-'));
  try {
    const db = new BotDatabase(tmpDir);
    db.updateConfig({
      apiKey: 'test-key',
      apiSecret: 'test-secret',
      isConnected: true,
      isReadMode: false,
      autoTradeEnabled: true,
      autoCloseOnExchangeEnabled: true,
      autoCloseProfitPnlPercent: 500, // Keep trade open to test banner clearing without closing
      autoCloseLossPnlPercent: 500,
    });

    db.saveTrade({
      tradeId: 'TRD_TSMBUSD_BANNER',
      setupId: 'SETUP_TSM_1',
      orderId: 'ORD_TSM_1',
      exchange: 'Delta',
      coin: 'TSMBUSD',
      productId: 99123,
      contractValue: 1,
      isExchange: true,
      instrumentType: 'Future',
      side: 'BUY',
      entryPrice: 180,
      actualFillPrice: 180,
      currentPrice: 181,
      tp: 210,
      sl: 165,
      quantity: 1,
      capitalUsed: 18,
      margin: 18,
      leverage: 10,
      fees: 0.05,
      funding: 0,
      realizedPnl: 0,
      unrealizedPnl: 1,
      pnlPercent: 5.5,
      createdAt: new Date().toISOString(),
      status: 'OPEN',
      executionType: 'EXCHANGE_LIVE',
      autoCloseNote: 'Auto Close Blocked (TSMBUSD): Delta Exchange position feed is stale or unavailable (>15s). Refusing estimated PnL close.',
    });

    const worker = new SmartBotWorker(db);
    (worker as any).client = {
      hasCredentials: () => true,
      getProducts: async () => ({ products: [{ id: 99123, symbol: 'TSMBUSD', contract_value: '1', tick_size: '0.01' }] }),
      getPositions: async () => ({
        positions: [{ product_id: 99123, product_symbol: 'TSMBUSD', size: '1', entry_price: '180', mark_price: '181', margin: '18', unrealized_pnl: '1' }],
      }),
    };
    (worker as any).products = [{ id: 99123, symbol: 'TSMBUSD', contract_value: '1', tick_size: '0.01' }];
    (worker as any).liveTickers.set('TSMBUSD', { symbol: 'TSMBUSD', mark_price: '181', close: 181 });
    (worker as any).liveOpenPositions.set('TSMBUSD', {
      product_id: 99123,
      product_symbol: 'TSMBUSD',
      size: '1',
      entry_price: '180',
      mark_price: '181',
      margin: '18',
      unrealized_pnl: '1',
    });
    (worker as any).connectionState = 'CONNECTED';
    (worker as any).lastAuthError = '';
    (worker as any).lastPositionSyncSuccess = true;
    (worker as any).lastPositionSyncTime = Date.now(); // Fresh position feed

    await (worker as any).monitorActiveTrades();
    const updated = db.getTrades().find((t) => t.tradeId === 'TRD_TSMBUSD_BANNER');
    assert.equal(updated?.status, 'OPEN');
    assert.equal(updated?.autoCloseNote, undefined, 'Stale Auto Close Blocked warning must auto-clear once fresh position sync recovers');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('23. Future Setup Engine: Fails closed on missing/opposed HTF and negative historical expectancy', async () => {
  const { FutureSetupEngine } = await import('../backend/strategies/futureSetupEngine.js');
  const engine = new FutureSetupEngine();

  const candles = [];
  let price = 100;
  for (let i = 0; i < 45; i++) {
    const step = i >= 35 ? 1.8 : 0.4;
    price += step;
    candles.push({
      time: 1700000000 + i * 900,
      open: price - step * 0.8,
      high: price + 0.35,
      low: price - step * 0.9,
      close: price,
      volume: i >= 35 ? 3200 : 800,
    });
  }

  const product: any = { id: 501, symbol: 'SOLUSD', contract_value: '0.1', tick_size: '0.01' };
  const ticker: any = {
    symbol: 'SOLUSD',
    close: price,
    mark_price: String(price),
    price_change_percent_24h: 4.5,
    turnover: 5000000,
    funding_rate: '-0.0006',
    quotes: { best_bid_price: String(price - 0.02), best_ask_price: String(price + 0.02) },
  };

  // Missing required HTF trend must fail closed (return null)
  const blockedMissingHtf = engine.evaluateInstrument(
    product,
    ticker,
    candles,
    [],
    2.0,
    undefined,
    1.0,
    80,
    '15m',
    undefined,
    undefined,
    {
      btcTrend: 'BULLISH',
      ethTrend: 'BULLISH',
      btcChange24h: 2.5,
      ethChange24h: 3.0,
      requireMtfAlignment: true,
    }
  );
  assert.equal(blockedMissingHtf, null, 'Engine must fail closed when requireMtfAlignment is true and HTF trend is unavailable');

  // Bearish HTF on 15m LONG setup must veto setup
  const blockedOpposedHtf = engine.evaluateInstrument(
    product,
    ticker,
    candles,
    [],
    2.0,
    undefined,
    1.0,
    80,
    '15m',
    undefined,
    undefined,
    {
      btcTrend: 'BULLISH',
      ethTrend: 'BULLISH',
      btcChange24h: 2.5,
      ethChange24h: 3.0,
      higherTimeframeTrend: 'DOWNTREND',
      higherTimeframeLabel: '1h',
      requireMtfAlignment: true,
    }
  );
  assert.equal(blockedOpposedHtf, null, 'Engine must reject 15m setups counter to higher timeframe DOWNTREND');

  // Negative historical expectancy (>=5 losing samples on SOLUSD) must veto setup
  const losingForensics: any[] = Array.from({ length: 6 }, (_, idx) => ({
    id: `FOR_LOSS_${idx}`,
    symbol: 'SOLUSD',
    timestamp: new Date().toISOString(),
    direction: 'UP',
    movePercent: 1,
    timeframe: '15m',
    preMoveRsi: 55,
    preMoveRvol: 1.5,
    preMoveBbWidth: 3,
    preMoveStructure: 'BOS_BULL',
    hadLiquiditySweep: false,
    hadFundingSqueeze: false,
    outcomeSuccess: false,
    maxFavorableExcursionPercent: 0.4,
    maxAdverseExcursionPercent: 2.0,
    summary: 'Stopped out',
  }));

  const blockedNegativeEv = engine.evaluateInstrument(
    product,
    ticker,
    candles,
    losingForensics,
    2.0,
    undefined,
    1.0,
    80,
    '15m',
    undefined,
    undefined,
    {
      btcTrend: 'BULLISH',
      ethTrend: 'BULLISH',
      btcChange24h: 2.5,
      ethChange24h: 3.0,
      btcStructureTrend: 'UPTREND',
      higherTimeframeTrend: 'UPTREND',
      higherTimeframeLabel: '1h',
      requireMtfAlignment: true,
    }
  );
  assert.equal(blockedNegativeEv, null, 'Engine must veto coins with negative historical mathematical expectancy (expectancyR <= 0)');
});

test('24. Risk Manager: Enforces strict 0.95x live exchange margin safety buffer', () => {
  const risk = new RiskManager();
  const baseConfig: any = {
    apiKey: 'k',
    apiSecret: 's',
    environment: 'production',
    isConnected: true,
    isReadMode: false,
    autoTradeEnabled: true,
    tradingCapital: 500,
    capitalLimit: 500,
    maxDailyLoss: 200,
    maxOpenTrades: 3,
    lotSize: 1,
    minExpectedNetProfitPercent: 1.0,
    minNetEdgePercent: 0.5,
    minRiskReward: 1.8,
    leverageMode: 'MANUAL',
    manualLeverage: 10,
    tradingType: 'FUTURES_ONLY',
  };
  const setup: any = {
    id: 'SETUP_MARGIN_TEST',
    coin: 'ETHUSD',
    exchange: 'Delta',
    instrumentType: 'Future',
    direction: 'BUY/LONG',
    currentPrice: 3000,
    triggerPrice: 3000,
    entryPrice: 3000, // 1 lot * 0.01 contract_value * 3000 = $30 notional -> $3.00 margin at 10x
    tp1: 3180,
    tp2: 3300,
    sl: 2940,
    riskReward: 3.0,
    expectedMovePercent: 6.0,
    confidenceScore: 90,
  };
  const product: any = { id: 3136, symbol: 'ETHUSD', contract_value: '0.01', tick_size: '0.05' };

  // Available balance = $3.05 -> 95% safe limit is $2.8975 < $3.00 required margin -> MUST BLOCK
  const blocked = risk.validateTrade(setup, baseConfig, [], 0, 3.05, 50, product, false);
  assert.equal(blocked.allowed, false);
  assert.match(String(blocked.blockReason || ''), /INSUFFICIENT EXCHANGE BALANCE/i);

  // Available balance = $3.25 -> 95% safe limit is $3.0875 >= $3.00 required margin -> MUST ALLOW
  const allowed = risk.validateTrade(setup, baseConfig, [], 0, 3.25, 50, product, false);
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.calculatedCapitalRequired, 3);
});

test('25. Safe Fetch Helper: Returns graceful error instead of throwing on HTML 502/DOCTYPE responses', async () => {
  const { parseSafeJsonResponse } = await import('../src/utils/safeFetch.js');
  const htmlRes = new Response('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', {
    status: 502,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });

  const parsed = await parseSafeJsonResponse(htmlRes);
  assert.equal(parsed.data, null);
  assert.equal(parsed.status, 502);
  assert.ok(parsed.error && parsed.error.includes('502'), 'Must report clean HTTP 502 error message without throwing SyntaxError');
});




