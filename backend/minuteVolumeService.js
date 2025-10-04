const { Pool } = require('pg');
const axios = require('axios');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// جمع‌آوری معاملات اخیر و تحلیل حجم دقیقه‌ای
async function collectAndAnalyzeMinuteVolume() {
  console.log('Collecting and analyzing minute volume data...');
  
  try {
    // دریافت معاملات اخیر از Gemini
    const response = await axios.get('https://api.gemini.com/v1/trades/btcusd?limit_trades=100');
    const trades = response.data;
    
    if (!trades || trades.length === 0) {
      console.log('No recent trades found');
      return null;
    }
    
    // گروه‌بندی معاملات بر اساس دقیقه
    const minuteGroups = {};
    const currentTime = Math.floor(Date.now() / 1000);
    
    trades.forEach(trade => {
      const tradeTime = parseInt(trade.timestamp);
      const minuteTimestamp = Math.floor(tradeTime / 60) * 60; // گرد کردن به دقیقه
      
      // فقط معاملات 10 دقیقه اخیر
      if (currentTime - tradeTime <= 600) {
        if (!minuteGroups[minuteTimestamp]) {
          minuteGroups[minuteTimestamp] = {
            buy: { volume: 0, count: 0, totalPrice: 0 },
            sell: { volume: 0, count: 0, totalPrice: 0 }
          };
        }
        
        const volume = parseFloat(trade.amount) * parseFloat(trade.price);
        const price = parseFloat(trade.price);
        
        if (trade.type === 'buy') {
          minuteGroups[minuteTimestamp].buy.volume += volume;
          minuteGroups[minuteTimestamp].buy.count += 1;
          minuteGroups[minuteTimestamp].buy.totalPrice += price;
        } else {
          minuteGroups[minuteTimestamp].sell.volume += volume;
          minuteGroups[minuteTimestamp].sell.count += 1;
          minuteGroups[minuteTimestamp].sell.totalPrice += price;
        }
      }
    });
    
    // محاسبه حجم 24 ساعت گذشته
    const volume24h = await get24HourVolume();
    
    // ذخیره داده‌های هر دقیقه
    const results = [];
    for (const [minuteTimestamp, data] of Object.entries(minuteGroups)) {
      const analysis = await calculateMinuteAnalysis(parseInt(minuteTimestamp), data, volume24h);
      if (analysis) {
        await storeMinuteVolumeAnalysis(analysis);
        results.push(analysis);
      }
    }
    
    console.log(`Processed ${results.length} minute volume analyses`);
    return results;
    
  } catch (error) {
    console.error('Error collecting minute volume data:', error);
    return null;
  }
}

// محاسبه حجم 24 ساعت گذشته از کندل‌ها
async function get24HourVolume() {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT SUM(volume) as total_volume 
       FROM candlestick_data 
       WHERE open_time > $1 AND symbol = 'BTCUSD'`,
      [Math.floor(Date.now() / 1000) - 86400] // 24 hours ago
    );
    
    return parseFloat(result.rows[0]?.total_volume || 0);
  } finally {
    client.release();
  }
}

// محاسبه تحلیل دقیقه‌ای
async function calculateMinuteAnalysis(minuteTimestamp, data, volume24h) {
  const buyVolume = data.buy.volume;
  const sellVolume = data.sell.volume;
  const buyCount = data.buy.count;
  const sellCount = data.sell.count;
  
  const totalVolume = buyVolume + sellVolume;
  const totalCount = buyCount + sellCount;
  
  if (totalVolume === 0) return null;
  
  const buyRatio = (buyVolume / totalVolume) * 100;
  const sellRatio = 100 - buyRatio;
  
  const buyAvgPrice = buyCount > 0 ? data.buy.totalPrice / buyCount : null;
  const sellAvgPrice = sellCount > 0 ? data.sell.totalPrice / sellCount : null;
  
  // محاسبه قدرت خرید نسبت به حجم 24 ساعته
  const buyStrength = volume24h > 0 ? (buyVolume / volume24h) * 100 * 1440 : 0; // ضرب در 1440 برای تبدیل به دقیقه
  
  return {
    symbol: 'BTCUSD',
    minute_timestamp: minuteTimestamp,
    buy_volume: buyVolume,
    sell_volume: sellVolume,
    buy_count: buyCount,
    sell_count: sellCount,
    buy_avg_price: buyAvgPrice,
    sell_avg_price: sellAvgPrice,
    total_volume: totalVolume,
    total_count: totalCount,
    buy_ratio: buyRatio,
    sell_ratio: sellRatio,
    volume_24h: volume24h,
    buy_strength: buyStrength
  };
}

// ذخیره تحلیل حجم دقیقه‌ای
async function storeMinuteVolumeAnalysis(analysis) {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO minute_volume_analysis 
       (symbol, minute_timestamp, buy_volume, sell_volume, buy_count, sell_count, 
        buy_avg_price, sell_avg_price, total_volume, total_count, buy_ratio, sell_ratio, 
        volume_24h, buy_strength)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (symbol, minute_timestamp) DO UPDATE SET
       buy_volume = EXCLUDED.buy_volume,
       sell_volume = EXCLUDED.sell_volume,
       buy_count = EXCLUDED.buy_count,
       sell_count = EXCLUDED.sell_count,
       buy_avg_price = EXCLUDED.buy_avg_price,
       sell_avg_price = EXCLUDED.sell_avg_price,
       total_volume = EXCLUDED.total_volume,
       total_count = EXCLUDED.total_count,
       buy_ratio = EXCLUDED.buy_ratio,
       sell_ratio = EXCLUDED.sell_ratio,
       volume_24h = EXCLUDED.volume_24h,
       buy_strength = EXCLUDED.buy_strength`,
      [
        analysis.symbol, analysis.minute_timestamp, analysis.buy_volume, analysis.sell_volume,
        analysis.buy_count, analysis.sell_count, analysis.buy_avg_price, analysis.sell_avg_price,
        analysis.total_volume, analysis.total_count, analysis.buy_ratio, analysis.sell_ratio,
        analysis.volume_24h, analysis.buy_strength
      ]
    );
  } finally {
    client.release();
  }
}

// دریافت تحلیل حجم برای بازه زمانی مشخص
async function getVolumeAnalysisForPeriod(hours = 1) {
  const client = await pool.connect();
  try {
    const startTime = Math.floor(Date.now() / 1000) - (hours * 3600);
    
    const result = await client.query(
      `SELECT 
        COUNT(*) as minute_count,
        AVG(buy_ratio) as avg_buy_ratio,
        AVG(sell_ratio) as avg_sell_ratio,
        SUM(buy_volume) as total_buy_volume,
        SUM(sell_volume) as total_sell_volume,
        SUM(buy_count) as total_buy_count,
        SUM(sell_count) as total_sell_count,
        AVG(buy_strength) as avg_buy_strength,
        MAX(buy_ratio) as max_buy_ratio,
        MIN(buy_ratio) as min_buy_ratio,
        STDDEV(buy_ratio) as buy_ratio_volatility
       FROM minute_volume_analysis 
       WHERE minute_timestamp > $1 AND symbol = 'BTCUSD'`,
      [startTime]
    );
    
    const row = result.rows[0];
    if (!row || parseInt(row.minute_count) === 0) {
      return null;
    }
    
    return {
      period_hours: hours,
      minute_count: parseInt(row.minute_count),
      avg_buy_ratio: parseFloat(row.avg_buy_ratio || 50),
      avg_sell_ratio: parseFloat(row.avg_sell_ratio || 50),
      total_buy_volume: parseFloat(row.total_buy_volume || 0),
      total_sell_volume: parseFloat(row.total_sell_volume || 0),
      total_buy_count: parseInt(row.total_buy_count || 0),
      total_sell_count: parseInt(row.total_sell_count || 0),
      avg_buy_strength: parseFloat(row.avg_buy_strength || 0),
      max_buy_ratio: parseFloat(row.max_buy_ratio || 50),
      min_buy_ratio: parseFloat(row.min_buy_ratio || 50),
      buy_ratio_volatility: parseFloat(row.buy_ratio_volatility || 0),
      market_sentiment: determineMarketSentiment(parseFloat(row.avg_buy_ratio || 50))
    };
  } finally {
    client.release();
  }
}

// تعیین احساسات بازار بر اساس نسبت خرید
function determineMarketSentiment(buyRatio) {
  if (buyRatio >= 75) return 'very_bullish';
  if (buyRatio >= 65) return 'bullish';
  if (buyRatio >= 55) return 'slightly_bullish';
  if (buyRatio >= 45) return 'neutral';
  if (buyRatio >= 35) return 'slightly_bearish';
  if (buyRatio >= 25) return 'bearish';
  return 'very_bearish';
}

// دریافت آخرین داده‌های حجم دقیقه‌ای
async function getLatestMinuteVolumeData(limit = 60) {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT * FROM minute_volume_analysis 
       WHERE symbol = 'BTCUSD' 
       ORDER BY minute_timestamp DESC 
       LIMIT $1`,
      [limit]
    );
    
    return result.rows.map(row => ({
      ...row,
      minute_timestamp: parseInt(row.minute_timestamp),
      buy_volume: parseFloat(row.buy_volume),
      sell_volume: parseFloat(row.sell_volume),
      total_volume: parseFloat(row.total_volume),
      buy_ratio: parseFloat(row.buy_ratio),
      sell_ratio: parseFloat(row.sell_ratio),
      buy_strength: parseFloat(row.buy_strength),
      volume_24h: parseFloat(row.volume_24h)
    })).reverse(); // ترتیب زمانی
  } finally {
    client.release();
  }
}

// تحلیل ترند حجم خرید/فروش
async function analyzeVolumeTrend(hours = 4) {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT 
        minute_timestamp,
        buy_ratio,
        buy_strength,
        total_volume
       FROM minute_volume_analysis 
       WHERE minute_timestamp > $1 AND symbol = 'BTCUSD'
       ORDER BY minute_timestamp ASC`,
      [Math.floor(Date.now() / 1000) - (hours * 3600)]
    );
    
    if (result.rows.length < 10) return null;
    
    const data = result.rows.map(row => ({
      timestamp: parseInt(row.minute_timestamp),
      buy_ratio: parseFloat(row.buy_ratio),
      buy_strength: parseFloat(row.buy_strength),
      total_volume: parseFloat(row.total_volume)
    }));
    
    // محاسبه ترند
    const recentData = data.slice(-30); // آخرین 30 دقیقه
    const olderData = data.slice(0, 30); // 30 دقیقه قبل
    
    const recentAvgBuyRatio = recentData.reduce((sum, d) => sum + d.buy_ratio, 0) / recentData.length;
    const olderAvgBuyRatio = olderData.reduce((sum, d) => sum + d.buy_ratio, 0) / olderData.length;
    
    const trendDirection = recentAvgBuyRatio - olderAvgBuyRatio;
    const trendStrength = Math.abs(trendDirection);
    
    return {
      trend_direction: trendDirection > 2 ? 'increasing_buy_pressure' : 
                      trendDirection < -2 ? 'increasing_sell_pressure' : 'stable',
      trend_strength: trendStrength,
      recent_avg_buy_ratio: recentAvgBuyRatio,
      older_avg_buy_ratio: olderAvgBuyRatio,
      data_points: data.length
    };
  } finally {
    client.release();
  }
}

module.exports = {
  collectAndAnalyzeMinuteVolume,
  getVolumeAnalysisForPeriod,
  getLatestMinuteVolumeData,
  analyzeVolumeTrend,
  get24HourVolume,
  determineMarketSentiment
};
