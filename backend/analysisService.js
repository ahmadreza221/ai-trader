const { Pool } = require('pg');
const OpenAI = require('openai');
const { getLatestMarketAnalysis } = require('./financialDataService');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

async function getLatestCandlestickData(hours = 24) {
  const client = await pool.connect();
  try {
    // Get data from the last 24 hours (24 * 60 = 1440 minutes)
    const limit = hours * 60;
    const res = await client.query(
      'SELECT open_time, open_price, high_price, low_price, close_price, volume FROM candlestick_data WHERE source = $1 ORDER BY open_time DESC LIMIT $2',
      ['gemini', limit]
    );
    // Convert numeric fields from string to number for the AI model
    return res.rows.map(row => ({
      ...row,
      open_time: parseInt(row.open_time),
      open_price: parseFloat(row.open_price),
      high_price: parseFloat(row.high_price),
      low_price: parseFloat(row.low_price),
      close_price: parseFloat(row.close_price),
      volume: parseFloat(row.volume),
    })).reverse(); // Reverse to get chronological order
  } finally {
    client.release();
  }
}

// Compress candlestick data for GPT by creating 15-minute aggregates
function compressCandlestickData(minuteData) {
  const compressed = [];
  const interval = 15; // 15-minute intervals
  
  for (let i = 0; i < minuteData.length; i += interval) {
    const chunk = minuteData.slice(i, i + interval);
    if (chunk.length === 0) continue;
    
    const open = chunk[0].open_price;
    const close = chunk[chunk.length - 1].close_price;
    const high = Math.max(...chunk.map(c => c.high_price));
    const low = Math.min(...chunk.map(c => c.low_price));
    const volume = chunk.reduce((sum, c) => sum + c.volume, 0);
    const timestamp = chunk[0].open_time;
    
    compressed.push({
      t: timestamp,
      o: parseFloat(open.toFixed(2)),
      h: parseFloat(high.toFixed(2)),
      l: parseFloat(low.toFixed(2)),
      c: parseFloat(close.toFixed(2)),
      v: parseFloat(volume.toFixed(2))
    });
  }
  
  return compressed;
}

// Calculate Ichimoku Cloud components
function calculateIchimoku(data, tenkanPeriod = 9, kijunPeriod = 26, senkouBPeriod = 52) {
  const result = [];
  
  for (let i = 0; i < data.length; i++) {
    const ichimoku = {};
    
    // Tenkan-sen (Conversion Line)
    if (i >= tenkanPeriod - 1) {
      const slice = data.slice(i - tenkanPeriod + 1, i + 1);
      const high = Math.max(...slice.map(d => d.h));
      const low = Math.min(...slice.map(d => d.l));
      ichimoku.tenkan = parseFloat(((high + low) / 2).toFixed(2));
    }
    
    // Kijun-sen (Base Line)
    if (i >= kijunPeriod - 1) {
      const slice = data.slice(i - kijunPeriod + 1, i + 1);
      const high = Math.max(...slice.map(d => d.h));
      const low = Math.min(...slice.map(d => d.l));
      ichimoku.kijun = parseFloat(((high + low) / 2).toFixed(2));
    }
    
    // Senkou Span A (Leading Span A)
    if (ichimoku.tenkan && ichimoku.kijun) {
      ichimoku.senkouA = parseFloat(((ichimoku.tenkan + ichimoku.kijun) / 2).toFixed(2));
    }
    
    // Senkou Span B (Leading Span B)
    if (i >= senkouBPeriod - 1) {
      const slice = data.slice(i - senkouBPeriod + 1, i + 1);
      const high = Math.max(...slice.map(d => d.h));
      const low = Math.min(...slice.map(d => d.l));
      ichimoku.senkouB = parseFloat(((high + low) / 2).toFixed(2));
    }
    
    result.push({
      ...data[i],
      ichimoku
    });
  }
  
  return result;
}

// Create compressed text format for 1-minute candles
function compressToText(minuteData) {
  return minuteData.map(candle => 
    `${new Date(candle.open_time * 1000).toISOString().slice(11, 16)}|${candle.open_price}|${candle.high_price}|${candle.low_price}|${candle.close_price}|${candle.volume.toFixed(0)}`
  ).join('\n');
}

async function analyzeDataWithGPT(data) {
  console.log('Running analysis with GPT-4...');
  
  if (!data || data.length === 0) {
    throw new Error('No data available for analysis');
  }

  console.log(`Total 1-minute candles available: ${data.length}`);
  
  // Use only last 6 hours to reduce token usage
  const recentData = data.slice(-360); // 360 minutes = 6 hours
  
  // Compress 1-minute data to 15-minute intervals for Ichimoku
  const compressed15min = compressCandlestickData(recentData);
  
  // Calculate Ichimoku Cloud on 15-minute data
  const withIchimoku = calculateIchimoku(compressed15min);
  
  // Use reduced data (6 hours)
  const all1MinData = recentData; 
  const all15MinData = withIchimoku;
  
  // Create compressed text format for 1-minute data
  const compressed1MinText = compressToText(all1MinData);
  
  console.log(`Sending ${all1MinData.length} 1-minute candles and ${all15MinData.length} 15-minute candles with Ichimoku`);
  console.log(`Compressed text length: ${compressed1MinText.length} characters`);
  
  const systemPrompt = `شما تحلیلگر حرفه‌ای ارز دیجیتال هستید. اهرم 100x استفاده می‌کنید.

داده‌های ارائه شده:
1. کندل‌های 1 دقیقه‌ای BTCUSD (24 ساعت کامل): فرمت Time|Open|High|Low|Close|Volume
2. کندل‌های 15 دقیقه‌ای با ابر ایچیموکو: {t,o,h,l,c,v,ichimoku:{tenkan,kijun,senkouA,senkouB}}

تحلیل کامل انجام دهید:
- روند کلی 24 ساعته
- الگوهای قیمتی
- سطوح حمایت/مقاومت
- وضعیت ابر ایچیموکو
- حجم معاملات

قوانین اهرم 100x:
- حد ضرر: حداکثر 0.3% (30% با اهرم)
- هدف سود: 0.4-0.6% (40-60% با اهرم)
- فقط معاملات با اطمینان بالا

JSON خروجی:
{"decision": "خرید/فروش", "entry_price": عدد, "stop_loss": عدد, "take_profit": عدد, "confidence_pct": عدد, "reasoning": "تحلیل کامل"}`;

  const userPrompt = `تحلیل کامل BTCUSD - 24 ساعت اخیر:

آخرین قیمت: ${all1MinData[all1MinData.length - 1]?.close_price}
تعداد کندل 1 دقیقه: ${all1MinData.length}
تعداد کندل 15 دقیقه: ${all15MinData.length}

=== کندل‌های 1 دقیقه (فرمت: Time|Open|High|Low|Close|Volume) ===
${compressed1MinText}

=== کندل‌های 15 دقیقه با ابر ایچیموکو ===
${JSON.stringify(all15MinData, null, 1)}`;

  try {
    console.log(`Prompt length: ${userPrompt.length} characters`);
    
    const completion = await openai.chat.completions.create({
      model: "gpt-4",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.2,
      max_tokens: 500
    });

    let responseText = completion.choices[0].message.content.trim();
    responseText = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      responseText = jsonMatch[0];
    }
    
    console.log('GPT-4 Response:', responseText);
    const parsedSignal = JSON.parse(responseText);
    
    // Validate and adjust signal
    const entryPrice = parseFloat(parsedSignal.entry_price);
    const decision = parsedSignal.decision && parsedSignal.decision.includes('خرید') ? 'خرید' : 'فروش';
    
    // Conservative levels for 100x leverage
    const stopLossDistance = entryPrice * 0.003; // 0.3%
    const takeProfitDistance = entryPrice * 0.005; // 0.5%
    
    const signal = {
      decision: decision,
      entry_price: entryPrice,
      stop_loss: decision === 'خرید' ? 
        parseFloat((entryPrice - stopLossDistance).toFixed(2)) : 
        parseFloat((entryPrice + stopLossDistance).toFixed(2)),
      take_profit: decision === 'خرید' ? 
        parseFloat((entryPrice + takeProfitDistance).toFixed(2)) : 
        parseFloat((entryPrice - takeProfitDistance).toFixed(2)),
      time_horizon: 'کوتاه مدت',
      confidence_pct: Math.min(Math.max(parsedSignal.confidence_pct || 70, 60), 90),
      reasoning: parsedSignal.reasoning || 'تحلیل تکنیکال با ابر ایچیموکو'
    };
    
    console.log('Final Signal:', signal);
    return signal;
    
  } catch (error) {
    console.error('Error in GPT-4 analysis:', error);
    
    // Fallback analysis using Ichimoku
    const latest = all15MinData[all15MinData.length - 1];
    const ichimoku = latest.ichimoku;
    
    let decision = 'خرید';
    let confidence = 65;
    let reasoning = 'تحلیل پایه بر اساس ابر ایچیموکو';
    
    if (ichimoku.tenkan && ichimoku.kijun) {
      if (latest.c > ichimoku.tenkan && ichimoku.tenkan > ichimoku.kijun) {
        decision = 'خرید';
        confidence = 75;
        reasoning = 'قیمت بالای تنکان و تنکان بالای کیجون - سیگنال صعودی';
      } else if (latest.c < ichimoku.tenkan && ichimoku.tenkan < ichimoku.kijun) {
        decision = 'فروش';
        confidence = 75;
        reasoning = 'قیمت زیر تنکان و تنکان زیر کیجون - سیگنال نزولی';
      }
    }
    
    const entryPrice = latest.c;
    const stopLossDistance = entryPrice * 0.003;
    const takeProfitDistance = entryPrice * 0.005;
    
    return {
      decision: decision,
      entry_price: entryPrice,
      stop_loss: decision === 'خرید' ? 
        parseFloat((entryPrice - stopLossDistance).toFixed(2)) : 
        parseFloat((entryPrice + stopLossDistance).toFixed(2)),
      take_profit: decision === 'خرید' ? 
        parseFloat((entryPrice + takeProfitDistance).toFixed(2)) : 
        parseFloat((entryPrice - takeProfitDistance).toFixed(2)),
      time_horizon: 'کوتاه مدت',
      confidence_pct: confidence,
      reasoning: reasoning
    };
  }
}

function translateTimeHorizon(timeHorizon) {
  const translations = {
    'short term': 'کوتاه مدت',
    'medium term': 'میان مدت', 
    'long term': 'بلند مدت',
    'intraday': 'روزانه',
    'scalping': 'اسکالپینگ',
    '1-4 hours': '۱-۴ ساعت',
    'few hours': 'چند ساعت',
    'daily': 'روزانه'
  };
  
  return translations[timeHorizon.toLowerCase()] || 'کوتاه مدت';
}

function translateReasoning(reasoning) {
  // Simple translation for common trading terms
  let translated = reasoning
    .replace(/price/gi, 'قیمت')
    .replace(/trend/gi, 'روند')
    .replace(/uptrend/gi, 'روند صعودی')
    .replace(/downtrend/gi, 'روند نزولی')
    .replace(/volume/gi, 'حجم')
    .replace(/increasing/gi, 'افزایش')
    .replace(/decreasing/gi, 'کاهش')
    .replace(/bullish/gi, 'صعودی')
    .replace(/bearish/gi, 'نزولی')
    .replace(/support/gi, 'حمایت')
    .replace(/resistance/gi, 'مقاومت')
    .replace(/buy/gi, 'خرید')
    .replace(/sell/gi, 'فروش');
    
  // If still mostly English, provide a generic Persian response
  if (/[a-zA-Z]/.test(translated) && translated.length > 20) {
    return 'بر اساس تحلیل تکنیکال و بررسی روند قیمت و حجم معاملات، این تصمیم گرفته شده است.';
  }
  
  return translated;
}

async function getNextSignalNumber() {
  const client = await pool.connect();
  try {
    const result = await client.query('SELECT COALESCE(MAX(signal_number), 0) + 1 as next_number FROM trading_signals');
    return result.rows[0].next_number;
  } finally {
    client.release();
  }
}

async function storeTradingSignal(signal) {
  const client = await pool.connect();
  try {
    const signalNumber = await getNextSignalNumber();
    const result = await client.query(
      `INSERT INTO trading_signals (signal_number, decision, entry_price, stop_loss, take_profit, time_horizon, confidence_pct, reasoning, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active') RETURNING id, signal_number`,
      [
        signalNumber,
        signal.decision,
        signal.entry_price,
        signal.stop_loss,
        signal.take_profit,
        signal.time_horizon,
        signal.confidence_pct,
        signal.reasoning,
      ]
    );
    return { ...signal, id: result.rows[0].id, signal_number: result.rows[0].signal_number };
  } finally {
    client.release();
  }
}

async function checkSignalStatus(signalId, currentPrice) {
  const client = await pool.connect();
  try {
    const signalResult = await client.query('SELECT * FROM trading_signals WHERE id = $1', [signalId]);
    if (signalResult.rows.length === 0) return null;
    
    const signal = signalResult.rows[0];
    if (signal.status !== 'active') return signal; // Already processed
    
    const entryPrice = parseFloat(signal.entry_price);
    const stopLoss = parseFloat(signal.stop_loss);
    const takeProfit = parseFloat(signal.take_profit);
    const currentPriceNum = parseFloat(currentPrice);
    
    let newStatus = 'active';
    let resultPrice = null;
    let profitLossAmount = 0;
    let profitLossPct = 0;
    
    if (signal.decision === 'خرید') {
      // For BUY signals - check if take profit or stop loss hit
      if (currentPriceNum >= takeProfit) {
        newStatus = 'profit';
        resultPrice = takeProfit;
        const priceDiff = takeProfit - entryPrice;
        profitLossAmount = priceDiff * 100; // 100x leverage
        profitLossPct = (priceDiff / entryPrice) * 100 * 100; // Percentage with leverage
      } else if (currentPriceNum <= stopLoss) {
        newStatus = 'loss';
        resultPrice = stopLoss;
        const priceDiff = stopLoss - entryPrice; // This will be negative
        profitLossAmount = priceDiff * 100; // 100x leverage (negative)
        profitLossPct = (priceDiff / entryPrice) * 100 * 100; // Percentage with leverage (negative)
      }
    } else {
      // For SELL signals - check if take profit or stop loss hit
      if (currentPriceNum <= takeProfit) {
        newStatus = 'profit';
        resultPrice = takeProfit;
        const priceDiff = entryPrice - takeProfit;
        profitLossAmount = priceDiff * 100; // 100x leverage
        profitLossPct = (priceDiff / entryPrice) * 100 * 100; // Percentage with leverage
      } else if (currentPriceNum >= stopLoss) {
        newStatus = 'loss';
        resultPrice = stopLoss;
        const priceDiff = entryPrice - stopLoss; // This will be negative for loss
        profitLossAmount = -priceDiff * 100; // 100x leverage (make it negative)
        profitLossPct = -(priceDiff / entryPrice) * 100 * 100; // Percentage with leverage (negative)
      }
    }
    
    if (newStatus !== 'active') {
      await client.query(
        `UPDATE trading_signals SET status = $1, result_price = $2, profit_loss_amount = $3, profit_loss_pct = $4, updated_at = CURRENT_TIMESTAMP WHERE id = $5`,
        [newStatus, resultPrice, profitLossAmount, profitLossPct, signalId]
      );
      
      // Return updated signal
      const updatedResult = await client.query('SELECT * FROM trading_signals WHERE id = $1', [signalId]);
      return updatedResult.rows[0];
    }
    
    return signal;
  } finally {
    client.release();
  }
}

async function calculateSuccessRate() {
  const client = await pool.connect();
  try {
    const result = await client.query(`
      SELECT
        COUNT(*) as total,
        COUNT(CASE WHEN status = 'profit' THEN 1 END) as profits,
        COUNT(CASE WHEN status = 'loss' THEN 1 END) as losses,
        AVG(CASE WHEN status = 'profit' THEN profit_loss_pct END) as avg_profit_pct,
        AVG(CASE WHEN status = 'loss' THEN ABS(profit_loss_pct) END) as avg_loss_pct,
        SUM(CASE WHEN status = 'profit' THEN profit_loss_amount ELSE 0 END) as total_profit,
        SUM(CASE WHEN status = 'loss' THEN profit_loss_amount ELSE 0 END) as total_loss
      FROM trading_signals
      WHERE status IN ('profit', 'loss')
      AND created_at > NOW() - INTERVAL '30 days'
    `);

    const stats = result.rows[0];
    const total = parseInt(stats.total);
    const profits = parseInt(stats.profits);
    const losses = parseInt(stats.losses);
    
    // Calculate accurate success rate
    const successRate = total > 0 ? (profits / total) * 100 : 0;
    
    // Calculate net profit/loss
    const totalProfit = parseFloat(stats.total_profit) || 0;
    const totalLoss = parseFloat(stats.total_loss) || 0;
    const netProfitLoss = totalProfit + totalLoss; // totalLoss is already negative

    return {
      total: total,
      profits: profits,
      losses: losses,
      success_rate: parseFloat(successRate.toFixed(1)),
      avg_profit_pct: stats.avg_profit_pct ? parseFloat(parseFloat(stats.avg_profit_pct).toFixed(2)) : 0,
      avg_loss_pct: stats.avg_loss_pct ? parseFloat(parseFloat(stats.avg_loss_pct).toFixed(2)) : 0,
      net_profit_loss: parseFloat(netProfitLoss.toFixed(2))
    };
  } finally {
    client.release();
  }
}

async function getActiveSignals() {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT * FROM trading_signals WHERE status IN ('active', 'reviewing') AND created_at > NOW() - INTERVAL '48 hours' ORDER BY created_at ASC`
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function markSignalAsExpired(signalId) {
  const client = await pool.connect();
  try {
    await client.query(
      `UPDATE trading_signals SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [signalId]
    );
  } finally {
    client.release();
  }
}

async function runAnalysis() {
  console.log('Running analysis with OpenAI GPT...');
  const data = await getLatestCandlestickData();
  
  // Check active signals first
  const activeSignals = await getActiveSignals();
  const currentPrice = data.length > 0 ? data[data.length - 1].close_price : null;
  
  // Update status of active signals
  const updatedSignals = [];
  for (const signal of activeSignals) {
    if (currentPrice) {
      const updatedSignal = await checkSignalStatus(signal.id, currentPrice);
      if (updatedSignal && updatedSignal.status !== signal.status) {
        updatedSignals.push(updatedSignal);
      }
      
      // Mark as expired if older than 48 hours and still active
      const signalAge = Date.now() - new Date(signal.created_at).getTime();
      if (signalAge > 48 * 60 * 60 * 1000 && signal.status === 'active') {
        await markSignalAsExpired(signal.id);
      }
    }
  }
  
  // Generate new signal
  let newSignal = null;
  if (data.length > 0) {
    const signal = await analyzeDataWithGPT(data);
    newSignal = await storeTradingSignal(signal);
    console.log('Analysis complete, new signal stored.');
  }
  
  return { newSignal, updatedSignals };
}

module.exports = { 
  runAnalysis, 
  getActiveSignals, 
  checkSignalStatus, 
  markSignalAsExpired,
  getNextSignalNumber,
  calculateSuccessRate,
  compressCandlestickData,
  calculateIchimoku
};
