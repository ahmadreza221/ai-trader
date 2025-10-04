const { Pool } = require('pg');
const OpenAI = require('openai');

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

// Get buy/sell volume analysis
async function getBuySellVolumeAnalysis() {
  const client = await pool.connect();
  try {
    const oneHourAgo = Math.floor(Date.now() / 1000) - 3600; // 1 hour ago
    
    const result = await client.query(
      `SELECT 
        side, 
        COUNT(*) as trade_count,
        SUM(quantity * price) as volume,
        AVG(price) as avg_price
       FROM recent_trades 
       WHERE timestamp > $1 
       GROUP BY side`,
      [oneHourAgo]
    );
    
    let buyVolume = 0, sellVolume = 0, buyCount = 0, sellCount = 0;
    
    result.rows.forEach(row => {
      if (row.side === 'buy') {
        buyVolume = parseFloat(row.volume);
        buyCount = parseInt(row.trade_count);
      } else if (row.side === 'sell') {
        sellVolume = parseFloat(row.volume);
        sellCount = parseInt(row.trade_count);
      }
    });
    
    const totalVolume = buyVolume + sellVolume;
    const totalCount = buyCount + sellCount;
    
    const buyRatio = totalVolume > 0 ? (buyVolume / totalVolume) * 100 : 50;
    const sellRatio = 100 - buyRatio;
    
    return {
      buyVolume,
      sellVolume,
      buyCount,
      sellCount,
      buyRatio,
      sellRatio,
      totalVolume,
      totalCount
    };
  } finally {
    client.release();
  }
}

// Simple analysis with GPT-4
async function analyzeDataWithSimpleGPT(data) {
  console.log('Running simple analysis with GPT-4...');
  
  if (!data || data.length === 0) {
    throw new Error('No data available for analysis');
  }

  // Get last 60 candles (1 hour)
  const recentData = data.slice(-60);
  const currentPrice = data[data.length - 1].close_price;
  const oneHourAgo = data[data.length - 60]?.close_price || currentPrice;
  const priceChange = ((currentPrice - oneHourAgo) / oneHourAgo) * 100;
  
  // Calculate average volume
  const avgVolume = recentData.reduce((sum, candle) => sum + candle.volume, 0) / recentData.length;
  
  // Get buy/sell volume analysis
  const volumeAnalysis = await getBuySellVolumeAnalysis();
  console.log('Volume Analysis:', volumeAnalysis);
  
  // Determine market sentiment based on buy/sell pressure
  let marketSentiment = 'neutral';
  let sentimentStrength = 'متعادل';
  
  if (volumeAnalysis.buyRatio > 70) {
    marketSentiment = 'strong_bullish';
    sentimentStrength = 'فشار خرید قوی';
  } else if (volumeAnalysis.buyRatio > 60) {
    marketSentiment = 'bullish';
    sentimentStrength = 'فشار خرید';
  } else if (volumeAnalysis.buyRatio < 30) {
    marketSentiment = 'strong_bearish';
    sentimentStrength = 'فشار فروش قوی';
  } else if (volumeAnalysis.buyRatio < 40) {
    marketSentiment = 'bearish';
    sentimentStrength = 'فشار فروش';
  }

  const systemPrompt = `شما تحلیلگر ارز دیجیتال هستید. اهرم 100x استفاده می‌کنید.

قوانین:
1. اهرم 100x = ریسک بالا
2. حد ضرر: 0.3% (30% با اهرم)
3. هدف سود: 0.5% (50% با اهرم)
4. تعادل سیگنال‌ها - از فشار خرید/فروش استفاده کنید
5. فشار خرید بالا = احتمال خرید بیشتر
6. فشار فروش بالا = احتمال فروش بیشتر

فقط JSON برگردانید:
{"decision": "خرید/فروش", "entry_price": عدد, "stop_loss": عدد, "take_profit": عدد, "confidence_pct": عدد, "reasoning": "تحلیل کوتاه"}`;

  const userPrompt = `تحلیل BTCUSD:
قیمت فعلی: ${currentPrice}
تغییر 1 ساعته: ${priceChange.toFixed(2)}%
حجم متوسط کندل: ${avgVolume.toFixed(2)}

=== تحلیل فشار خرید/فروش (1 ساعت اخیر) ===
نسبت خرید: ${volumeAnalysis.buyRatio.toFixed(1)}%
نسبت فروش: ${volumeAnalysis.sellRatio.toFixed(1)}%
حجم خرید: ${volumeAnalysis.buyVolume.toFixed(0)} دلار (${volumeAnalysis.buyCount} معامله)
حجم فروش: ${volumeAnalysis.sellVolume.toFixed(0)} دلار (${volumeAnalysis.sellCount} معامله)
احساسات بازار: ${sentimentStrength}

فقط JSON برگردانید:`;

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.3,
      max_tokens: 200
    });

    let responseText = completion.choices[0].message.content.trim();
    responseText = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
    
    // Extract JSON from response
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      responseText = jsonMatch[0];
    }
    
    console.log('GPT-4 Response:', responseText);
    const parsedSignal = JSON.parse(responseText);
    
    // Validate and adjust signal
    const entryPrice = parseFloat(parsedSignal.entry_price) || currentPrice;
    const decision = parsedSignal.decision && parsedSignal.decision.includes('خرید') ? 'خرید' : 'فروش';
    
    // Calculate targets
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
      reasoning: parsedSignal.reasoning || 'تحلیل تکنیکال ساده',
      market_sentiment: marketSentiment,
      buy_sell_ratio: volumeAnalysis.buyRatio,
      market_strength: volumeAnalysis.totalVolume,
      volume_analysis: `خرید: ${volumeAnalysis.buyRatio.toFixed(1)}%, فروش: ${volumeAnalysis.sellRatio.toFixed(1)}%, حجم کل: ${volumeAnalysis.totalVolume.toFixed(0)}`,
      risk_level: 'medium'
    };
    
    console.log('Final Simple Signal:', signal);
    return signal;
    
  } catch (error) {
    console.error('Error in GPT-4 analysis:', error);
    
    // Fallback analysis based on buy/sell pressure
    let decision = 'خرید';
    let confidence = 65;
    let reasoning = 'تحلیل پایه بر اساس فشار خرید/فروش';
    
    // Decision based on buy/sell pressure
    if (volumeAnalysis.buyRatio > 60 && priceChange > -0.5) {
      decision = 'خرید';
      confidence = Math.min(70 + (volumeAnalysis.buyRatio - 60), 85);
      reasoning = `فشار خرید ${volumeAnalysis.buyRatio.toFixed(1)}% و تغییر قیمت ${priceChange.toFixed(2)}%`;
    } else if (volumeAnalysis.buyRatio < 40 && priceChange < 0.5) {
      decision = 'فروش';
      confidence = Math.min(70 + (40 - volumeAnalysis.buyRatio), 85);
      reasoning = `فشار فروش ${volumeAnalysis.sellRatio.toFixed(1)}% و تغییر قیمت ${priceChange.toFixed(2)}%`;
    } else {
      // Mixed signals - go with price momentum
      decision = priceChange > 0 ? 'خرید' : 'فروش';
      confidence = 60;
      reasoning = `سیگنال‌های مختلط، تصمیم بر اساس تغییر قیمت ${priceChange.toFixed(2)}%`;
    }
    
    const stopLossDistance = currentPrice * 0.003;
    const takeProfitDistance = currentPrice * 0.005;
    
    return {
      decision: decision,
      entry_price: currentPrice,
      stop_loss: decision === 'خرید' ? 
        parseFloat((currentPrice - stopLossDistance).toFixed(2)) : 
        parseFloat((currentPrice + stopLossDistance).toFixed(2)),
      take_profit: decision === 'خرید' ? 
        parseFloat((currentPrice + takeProfitDistance).toFixed(2)) : 
        parseFloat((currentPrice - takeProfitDistance).toFixed(2)),
      time_horizon: 'کوتاه مدت',
      confidence_pct: confidence,
      reasoning: reasoning,
      market_sentiment: marketSentiment,
      buy_sell_ratio: volumeAnalysis.buyRatio,
      market_strength: volumeAnalysis.totalVolume,
      volume_analysis: `خرید: ${volumeAnalysis.buyRatio.toFixed(1)}%, فروش: ${volumeAnalysis.sellRatio.toFixed(1)}%, حجم کل: ${volumeAnalysis.totalVolume.toFixed(0)}`,
      risk_level: 'medium'
    };
  }
}

// Store trading signal
async function storeSimpleTradingSignal(signal) {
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
async function runSimpleAnalysis() {
  console.log('Running simple analysis...');
  const data = await getLatestCandlestickData();

  if (data.length > 0) {
    const signal = await analyzeDataWithSimpleGPT(data);
    const storedSignal = await storeSimpleTradingSignal(signal);
    console.log('Simple analysis complete, signal stored.');
    return { newSignal: storedSignal, updatedSignals: [] };
  }
  
  return null;
}

module.exports = {
  runSimpleAnalysis
};
