const { Pool } = require('pg');
const axios = require('axios');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// دریافت معاملات اخیر و ایجاد گزارش دقیقه‌ای
async function generateMinuteReport(symbol = 'BTCUSDT') {
  console.log(`Generating minute report for ${symbol}...`);
  
  try {
    // تبدیل symbol به فرمت Gemini
    const geminiSymbol = symbol.toLowerCase().replace('usdt', 'usd');
    
    // دریافت معاملات اخیر
    const tradesResponse = await axios.get(`https://api.gemini.com/v1/trades/${geminiSymbol}?limit_trades=200`);
    const trades = tradesResponse.data;
    
    if (!trades || trades.length === 0) {
      console.log(`No trades found for ${symbol}`);
      return null;
    }
    
    // زمان فعلی (گرد شده به دقیقه)
    const currentTime = Math.floor(Date.now() / 1000);
    const currentMinute = Math.floor(currentTime / 60) * 60;
    
    // فیلتر معاملات دقیقه اخیر
    const oneMinuteAgo = currentTime - 60;
    const minuteTrades = trades.filter(t => parseInt(t.timestamp) > oneMinuteAgo);
    
    if (minuteTrades.length === 0) {
      console.log(`No trades in last minute for ${symbol}`);
      return null;
    }
    
    // محاسبه متریک‌ها
    let buyVolume = 0, sellVolume = 0;
    let totalVolume = 0;
    let totalAmount = 0;
    let prices = [];
    
    minuteTrades.forEach(trade => {
      const price = parseFloat(trade.price);
      const amount = parseFloat(trade.amount);
      const volume = price * amount;
      
      prices.push(price);
      totalVolume += volume;
      totalAmount += amount;
      
      if (trade.type === 'buy') {
        buyVolume += volume;
      } else {
        sellVolume += volume;
      }
    });
    
    const averagePrice = totalVolume / totalAmount;
    const buyPct = totalVolume > 0 ? (buyVolume / totalVolume) * 100 : 50;
    const sellPct = 100 - buyPct;
    
    // دریافت اطلاعات کندل
    const candle = await getLatestCandle(symbol);
    
    // محاسبه V.BASE (حجم 24 ساعته)
    const vbaseMarket = await get24HourVolume(symbol);
    
    // محاسبه نسبت V.BASE/V.Total
    const vbaseVtotalRatio = vbaseMarket > 0 ? totalAmount / vbaseMarket : 0;
    
    // تعیین فشار بازار
    const marketPressure = determineMarketPressure(buyPct, vbaseVtotalRatio);
    
    // محاسبه قدرت سیگنال
    const signalStrength = calculateSignalStrength(buyPct, vbaseVtotalRatio, minuteTrades.length);
    
    const report = {
      symbol: symbol,
      minute_timestamp: currentMinute,
      report_time: new Date(currentMinute * 1000),
      total_trades: minuteTrades.length,
      total_volume: totalAmount,
      average_price: averagePrice,
      buy_volume: buyVolume / averagePrice, // تبدیل به BTC
      sell_volume: sellVolume / averagePrice,
      buy_volume_pct: buyPct,
      sell_volume_pct: sellPct,
      open_price: candle?.open_price || prices[0],
      high_price: candle?.high_price || Math.max(...prices),
      low_price: candle?.low_price || Math.min(...prices),
      close_price: candle?.close_price || prices[prices.length - 1],
      vbase_market: vbaseMarket,
      vbase_vtotal_ratio: vbaseVtotalRatio,
      market_pressure: marketPressure,
      signal_strength: signalStrength,
      broker: 'GEMINI'
    };
    
    // ذخیره گزارش
    await storeMinuteReport(report);
    
    console.log(`✅ MINUTE REPORT: ${symbol} - Buy: ${buyPct.toFixed(1)}%, V.BASE/V.Total: ${vbaseVtotalRatio.toFixed(4)}, Pressure: ${marketPressure}`);
    
    return report;
    
  } catch (error) {
    console.error(`Error generating minute report for ${symbol}:`, error.message);
    return null;
  }
}

// دریافت آخرین کندل
async function getLatestCandle(symbol) {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT open_price, high_price, low_price, close_price 
       FROM candlestick_data 
       WHERE symbol = $1 
       ORDER BY open_time DESC LIMIT 1`,
      [symbol]
    );
    
    if (result.rows.length > 0) {
      return {
        open_price: parseFloat(result.rows[0].open_price),
        high_price: parseFloat(result.rows[0].high_price),
        low_price: parseFloat(result.rows[0].low_price),
        close_price: parseFloat(result.rows[0].close_price)
      };
    }
    return null;
  } finally {
    client.release();
  }
}

// محاسبه حجم 24 ساعته
async function get24HourVolume(symbol) {
  const client = await pool.connect();
  try {
    const oneDayAgo = Math.floor(Date.now() / 1000) - 86400;
    const result = await client.query(
      `SELECT SUM(volume) as total_volume 
       FROM candlestick_data 
       WHERE symbol = $1 AND open_time > $2`,
      [symbol, oneDayAgo]
    );
    
    return parseFloat(result.rows[0]?.total_volume || 0);
  } finally {
    client.release();
  }
}

// تعیین فشار بازار
function determineMarketPressure(buyPct, vbaseRatio) {
  // اگر نسبت خرید بالا و حجم نسبت به بازار زیاد باشد
  if (buyPct >= 75 && vbaseRatio >= 1) return 'strong_buy';
  if (buyPct >= 70 && vbaseRatio >= 0.8) return 'strong_buy';
  if (buyPct >= 65) return 'buy';
  if (buyPct >= 55) return 'slight_buy';
  
  if (buyPct <= 25 && vbaseRatio >= 1) return 'strong_sell';
  if (buyPct <= 30 && vbaseRatio >= 0.8) return 'strong_sell';
  if (buyPct <= 35) return 'sell';
  if (buyPct <= 45) return 'slight_sell';
  
  return 'neutral';
}

// محاسبه قدرت سیگنال
function calculateSignalStrength(buyPct, vbaseRatio, tradeCount) {
  let strength = 0;
  
  // قدرت بر اساس نسبت خرید/فروش
  if (buyPct >= 75 || buyPct <= 25) strength += 40;
  else if (buyPct >= 70 || buyPct <= 30) strength += 30;
  else if (buyPct >= 65 || buyPct <= 35) strength += 20;
  else if (buyPct >= 60 || buyPct <= 40) strength += 10;
  
  // قدرت بر اساس نسبت حجم به بازار
  if (vbaseRatio >= 1.5) strength += 35;
  else if (vbaseRatio >= 1.0) strength += 25;
  else if (vbaseRatio >= 0.8) strength += 15;
  else if (vbaseRatio >= 0.5) strength += 10;
  
  // قدرت بر اساس تعداد معاملات
  if (tradeCount >= 500) strength += 25;
  else if (tradeCount >= 300) strength += 15;
  else if (tradeCount >= 100) strength += 10;
  else if (tradeCount >= 50) strength += 5;
  
  return Math.min(strength, 100);
}

// ذخیره گزارش دقیقه‌ای
async function storeMinuteReport(report) {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO minute_financial_report 
       (symbol, minute_timestamp, report_time, total_trades, total_volume, average_price,
        buy_volume, sell_volume, buy_volume_pct, sell_volume_pct,
        open_price, high_price, low_price, close_price,
        vbase_market, vbase_vtotal_ratio, market_pressure, signal_strength, broker)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       ON CONFLICT (symbol, minute_timestamp) DO UPDATE SET
       total_trades = EXCLUDED.total_trades,
       total_volume = EXCLUDED.total_volume,
       average_price = EXCLUDED.average_price,
       buy_volume = EXCLUDED.buy_volume,
       sell_volume = EXCLUDED.sell_volume,
       buy_volume_pct = EXCLUDED.buy_volume_pct,
       sell_volume_pct = EXCLUDED.sell_volume_pct,
       open_price = EXCLUDED.open_price,
       high_price = EXCLUDED.high_price,
       low_price = EXCLUDED.low_price,
       close_price = EXCLUDED.close_price,
       vbase_market = EXCLUDED.vbase_market,
       vbase_vtotal_ratio = EXCLUDED.vbase_vtotal_ratio,
       market_pressure = EXCLUDED.market_pressure,
       signal_strength = EXCLUDED.signal_strength`,
      [
        report.symbol, report.minute_timestamp, report.report_time,
        report.total_trades, report.total_volume, report.average_price,
        report.buy_volume, report.sell_volume, report.buy_volume_pct, report.sell_volume_pct,
        report.open_price, report.high_price, report.low_price, report.close_price,
        report.vbase_market, report.vbase_vtotal_ratio, report.market_pressure, 
        report.signal_strength, report.broker
      ]
    );
  } finally {
    client.release();
  }
}

// دریافت گزارش‌های اخیر
async function getRecentReports(symbol, minutes = 60) {
  const client = await pool.connect();
  try {
    const startTime = Math.floor(Date.now() / 1000) - (minutes * 60);
    
    const result = await client.query(
      `SELECT * FROM minute_financial_report 
       WHERE symbol = $1 AND minute_timestamp > $2 
       ORDER BY minute_timestamp DESC`,
      [symbol, startTime]
    );
    
    return result.rows.map(row => ({
      ...row,
      minute_timestamp: parseInt(row.minute_timestamp),
      total_trades: parseInt(row.total_trades),
      total_volume: parseFloat(row.total_volume),
      average_price: parseFloat(row.average_price),
      buy_volume: parseFloat(row.buy_volume),
      sell_volume: parseFloat(row.sell_volume),
      buy_volume_pct: parseFloat(row.buy_volume_pct),
      sell_volume_pct: parseFloat(row.sell_volume_pct),
      vbase_market: parseFloat(row.vbase_market),
      vbase_vtotal_ratio: parseFloat(row.vbase_vtotal_ratio),
      signal_strength: parseFloat(row.signal_strength)
    }));
  } finally {
    client.release();
  }
}

// تحلیل همبستگی چند ارز
async function analyzeMultiAssetCorrelation() {
  console.log('Analyzing multi-asset correlation...');
  
  try {
    // دریافت گزارش‌های BTC و ETH
    const [btcReport, ethReport] = await Promise.all([
      generateMinuteReport('BTCUSDT'),
      generateMinuteReport('ETHUSDT')
    ]);
    
    if (!btcReport || !ethReport) {
      console.log('Missing data for correlation analysis');
      return null;
    }
    
    // بررسی شرایط سیگنال قوی
    const btcStrongSignal = (btcReport.buy_volume_pct >= 70 || btcReport.buy_volume_pct <= 30) && 
                            btcReport.vbase_vtotal_ratio >= 1;
    const ethStrongSignal = (ethReport.buy_volume_pct >= 70 || ethReport.buy_volume_pct <= 30) && 
                            ethReport.vbase_vtotal_ratio >= 1;
    
    // همبستگی: آیا هر دو ارز در یک جهت هستند؟
    const btcBullish = btcReport.buy_volume_pct > 50;
    const ethBullish = ethReport.buy_volume_pct > 50;
    const sameDirection = btcBullish === ethBullish;
    
    const correlation = {
      btc_report: btcReport,
      eth_report: ethReport,
      btc_strong_signal: btcStrongSignal,
      eth_strong_signal: ethStrongSignal,
      both_strong: btcStrongSignal && ethStrongSignal,
      same_direction: sameDirection,
      correlation_score: sameDirection ? 
        Math.min((btcReport.signal_strength + ethReport.signal_strength) / 2, 100) : 0,
      trigger_rapid_signal: btcStrongSignal && ethStrongSignal && sameDirection
    };
    
    console.log(`📊 Correlation: BTC ${btcReport.buy_volume_pct.toFixed(1)}% | ETH ${ethReport.buy_volume_pct.toFixed(1)}% | Same: ${sameDirection} | Strong: ${correlation.both_strong}`);
    
    return correlation;
    
  } catch (error) {
    console.error('Error in correlation analysis:', error);
    return null;
  }
}

// فرمت گزارش برای نمایش (مثل مثال شما)
function formatReportForDisplay(report) {
  if (!report) return '';
  
  const reportTime = new Date(report.minute_timestamp * 1000);
  const timeStr = reportTime.toISOString().slice(0, 16).replace('T', ' ');
  
  return `
⏱️ MINUTE REPORT: ${timeStr} ⏱️

🔢 Total Trades: ${report.total_trades}
📈 Total Volume: ${report.total_volume.toFixed(2)} ${report.symbol.includes('BTC') ? 'BTC' : 'ETH'}
💰 Average Price: $${report.average_price.toFixed(2)}

🟢 Buy Volume: ${report.buy_volume.toFixed(2)} (${report.buy_volume_pct.toFixed(0)}%)
🔴 Sell Volume: ${report.sell_volume.toFixed(2)} (${report.sell_volume_pct.toFixed(0)}%)

📊 V.BASE ALL MARKET: ${(report.vbase_market / 1000).toFixed(2)}k
⚖️ V.BASE/V.Total: ${report.vbase_vtotal_ratio.toFixed(4)}

Metrics:
Open: ${report.open_price?.toFixed(1)} 
High: ${report.high_price?.toFixed(1)} 
Low: ${report.low_price?.toFixed(1)} 
Close: ${report.close_price?.toFixed(1)} 

📶 Market Pressure: ${report.market_pressure}
⚡ Signal Strength: ${report.signal_strength.toFixed(0)}/100

🖥️ BROKER: ${report.broker} / ${report.symbol}
`;
}

module.exports = {
  generateMinuteReport,
  getRecentReports,
  analyzeMultiAssetCorrelation,
  formatReportForDisplay,
  calculateSignalStrength,
  determineMarketPressure
};
