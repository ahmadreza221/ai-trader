const { Pool } = require('pg');
const axios = require('axios');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Fetch Order Book data from Gemini
async function fetchOrderBookData() {
  try {
    const response = await axios.get('https://api.gemini.com/v1/book/btcusd');
    const data = response.data;
    
    const timestamp = Date.now();
    const bestBid = data.bids[0];
    const bestAsk = data.asks[0];
    
    const orderBookData = {
      symbol: 'BTCUSD',
      timestamp: Math.floor(timestamp / 1000),
      bid_price: parseFloat(bestBid.price),
      bid_quantity: parseFloat(bestBid.amount),
      ask_price: parseFloat(bestAsk.price),
      ask_quantity: parseFloat(bestAsk.amount),
      spread: parseFloat(bestAsk.price) - parseFloat(bestBid.price),
      source: 'gemini'
    };
    
    await storeOrderBookData(orderBookData);
    console.log('Order book data stored successfully');
    return orderBookData;
    
  } catch (error) {
    console.error('Error fetching order book data:', error.message);
    return null;
  }
}

// Fetch Recent Trades from Gemini
async function fetchRecentTrades() {
  try {
    const response = await axios.get('https://api.gemini.com/v1/trades/btcusd?limit_trades=50');
    const trades = response.data;
    
    const recentTrades = [];
    for (const trade of trades.slice(0, 10)) { // Last 10 trades
      const tradeData = {
        symbol: 'BTCUSD',
        timestamp: trade.timestamp,
        price: parseFloat(trade.price),
        quantity: parseFloat(trade.amount),
        side: trade.type, // 'buy' or 'sell'
        source: 'gemini'
      };
      recentTrades.push(tradeData);
    }
    
    await storeRecentTrades(recentTrades);
    console.log(`${recentTrades.length} recent trades stored successfully`);
    return recentTrades;
    
  } catch (error) {
    console.error('Error fetching recent trades:', error.message);
    return [];
  }
}

// Store Order Book data
async function storeOrderBookData(data) {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO order_book_data (symbol, timestamp, bid_price, bid_quantity, ask_price, ask_quantity, spread, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (symbol, timestamp, source) DO UPDATE SET
       bid_price = EXCLUDED.bid_price,
       bid_quantity = EXCLUDED.bid_quantity,
       ask_price = EXCLUDED.ask_price,
       ask_quantity = EXCLUDED.ask_quantity,
       spread = EXCLUDED.spread`,
      [data.symbol, data.timestamp, data.bid_price, data.bid_quantity, 
       data.ask_price, data.ask_quantity, data.spread, data.source]
    );
  } finally {
    client.release();
  }
}

// Store Recent Trades
async function storeRecentTrades(trades) {
  const client = await pool.connect();
  try {
    for (const trade of trades) {
      await client.query(
        `INSERT INTO recent_trades (symbol, timestamp, price, quantity, side, source)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING`,
        [trade.symbol, trade.timestamp, trade.price, trade.quantity, trade.side, trade.source]
      );
    }
  } finally {
    client.release();
  }
}

// Calculate Market Analysis
async function calculateMarketAnalysis() {
  const client = await pool.connect();
  try {
    const currentTime = Math.floor(Date.now() / 1000);
    const oneMinuteAgo = currentTime - 60;
    
    // Get recent trades in last minute
    const tradesResult = await client.query(
      `SELECT side, SUM(quantity * price) as volume, COUNT(*) as count
       FROM recent_trades 
       WHERE timestamp > $1 AND symbol = 'BTCUSD'
       GROUP BY side`,
      [oneMinuteAgo]
    );
    
    let buyVolume = 0, sellVolume = 0;
    tradesResult.rows.forEach(row => {
      if (row.side === 'buy') buyVolume = parseFloat(row.volume);
      if (row.side === 'sell') sellVolume = parseFloat(row.volume);
    });
    
    // Get 24h volume from candlestick data
    const volume24hResult = await client.query(
      `SELECT SUM(volume) as total_volume
       FROM candlestick_data 
       WHERE open_time > $1 AND symbol = 'BTCUSD'`,
      [currentTime - 86400] // 24 hours ago
    );
    
    const volume24h = parseFloat(volume24hResult.rows[0]?.total_volume || 0);
    const totalVolume1min = buyVolume + sellVolume;
    
    // Calculate ratios and strength
    const buyRatio = totalVolume1min > 0 ? (buyVolume / totalVolume1min) * 100 : 50;
    const sellRatio = 100 - buyRatio;
    const marketStrength = volume24h > 0 ? (totalVolume1min / volume24h) * 100 : 0;
    
    // Get price momentum (last 5 minutes)
    const priceResult = await client.query(
      `SELECT close_price, open_time
       FROM candlestick_data 
       WHERE open_time > $1 AND symbol = 'BTCUSD'
       ORDER BY open_time DESC LIMIT 5`,
      [currentTime - 300] // 5 minutes ago
    );
    
    let priceMomentum = 0;
    if (priceResult.rows.length >= 2) {
      const latestPrice = parseFloat(priceResult.rows[0].close_price);
      const earlierPrice = parseFloat(priceResult.rows[priceResult.rows.length - 1].close_price);
      priceMomentum = ((latestPrice - earlierPrice) / earlierPrice) * 100;
    }
    
    // Get order book imbalance
    const orderBookResult = await client.query(
      `SELECT bid_quantity, ask_quantity
       FROM order_book_data 
       WHERE symbol = 'BTCUSD'
       ORDER BY timestamp DESC LIMIT 1`
    );
    
    let orderBookImbalance = 0;
    if (orderBookResult.rows.length > 0) {
      const bidQty = parseFloat(orderBookResult.rows[0].bid_quantity);
      const askQty = parseFloat(orderBookResult.rows[0].ask_quantity);
      const totalQty = bidQty + askQty;
      orderBookImbalance = totalQty > 0 ? ((bidQty - askQty) / totalQty) * 100 : 0;
    }
    
    const analysisData = {
      symbol: 'BTCUSD',
      timestamp: currentTime,
      buy_volume_1min: buyVolume,
      sell_volume_1min: sellVolume,
      buy_sell_ratio: buyRatio,
      volume_24h: volume24h,
      market_strength: marketStrength,
      price_momentum: priceMomentum,
      order_book_imbalance: orderBookImbalance,
      source: 'calculated'
    };
    
    await storeMarketAnalysis(analysisData);
    console.log('Market analysis calculated and stored');
    return analysisData;
    
  } finally {
    client.release();
  }
}

// Store Market Analysis
async function storeMarketAnalysis(data) {
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO market_analysis (symbol, timestamp, buy_volume_1min, sell_volume_1min, 
       buy_sell_ratio, volume_24h, market_strength, price_momentum, order_book_imbalance, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (symbol, timestamp, source) DO UPDATE SET
       buy_volume_1min = EXCLUDED.buy_volume_1min,
       sell_volume_1min = EXCLUDED.sell_volume_1min,
       buy_sell_ratio = EXCLUDED.buy_sell_ratio,
       volume_24h = EXCLUDED.volume_24h,
       market_strength = EXCLUDED.market_strength,
       price_momentum = EXCLUDED.price_momentum,
       order_book_imbalance = EXCLUDED.order_book_imbalance`,
      [data.symbol, data.timestamp, data.buy_volume_1min, data.sell_volume_1min,
       data.buy_sell_ratio, data.volume_24h, data.market_strength, 
       data.price_momentum, data.order_book_imbalance, data.source]
    );
  } finally {
    client.release();
  }
}

// Get latest market analysis
async function getLatestMarketAnalysis() {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT * FROM market_analysis 
       WHERE symbol = 'BTCUSD' 
       ORDER BY timestamp DESC LIMIT 1`
    );
    return result.rows[0] || null;
  } finally {
    client.release();
  }
}

// Comprehensive market data collection
async function collectMarketData() {
  console.log('Collecting comprehensive market data...');
  
  try {
    // Collect all data in parallel
    const [orderBook, trades] = await Promise.all([
      fetchOrderBookData(),
      fetchRecentTrades()
    ]);
    
    // Calculate analysis after data collection
    const analysis = await calculateMarketAnalysis();
    
    return {
      orderBook,
      trades,
      analysis
    };
  } catch (error) {
    console.error('Error collecting market data:', error);
    return null;
  }
}

module.exports = {
  fetchOrderBookData,
  fetchRecentTrades,
  calculateMarketAnalysis,
  getLatestMarketAnalysis,
  collectMarketData,
  storeOrderBookData,
  storeRecentTrades,
  storeMarketAnalysis
};
