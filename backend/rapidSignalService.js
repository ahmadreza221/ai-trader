const { Pool } = require('pg');
const OpenAI = require('openai');
const { analyzeMultiAssetCorrelation, formatReportForDisplay } = require('./minuteReportService');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// دریافت شماره سیگنال بعدی
async function getNextRapidSignalNumber() {
  const client = await pool.connect();
  try {
    const result = await client.query('SELECT MAX(signal_number) as max_num FROM rapid_signals');
    const maxNum = result.rows[0]?.max_num || 0;
    return maxNum + 1;
  } finally {
    client.release();
  }
}

// تشخیص و ایجاد سیگنال سریع
async function detectRapidSignal() {
  console.log('🔍 Detecting rapid signal conditions...');
  
  try {
    // تحلیل همبستگی چند ارز
    const correlation = await analyzeMultiAssetCorrelation();
    
    if (!correlation) {
      console.log('No correlation data available');
      return null;
    }
    
    // بررسی شرایط سیگنال سریع
    if (!correlation.trigger_rapid_signal) {
      console.log('⏸️ Conditions not met for rapid signal');
      console.log(`   BTC: ${correlation.btc_report.buy_volume_pct.toFixed(1)}% | Strong: ${correlation.btc_strong_signal}`);
      console.log(`   ETH: ${correlation.eth_report.buy_volume_pct.toFixed(1)}% | Strong: ${correlation.eth_strong_signal}`);
      return null;
    }
    
    // شرایط برای سیگنال سریع برقرار است
    console.log('🚀 RAPID SIGNAL TRIGGERED!');
    console.log(`   BTC: ${correlation.btc_report.buy_volume_pct.toFixed(1)}% | V.BASE/V.Total: ${correlation.btc_report.vbase_vtotal_ratio.toFixed(4)}`);
    console.log(`   ETH: ${correlation.eth_report.buy_volume_pct.toFixed(1)}% | V.BASE/V.Total: ${correlation.eth_report.vbase_vtotal_ratio.toFixed(4)}`);
    
    // ایجاد سیگنال با GPT-4
    const signal = await generateRapidSignalWithGPT(correlation);
    
    if (signal) {
      // ذخیره سیگنال
      const storedSignal = await storeRapidSignal(signal, correlation);
      console.log(`✅ Rapid signal #${storedSignal.signal_number} created: ${storedSignal.decision}`);
      return storedSignal;
    }
    
    return null;
    
  } catch (error) {
    console.error('Error detecting rapid signal:', error);
    return null;
  }
}

// ایجاد سیگنال با GPT-4
async function generateRapidSignalWithGPT(correlation) {
  const btc = correlation.btc_report;
  const eth = correlation.eth_report;
  
  // تعیین جهت سیگنال
  const isBullish = btc.buy_volume_pct > 50;
  const decision = isBullish ? 'خرید' : 'فروش';
  
  const systemPrompt = `شما تحلیلگر حرفه‌ای ارز دیجیتال هستید که سیگنال‌های سریع و قوی تولید می‌کنید.
شما الان شرایط ویژه‌ای را شناسایی کرده‌اید:
- هر دو ارز BTC و ETH در یک جهت حرکت قوی دارند
- حجم معاملات نسبت به کل بازار بالا است (V.BASE/V.Total >= 1)
- فشار خرید یا فروش بیش از 70% است

این یک موقعیت استثنایی است. باید سریع و دقیق عمل کنید.

اهرم: 100x
حد ضرر: 0.3-0.5% (با اهرم = 30-50% سرمایه)
هدف سود: 0.5-1% (با اهرم = 50-100% سرمایه)

پاسخ فقط JSON:
{"decision": "خرید/فروش", "entry_price": عدد, "stop_loss": عدد, "take_profit": عدد, "confidence_pct": عدد, "reasoning": "تحلیل کوتاه 2-3 خط", "risk_level": "medium/high"}`;

  const userPrompt = `🚨 سیگنال سریع - شرایط ویژه شناسایی شد 🚨

${formatReportForDisplay(btc)}

${formatReportForDisplay(eth)}

📊 تحلیل همبستگی:
- همه جهت: ${isBullish ? 'صعودی' : 'نزولی'}
- قدرت همبستگی: ${correlation.correlation_score.toFixed(1)}/100
- هر دو سیگنال قوی: ✅

🎯 تصمیم نهایی و سیگنال معاملاتی:`;

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature: 0.3,
      max_tokens: 500
    });

    let responseText = completion.choices[0].message.content.trim();
    responseText = responseText.replace(/```json/g, '').replace(/```/g, '').trim();

    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      responseText = jsonMatch[0];
    }

    const parsedSignal = JSON.parse(responseText);
    
    // اعتبارسنجی و تنظیم سیگنال
    const entryPrice = parseFloat(parsedSignal.entry_price);
    const stopLossDistance = entryPrice * 0.004; // 0.4% = 40% با اهرم 100x
    const takeProfitDistance = entryPrice * 0.007; // 0.7% = 70% با اهرم 100x
    
    return {
      decision: decision,
      entry_price: entryPrice,
      stop_loss: decision === 'خرید' ?
        parseFloat((entryPrice - stopLossDistance).toFixed(2)) :
        parseFloat((entryPrice + stopLossDistance).toFixed(2)),
      take_profit: decision === 'خرید' ?
        parseFloat((entryPrice + takeProfitDistance).toFixed(2)) :
        parseFloat((entryPrice - takeProfitDistance).toFixed(2)),
      confidence_pct: Math.min(Math.max(parsedSignal.confidence_pct || 75, 65), 95),
      reasoning: parsedSignal.reasoning || 'سیگنال سریع بر اساس فشار قوی بازار و همبستگی چند ارز',
      risk_level: parsedSignal.risk_level || 'medium'
    };
    
  } catch (error) {
    console.error('Error generating signal with GPT:', error);
    
    // فال‌بک: سیگنال ساده بر اساس داده‌ها
    const entryPrice = btc.close_price;
    const stopLossDistance = entryPrice * 0.004;
    const takeProfitDistance = entryPrice * 0.007;
    
    return {
      decision: decision,
      entry_price: entryPrice,
      stop_loss: decision === 'خرید' ?
        parseFloat((entryPrice - stopLossDistance).toFixed(2)) :
        parseFloat((entryPrice + stopLossDistance).toFixed(2)),
      take_profit: decision === 'خرید' ?
        parseFloat((entryPrice + takeProfitDistance).toFixed(2)) :
        parseFloat((entryPrice - takeProfitDistance).toFixed(2)),
      confidence_pct: 70,
      reasoning: `فشار ${isBullish ? 'خرید' : 'فروش'} قوی: BTC ${btc.buy_volume_pct.toFixed(0)}%, ETH ${eth.buy_volume_pct.toFixed(0)}%. نسبت حجم به بازار بالا.`,
      risk_level: 'medium'
    };
  }
}

// ذخیره سیگنال سریع
async function storeRapidSignal(signal, correlation) {
  const client = await pool.connect();
  try {
    const signalNumber = await getNextRapidSignalNumber();
    
    const triggerReason = `BTC: ${correlation.btc_report.buy_volume_pct.toFixed(1)}% buy, V.BASE/V.Total: ${correlation.btc_report.vbase_vtotal_ratio.toFixed(4)} | ETH: ${correlation.eth_report.buy_volume_pct.toFixed(1)}% buy, V.BASE/V.Total: ${correlation.eth_report.vbase_vtotal_ratio.toFixed(4)} | همبستگی: ${correlation.correlation_score.toFixed(1)}`;
    
    const result = await client.query(
      `INSERT INTO rapid_signals 
       (signal_number, primary_symbol, correlated_symbols, trigger_reason,
        btc_buy_pct, eth_buy_pct, btc_vbase_ratio, eth_vbase_ratio,
        decision, entry_price, stop_loss, take_profit, confidence_pct, reasoning, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [
        signalNumber,
        'BTCUSDT',
        ['BTCUSDT', 'ETHUSDT'],
        triggerReason,
        correlation.btc_report.buy_volume_pct,
        correlation.eth_report.buy_volume_pct,
        correlation.btc_report.vbase_vtotal_ratio,
        correlation.eth_report.vbase_vtotal_ratio,
        signal.decision,
        signal.entry_price,
        signal.stop_loss,
        signal.take_profit,
        signal.confidence_pct,
        signal.reasoning,
        'active'
      ]
    );
    
    return {
      id: result.rows[0].id,
      signal_number: signalNumber,
      ...signal,
      trigger_reason: triggerReason
    };
    
  } finally {
    client.release();
  }
}

// بررسی وضعیت سیگنال‌های سریع
async function checkRapidSignalStatus(signalId, currentPrice) {
  const client = await pool.connect();
  try {
    const signalResult = await client.query(
      'SELECT * FROM rapid_signals WHERE id = $1 AND status = $2',
      [signalId, 'active']
    );
    
    if (signalResult.rows.length === 0) {
      return null;
    }
    
    const signal = signalResult.rows[0];
    const entryPrice = parseFloat(signal.entry_price);
    const stopLoss = parseFloat(signal.stop_loss);
    const takeProfit = parseFloat(signal.take_profit);
    const isBuy = signal.decision === 'خرید';
    
    let newStatus = 'active';
    let resultPrice = null;
    let profitLossAmount = null;
    let profitLossPct = null;
    
    // بررسی Stop Loss
    if ((isBuy && currentPrice <= stopLoss) || (!isBuy && currentPrice >= stopLoss)) {
      newStatus = 'loss';
      resultPrice = stopLoss;
      const priceDiff = isBuy ? (stopLoss - entryPrice) : (entryPrice - stopLoss);
      profitLossPct = (priceDiff / entryPrice) * 100 * 100; // اهرم 100x
      profitLossAmount = priceDiff * 100; // فرض: 1 واحد معامله
    }
    
    // بررسی Take Profit
    if ((isBuy && currentPrice >= takeProfit) || (!isBuy && currentPrice <= takeProfit)) {
      newStatus = 'profit';
      resultPrice = takeProfit;
      const priceDiff = isBuy ? (takeProfit - entryPrice) : (entryPrice - takeProfit);
      profitLossPct = (priceDiff / entryPrice) * 100 * 100; // اهرم 100x
      profitLossAmount = priceDiff * 100;
    }
    
    if (newStatus !== 'active') {
      await client.query(
        `UPDATE rapid_signals 
         SET status = $1, result_price = $2, profit_loss_amount = $3, profit_loss_pct = $4 
         WHERE id = $5`,
        [newStatus, resultPrice, profitLossAmount, profitLossPct, signalId]
      );
      
      return {
        ...signal,
        status: newStatus,
        result_price: resultPrice,
        profit_loss_amount: profitLossAmount,
        profit_loss_pct: profitLossPct
      };
    }
    
    return null;
    
  } finally {
    client.release();
  }
}

// دریافت سیگنال‌های فعال
async function getActiveRapidSignals() {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT * FROM rapid_signals 
       WHERE status = 'active' 
       AND signal_time > NOW() - INTERVAL '24 hours'
       ORDER BY signal_time DESC`
    );
    
    return result.rows;
  } finally {
    client.release();
  }
}

// بررسی و به‌روزرسانی تمام سیگنال‌های فعال
async function updateAllRapidSignals() {
  const activeSignals = await getActiveRapidSignals();
  
  if (activeSignals.length === 0) {
    return [];
  }
  
  // دریافت قیمت فعلی BTC
  const client = await pool.connect();
  let currentPrice;
  try {
    const priceResult = await client.query(
      `SELECT close_price FROM candlestick_data 
       WHERE symbol = 'BTCUSDT' 
       ORDER BY open_time DESC LIMIT 1`
    );
    currentPrice = parseFloat(priceResult.rows[0]?.close_price);
  } finally {
    client.release();
  }
  
  if (!currentPrice) {
    console.log('Could not get current BTC price');
    return [];
  }
  
  const updatedSignals = [];
  
  for (const signal of activeSignals) {
    const updated = await checkRapidSignalStatus(signal.id, currentPrice);
    if (updated) {
      updatedSignals.push(updated);
    }
  }
  
  return updatedSignals;
}

// محاسبه نرخ موفقیت سیگنال‌های سریع
async function calculateRapidSignalSuccessRate() {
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
      FROM rapid_signals
      WHERE status IN ('profit', 'loss')
      AND signal_time > NOW() - INTERVAL '30 days'
    `);

    const stats = result.rows[0];
    const total = parseInt(stats.total);
    const profits = parseInt(stats.profits);
    
    const successRate = total > 0 ? (profits / total) * 100 : 0;
    const totalProfit = parseFloat(stats.total_profit) || 0;
    const totalLoss = parseFloat(stats.total_loss) || 0;
    const netProfitLoss = totalProfit + totalLoss;

    return {
      total: total,
      profits: profits,
      losses: parseInt(stats.losses),
      success_rate: parseFloat(successRate.toFixed(1)),
      avg_profit_pct: stats.avg_profit_pct ? parseFloat(parseFloat(stats.avg_profit_pct).toFixed(2)) : 0,
      avg_loss_pct: stats.avg_loss_pct ? parseFloat(parseFloat(stats.avg_loss_pct).toFixed(2)) : 0,
      net_profit_loss: parseFloat(netProfitLoss.toFixed(2))
    };
  } finally {
    client.release();
  }
}

module.exports = {
  detectRapidSignal,
  updateAllRapidSignals,
  getActiveRapidSignals,
  calculateRapidSignalSuccessRate,
  checkRapidSignalStatus
};
