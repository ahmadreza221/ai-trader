const { Pool } = require('pg');
const OpenAI = require('openai');
const { getVolumeAnalysisForPeriod, getLatestMinuteVolumeData, analyzeVolumeTrend } = require('./minuteVolumeService');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// دریافت داده‌های کندل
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

// ترکیب داده‌های کندل با داده‌های حجم دقیقه‌ای
async function combineCandelAndVolumeData(candleData, volumeData) {
  const combinedData = [];
  
  // ایجاد نقشه از داده‌های حجم بر اساس timestamp
  const volumeMap = {};
  volumeData.forEach(vol => {
    const candleTime = Math.floor(vol.minute_timestamp / 60) * 60; // تطبیق با timestamp کندل
    volumeMap[candleTime] = vol;
  });
  
  // ترکیب داده‌ها
  candleData.forEach(candle => {
    const volumeInfo = volumeMap[candle.open_time] || {
      buy_ratio: 50,
      sell_ratio: 50,
      buy_volume: candle.volume / 2,
      sell_volume: candle.volume / 2,
      buy_count: 0,
      sell_count: 0,
      buy_strength: 0
    };
    
    combinedData.push({
      ...candle,
      buy_ratio: volumeInfo.buy_ratio,
      sell_ratio: volumeInfo.sell_ratio,
      buy_volume: volumeInfo.buy_volume,
      sell_volume: volumeInfo.sell_volume,
      buy_count: volumeInfo.buy_count,
      sell_count: volumeInfo.sell_count,
      buy_strength: volumeInfo.buy_strength
    });
  });
  
  return combinedData;
}

// تحلیل پیشرفته با GPT-4 و داده‌های حجم کامل
async function analyzeWithCompleteVolumeData(candleData) {
  console.log('Running advanced volume analysis with GPT-4...');
  
  if (!candleData || candleData.length === 0) {
    throw new Error('No candle data available');
  }

  // دریافت داده‌های حجم دقیقه‌ای
  const minuteVolumeData = await getLatestMinuteVolumeData(1440); // 24 hours
  console.log(`Retrieved ${minuteVolumeData.length} minute volume data points`);
  
  // ترکیب داده‌های کندل و حجم
  const combinedData = await combineCandelAndVolumeData(candleData, minuteVolumeData);
  
  // تحلیل حجم برای بازه‌های مختلف
  const volume1h = await getVolumeAnalysisForPeriod(1);
  const volume4h = await getVolumeAnalysisForPeriod(4);
  const volume24h = await getVolumeAnalysisForPeriod(24);
  
  // تحلیل ترند حجم
  const volumeTrend = await analyzeVolumeTrend(4);
  
  console.log('Volume Analysis 1h:', volume1h);
  console.log('Volume Analysis 4h:', volume4h);
  console.log('Volume Trend:', volumeTrend);
  
  // آماده‌سازی داده‌ها برای GPT
  const recentCandles = combinedData.slice(-60); // آخرین 60 دقیقه
  const currentPrice = candleData[candleData.length - 1].close_price;
  
  // محاسبه تغییرات قیمت
  const price1hAgo = candleData[candleData.length - 60]?.close_price || currentPrice;
  const price4hAgo = candleData[candleData.length - 240]?.close_price || currentPrice;
  const priceChange1h = ((currentPrice - price1hAgo) / price1hAgo) * 100;
  const priceChange4h = ((currentPrice - price4hAgo) / price4hAgo) * 100;
  
  // تعیین قدرت سیگنال بر اساس داده‌های حجم
  const signalStrength = calculateSignalStrength(volume1h, volume4h, volumeTrend);
  
  const systemPrompt = `شما تحلیلگر حرفه‌ای ارز دیجیتال هستید. اهرم 100x استفاده می‌کنید.

داده‌های کامل در اختیار شما:
1. کندل‌های 1 دقیقه‌ای با حجم خرید/فروش جداگانه
2. تحلیل حجم 1 ساعته، 4 ساعته و 24 ساعته
3. ترند فشار خرید/فروش
4. قدرت سیگنال محاسبه شده

قوانین تحلیل:
1. اهرم 100x = ریسک بالا، اهداف محافظه‌کارانه
2. حد ضرر: 0.2-0.4% (20-40% با اهرم)
3. هدف سود: 0.3-0.8% (30-80% با اهرم، حداکثر 50%)
4. فشار خرید >70% = سیگنال خرید قوی
5. فشار فروش >70% = سیگنال فروش قوی
6. ترند حجم مهم‌تر از قیمت است
7. تغییر ناگهانی در فشار خرید/فروش = سیگنال قوی

فقط JSON برگردانید:
{"decision": "خرید/فروش", "entry_price": عدد, "stop_loss": عدد, "take_profit": عدد, "confidence_pct": عدد, "reasoning": "تحلیل کامل"}`;

  const volumeAnalysisText = `
=== تحلیل حجم کامل ===
📊 1 ساعت اخیر:
- نسبت خرید: ${volume1h?.avg_buy_ratio?.toFixed(1) || 'N/A'}%
- حجم خرید: ${volume1h?.total_buy_volume?.toFixed(0) || 'N/A'}
- تعداد معاملات خرید: ${volume1h?.total_buy_count || 'N/A'}
- قدرت خرید: ${volume1h?.avg_buy_strength?.toFixed(4) || 'N/A'}

📊 4 ساعت اخیر:
- نسبت خرید متوسط: ${volume4h?.avg_buy_ratio?.toFixed(1) || 'N/A'}%
- نوسانات نسبت خرید: ${volume4h?.buy_ratio_volatility?.toFixed(2) || 'N/A'}
- حداکثر فشار خرید: ${volume4h?.max_buy_ratio?.toFixed(1) || 'N/A'}%
- حداقل فشار خرید: ${volume4h?.min_buy_ratio?.toFixed(1) || 'N/A'}%

📈 ترند حجم:
- جهت ترند: ${volumeTrend?.trend_direction || 'N/A'}
- قدرت ترند: ${volumeTrend?.trend_strength?.toFixed(2) || 'N/A'}
- نسبت خرید اخیر: ${volumeTrend?.recent_avg_buy_ratio?.toFixed(1) || 'N/A'}%
- نسبت خرید قبلی: ${volumeTrend?.older_avg_buy_ratio?.toFixed(1) || 'N/A'}%

📊 24 ساعت اخیر:
- نسبت خرید کلی: ${volume24h?.avg_buy_ratio?.toFixed(1) || 'N/A'}%
- احساسات بازار: ${volume24h?.market_sentiment || 'N/A'}
`;

  const userPrompt = `تحلیل کامل BTCUSD با داده‌های حجم:

💰 قیمت فعلی: ${currentPrice}
📈 تغییر 1 ساعته: ${priceChange1h.toFixed(2)}%
📈 تغییر 4 ساعته: ${priceChange4h.toFixed(2)}%
⚡ قدرت سیگنال: ${signalStrength.toFixed(2)}/10

${volumeAnalysisText}

🕐 آخرین 10 کندل با حجم:
${recentCandles.slice(-10).map(c => 
  `${new Date(c.open_time * 1000).toLocaleTimeString()}: قیمت=${c.close_price.toFixed(2)}, خرید=${c.buy_ratio.toFixed(1)}%, حجم=${c.volume.toFixed(2)}`
).join('\n')}

بر اساس تمام داده‌های فوق، تحلیل کامل و تصمیم نهایی:`;

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.2,
      max_tokens: 400
    });

    let responseText = completion.choices[0].message.content.trim();
    responseText = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
    
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      responseText = jsonMatch[0];
    }
    
    console.log('GPT-4 Advanced Volume Response:', responseText);
    const parsedSignal = JSON.parse(responseText);
    
    // اعمال قوانین محافظه‌کارانه
    const entryPrice = parseFloat(parsedSignal.entry_price) || currentPrice;
    const decision = parsedSignal.decision && parsedSignal.decision.includes('خرید') ? 'خرید' : 'فروش';
    
    // محاسبه اهداف بر اساس قدرت سیگنال
    const baseStopLoss = 0.003; // 0.3%
    const baseTakeProfit = 0.005; // 0.5%
    
    // تنظیم بر اساس قدرت سیگنال
    const stopLossMultiplier = signalStrength > 7 ? 0.8 : (signalStrength > 5 ? 1 : 1.2);
    const takeProfitMultiplier = signalStrength > 7 ? 1.3 : (signalStrength > 5 ? 1 : 0.8);
    
    const stopLossDistance = entryPrice * baseStopLoss * stopLossMultiplier;
    const takeProfitDistance = entryPrice * baseTakeProfit * takeProfitMultiplier;
    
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
      confidence_pct: Math.min(Math.max(parsedSignal.confidence_pct || 70, 60), 95),
      reasoning: parsedSignal.reasoning || 'تحلیل حجم پیشرفته',
      market_sentiment: volume1h?.market_sentiment || 'neutral',
      buy_sell_ratio: volume1h?.avg_buy_ratio || 50,
      market_strength: signalStrength,
      volume_analysis: `1h: خرید ${volume1h?.avg_buy_ratio?.toFixed(1) || 'N/A'}%, ترند: ${volumeTrend?.trend_direction || 'N/A'}, قدرت: ${signalStrength.toFixed(1)}/10`,
      risk_level: signalStrength > 7 ? 'low' : (signalStrength > 5 ? 'medium' : 'high')
    };
    
    console.log('Final Advanced Volume Signal:', signal);
    return signal;
    
  } catch (error) {
    console.error('Error in GPT-4 advanced volume analysis:', error);
    
    // Fallback بر اساس داده‌های حجم
    return createFallbackSignal(currentPrice, volume1h, volumeTrend, signalStrength);
  }
}

// محاسبه قدرت سیگنال بر اساس داده‌های حجم
function calculateSignalStrength(volume1h, volume4h, volumeTrend) {
  let strength = 5; // پایه
  
  if (!volume1h) return strength;
  
  // قدرت بر اساس نسبت خرید/فروش
  const buyRatio = volume1h.avg_buy_ratio;
  if (buyRatio > 75 || buyRatio < 25) strength += 2;
  else if (buyRatio > 65 || buyRatio < 35) strength += 1;
  
  // قدرت بر اساس ترند
  if (volumeTrend) {
    if (volumeTrend.trend_direction === 'increasing_buy_pressure' || 
        volumeTrend.trend_direction === 'increasing_sell_pressure') {
      strength += Math.min(volumeTrend.trend_strength / 5, 2);
    }
  }
  
  // قدرت بر اساس نوسانات
  if (volume4h && volume4h.buy_ratio_volatility > 10) {
    strength += 1; // نوسانات بالا = سیگنال قوی‌تر
  }
  
  return Math.min(Math.max(strength, 1), 10);
}

// سیگنال fallback
function createFallbackSignal(currentPrice, volume1h, volumeTrend, signalStrength) {
  let decision = 'خرید';
  let confidence = 65;
  let reasoning = 'تحلیل پایه بر اساس حجم';
  
  if (volume1h) {
    if (volume1h.avg_buy_ratio > 60) {
      decision = 'خرید';
      confidence = Math.min(60 + volume1h.avg_buy_ratio - 50, 85);
      reasoning = `فشار خرید ${volume1h.avg_buy_ratio.toFixed(1)}% در ساعت اخیر`;
    } else if (volume1h.avg_buy_ratio < 40) {
      decision = 'فروش';
      confidence = Math.min(60 + 50 - volume1h.avg_buy_ratio, 85);
      reasoning = `فشار فروش ${volume1h.avg_sell_ratio.toFixed(1)}% در ساعت اخیر`;
    }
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
    market_sentiment: volume1h?.market_sentiment || 'neutral',
    buy_sell_ratio: volume1h?.avg_buy_ratio || 50,
    market_strength: signalStrength,
    volume_analysis: volume1h ? `خرید ${volume1h.avg_buy_ratio.toFixed(1)}%, قدرت ${signalStrength.toFixed(1)}/10` : 'داده‌های حجم ناکافی',
    risk_level: 'medium'
  };
}

// ذخیره سیگنال پیشرفته
async function storeAdvancedVolumeSignal(signal) {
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

// تحلیل اصلی
async function runAdvancedVolumeAnalysis() {
  console.log('Running advanced volume analysis...');
  
  try {
    const candleData = await getLatestCandlestickData(24);
    
    if (candleData.length === 0) {
      throw new Error('No candle data available');
    }
    
    const signal = await analyzeWithCompleteVolumeData(candleData);
    const storedSignal = await storeAdvancedVolumeSignal(signal);
    
    console.log('Advanced volume analysis complete, signal stored.');
    return { newSignal: storedSignal, updatedSignals: [] };
    
  } catch (error) {
    console.error('Error in advanced volume analysis:', error);
    throw error;
  }
}

module.exports = {
  runAdvancedVolumeAnalysis,
  analyzeWithCompleteVolumeData,
  calculateSignalStrength
};
