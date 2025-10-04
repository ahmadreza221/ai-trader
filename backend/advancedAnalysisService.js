const { Pool } = require('pg');
const OpenAI = require('openai');
const { getLatestMarketAnalysis } = require('./financialDataService');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// Get latest candlestick data
async function getLatestCandlestickData(hours = 24) {
  const client = await pool.connect();
  try {
    const limit = hours * 60;
    const res = await client.query(
      'SELECT open_time, open_price, high_price, low_price, close_price, volume FROM candlestick_data WHERE source = $1 ORDER BY open_time DESC LIMIT $2',
      ['gemini', limit]
    );
    return res.rows.map(row => ({
      ...row,
      open_time: parseInt(row.open_time),
      open_price: parseFloat(row.open_price),
      high_price: parseFloat(row.high_price),
      low_price: parseFloat(row.low_price),
      close_price: parseFloat(row.close_price),
      volume: parseFloat(row.volume),
    })).reverse();
  } finally {
    client.release();
  }
}

// Compress candlestick data for GPT
function compressCandlestickData(minuteData) {
  const compressed = [];
  const interval = 15;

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

    if (i >= tenkanPeriod - 1) {
      const slice = data.slice(i - tenkanPeriod + 1, i + 1);
      const high = Math.max(...slice.map(d => d.h));
      const low = Math.min(...slice.map(d => d.l));
      ichimoku.tenkan = parseFloat(((high + low) / 2).toFixed(2));
    }

    if (i >= kijunPeriod - 1) {
      const slice = data.slice(i - kijunPeriod + 1, i + 1);
      const high = Math.max(...slice.map(d => d.h));
      const low = Math.min(...slice.map(d => d.l));
      ichimoku.kijun = parseFloat(((high + low) / 2).toFixed(2));
    }

    if (ichimoku.tenkan && ichimoku.kijun) {
      ichimoku.senkouA = parseFloat(((ichimoku.tenkan + ichimoku.kijun) / 2).toFixed(2));
    }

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

// Create compact text representation
function createCompactCandleText(data) {
  return data.map((candle, index) => {
    const time = new Date(candle.open_time * 1000);
    const timeStr = `${time.getHours().toString().padStart(2, '0')}:${time.getMinutes().toString().padStart(2, '0')}`;
    return `${timeStr}|O:${candle.open_price.toFixed(2)}|H:${candle.high_price.toFixed(2)}|L:${candle.low_price.toFixed(2)}|C:${candle.close_price.toFixed(2)}|V:${candle.volume.toFixed(0)}`;
  }).join('\n');
}

// Determine market sentiment
function determineMarketSentiment(marketAnalysis, priceData) {
  if (!marketAnalysis) return 'neutral';
  
  const buyRatio = marketAnalysis.buy_sell_ratio || 50;
  const priceMomentum = marketAnalysis.price_momentum || 0;
  const orderBookImbalance = marketAnalysis.order_book_imbalance || 0;
  
  // Strong bullish conditions
  if (buyRatio > 65 && priceMomentum > 0.5 && orderBookImbalance > 10) {
    return 'strong_bullish';
  }
  
  // Bullish conditions
  if (buyRatio > 55 && priceMomentum > 0.2) {
    return 'bullish';
  }
  
  // Strong bearish conditions
  if (buyRatio < 35 && priceMomentum < -0.5 && orderBookImbalance < -10) {
    return 'strong_bearish';
  }
  
  // Bearish conditions
  if (buyRatio < 45 && priceMomentum < -0.2) {
    return 'bearish';
  }
  
  return 'neutral';
}

// Calculate dynamic profit targets based on market conditions
function calculateDynamicTargets(entryPrice, marketAnalysis, sentiment) {
  const baseStopLoss = 0.003; // 0.3% base
  const baseTakeProfit = 0.005; // 0.5% base
  
  let stopLossMultiplier = 1;
  let takeProfitMultiplier = 1;
  
  if (marketAnalysis) {
    const marketStrength = marketAnalysis.market_strength || 0;
    const volatility = Math.abs(marketAnalysis.price_momentum || 0);
    
    // Adjust based on market strength
    if (marketStrength > 2) { // High activity
      takeProfitMultiplier = Math.min(1.5, 1 + (marketStrength / 10));
      stopLossMultiplier = 1.2; // Wider stop loss for volatile markets
    } else if (marketStrength < 0.5) { // Low activity
      takeProfitMultiplier = 0.7; // Conservative targets
      stopLossMultiplier = 0.8; // Tighter stop loss
    }
    
    // Adjust based on volatility
    if (volatility > 1) {
      stopLossMultiplier *= 1.3;
      takeProfitMultiplier *= 1.2;
    }
  }
  
  // Adjust based on sentiment
  switch (sentiment) {
    case 'strong_bullish':
      takeProfitMultiplier *= 1.3;
      break;
    case 'strong_bearish':
      takeProfitMultiplier *= 1.3;
      break;
    case 'neutral':
      takeProfitMultiplier *= 0.8;
      break;
  }
  
  // Ensure targets are realistic (under 50% as requested)
  const maxTakeProfitRatio = 0.015; // 1.5% max (15% with 100x leverage)
  const finalTakeProfitRatio = Math.min(baseTakeProfit * takeProfitMultiplier, maxTakeProfitRatio);
  const finalStopLossRatio = baseStopLoss * stopLossMultiplier;
  
  return {
    stopLossRatio: finalStopLossRatio,
    takeProfitRatio: finalTakeProfitRatio
  };
}

// Advanced GPT analysis with financial data
async function analyzeDataWithAdvancedGPT(data) {
  console.log('Running advanced financial analysis with GPT-4...');
  
  if (!data || data.length === 0) {
    throw new Error('No data available for analysis');
  }

  // Get market analysis data
  const marketAnalysis = await getLatestMarketAnalysis();
  console.log('Market analysis:', marketAnalysis);
  
  // If no market analysis data, create default values
  if (!marketAnalysis) {
    console.log('No market analysis data found, using defaults');
  }
  
  // Create compact representations
  const compactCandleText = createCompactCandleText(data);
  const compressed15min = compressCandlestickData(data);
  const withIchimoku = calculateIchimoku(compressed15min);
  
  // Determine market sentiment
  const sentiment = determineMarketSentiment(marketAnalysis, data);
  console.log('Market sentiment:', sentiment);
  
  const systemPrompt = `شما تحلیلگر حرفه‌ای ارز دیجیتال هستید. اهرم 100x استفاده می‌کنید.

داده‌های ارائه شده:
1. کندل‌های 1 دقیقه‌ای کامل 24 ساعت BTCUSD
2. کندل‌های 15 دقیقه‌ای با ابر ایچیموکو
3. تحلیل بازار پیشرفته (نسبت خرید/فروش، قدرت بازار، تعادل سفارش‌ها)

قوانین مهم:
1. اهرم 100x = ریسک بالا، اهداف محافظه‌کارانه
2. حد ضرر: 0.2-0.4% (20-40% با اهرم)
3. هدف سود: 0.3-1.5% حداکثر (30-150% با اهرم، زیر 50% ترجیح)
4. تعادل سیگنال‌ها: نه همیشه خرید، نه همیشه فروش
5. تحلیل واقع‌بینانه بر اساس داده‌های مالی

تحلیل کنید:
- روند قیمت 24 ساعته
- نسبت خرید/فروش در بازار
- قدرت و حجم معاملات
- تعادل سفارش‌ها (Order Book)
- سیگنال‌های ایچیموکو

IMPORTANT: پاسخ شما باید فقط JSON باشد، هیچ متن اضافی نه!

JSON خروجی (فقط JSON):
{"decision": "خرید/فروش", "entry_price": عدد, "stop_loss": عدد, "take_profit": عدد, "confidence_pct": عدد, "reasoning": "تحلیل کامل", "market_sentiment": "صعودی/نزولی/خنثی"}`;

  const marketDataText = marketAnalysis ? `
=== تحلیل بازار پیشرفته ===
نسبت خرید/فروش: ${parseFloat(marketAnalysis.buy_sell_ratio || 50).toFixed(1)}% خرید
حجم خرید 1 دقیقه: ${parseFloat(marketAnalysis.buy_volume_1min || 0).toFixed(2)}
حجم فروش 1 دقیقه: ${parseFloat(marketAnalysis.sell_volume_1min || 0).toFixed(2)}
قدرت بازار: ${parseFloat(marketAnalysis.market_strength || 0).toFixed(4)}
مومنتوم قیمت: ${parseFloat(marketAnalysis.price_momentum || 0).toFixed(3)}%
تعادل سفارش‌ها: ${parseFloat(marketAnalysis.order_book_imbalance || 0).toFixed(2)}
حجم 24 ساعته: ${parseFloat(marketAnalysis.volume_24h || 0).toFixed(2)}
` : 'داده‌های بازار در دسترس نیست';

  const userPrompt = `تحلیل کامل BTCUSD - 24 ساعت گذشته:

${marketDataText}

=== کندل‌های 1 دقیقه‌ای (${data.length} کندل) ===
${compactCandleText.slice(-5000)} // آخرین 5000 کاراکتر

=== کندل‌های 15 دقیقه‌ای با ابر ایچیموکو (${withIchimoku.length} کندل) ===
${JSON.stringify(withIchimoku.slice(-20), null, 1)} // آخرین 20 کندل

آخرین قیمت: ${data[data.length - 1]?.close_price}
احساسات بازار تشخیص داده شده: ${sentiment}

لطفاً تحلیل کامل و متعادل ارائه دهید:`;

  console.log(`Total prompt length: ${(systemPrompt + userPrompt).length} characters`);

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.3,
      max_tokens: 800
    });

    let responseText = completion.choices[0].message.content.trim();
    responseText = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      responseText = jsonMatch[0];
    }
    
    console.log('GPT-4 Response:', responseText);
    const parsedSignal = JSON.parse(responseText);
    
    // Calculate dynamic targets
    const entryPrice = parseFloat(parsedSignal.entry_price);
    const decision = parsedSignal.decision && parsedSignal.decision.includes('خرید') ? 'خرید' : 'فروش';
    const { stopLossRatio, takeProfitRatio } = calculateDynamicTargets(entryPrice, marketAnalysis, sentiment);
    
    const signal = {
      decision: decision,
      entry_price: entryPrice,
      stop_loss: decision === 'خرید' ? 
        parseFloat((entryPrice * (1 - stopLossRatio)).toFixed(2)) : 
        parseFloat((entryPrice * (1 + stopLossRatio)).toFixed(2)),
      take_profit: decision === 'خرید' ? 
        parseFloat((entryPrice * (1 + takeProfitRatio)).toFixed(2)) : 
        parseFloat((entryPrice * (1 - takeProfitRatio)).toFixed(2)),
      time_horizon: 'کوتاه مدت',
      confidence_pct: Math.min(Math.max(parsedSignal.confidence_pct || 70, 60), 90),
      reasoning: parsedSignal.reasoning || 'تحلیل تکنیکال پیشرفته',
      market_sentiment: sentiment,
      buy_sell_ratio: marketAnalysis?.buy_sell_ratio || null,
      market_strength: marketAnalysis?.market_strength || null,
      volume_analysis: marketAnalysis ? `خرید: ${marketAnalysis.buy_volume_1min?.toFixed(2)}, فروش: ${marketAnalysis.sell_volume_1min?.toFixed(2)}, نسبت: ${marketAnalysis.buy_sell_ratio?.toFixed(1)}%` : null,
      risk_level: takeProfitRatio > 0.01 ? 'high' : (takeProfitRatio > 0.007 ? 'medium' : 'low')
    };
    
    console.log('Final Advanced Signal:', signal);
    return signal;
    
  } catch (error) {
    console.error('Error in GPT-4 analysis:', error);
    
    // Fallback analysis
    const latest = withIchimoku[withIchimoku.length - 1];
    const currentPrice = data[data.length - 1].close_price;
    
    let decision = 'خرید';
    let confidence = 65;
    let reasoning = 'تحلیل پایه بر اساس ابر ایچیموکو و داده‌های بازار';
    
    // Use market analysis for decision
    if (marketAnalysis) {
      const buyRatio = marketAnalysis.buy_sell_ratio;
      const momentum = marketAnalysis.price_momentum;
      
      if (buyRatio < 40 && momentum < -0.3) {
        decision = 'فروش';
        confidence = 70;
        reasoning = 'فشار فروش قوی در بازار و مومنتوم منفی';
      } else if (buyRatio > 60 && momentum > 0.3) {
        decision = 'خرید';
        confidence = 75;
        reasoning = 'فشار خرید قوی در بازار و مومنتوم مثبت';
      }
    }
    
    const { stopLossRatio, takeProfitRatio } = calculateDynamicTargets(currentPrice, marketAnalysis, sentiment);
    
    return {
      decision: decision,
      entry_price: currentPrice,
      stop_loss: decision === 'خرید' ? 
        parseFloat((currentPrice * (1 - stopLossRatio)).toFixed(2)) : 
        parseFloat((currentPrice * (1 + stopLossRatio)).toFixed(2)),
      take_profit: decision === 'خرید' ? 
        parseFloat((currentPrice * (1 + takeProfitRatio)).toFixed(2)) : 
        parseFloat((currentPrice * (1 - takeProfitRatio)).toFixed(2)),
      time_horizon: 'کوتاه مدت',
      confidence_pct: confidence,
      reasoning: reasoning,
      market_sentiment: sentiment,
      buy_sell_ratio: marketAnalysis?.buy_sell_ratio || null,
      market_strength: marketAnalysis?.market_strength || null,
      volume_analysis: marketAnalysis ? `خرید: ${parseFloat(marketAnalysis.buy_volume_1min || 0).toFixed(2)}, فروش: ${parseFloat(marketAnalysis.sell_volume_1min || 0).toFixed(2)}` : null,
      risk_level: 'medium'
    };
  }
}

// Store enhanced trading signal
async function storeEnhancedTradingSignal(signal) {
  const client = await pool.connect();
  try {
    const signalNumber = await getNextSignalNumber();
    const result = await client.query(
      `INSERT INTO trading_signals (signal_number, decision, entry_price, stop_loss, take_profit, 
       time_horizon, confidence_pct, reasoning, status, market_sentiment, buy_sell_ratio, 
       market_strength, volume_analysis, risk_level)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9, $10, $11, $12, $13) 
       RETURNING id, signal_number`,
      [
        signalNumber, signal.decision, signal.entry_price, signal.stop_loss, signal.take_profit,
        signal.time_horizon, signal.confidence_pct, signal.reasoning, signal.market_sentiment,
        signal.buy_sell_ratio, signal.market_strength, signal.volume_analysis, signal.risk_level
      ]
    );
    return { ...signal, id: result.rows[0].id, signal_number: result.rows[0].signal_number };
  } finally {
    client.release();
  }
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

// Main analysis function
async function runAdvancedAnalysis() {
  console.log('Running advanced analysis with financial data...');
  const data = await getLatestCandlestickData();

  if (data.length > 0) {
    const signal = await analyzeDataWithAdvancedGPT(data);
    const storedSignal = await storeEnhancedTradingSignal(signal);
    console.log('Advanced analysis complete, enhanced signal stored.');
    return { newSignal: storedSignal, updatedSignals: [] };
  }
  
  return null;
}

module.exports = {
  runAdvancedAnalysis,
  analyzeDataWithAdvancedGPT,
  storeEnhancedTradingSignal,
  calculateDynamicTargets,
  determineMarketSentiment
};
