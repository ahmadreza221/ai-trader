const axios = require('axios');
const pool = require('./db');

async function getLatestCandlesFromDB(limit = 50) {
    const client = await pool.connect();
    try {
        const res = await client.query(
            'SELECT * FROM candlestick_data ORDER BY open_time DESC LIMIT $1',
            [limit]
        );
        return res.rows;
    } finally {
        client.release();
    }
}

/*
async function fetchBybitCandles() {
    const url = `https://api.bybit.com/v2/public/kline/list?symbol=BTCUSDT&interval=1&limit=2`;
    try {
        const response = await axios.get(url);
        const data = response.data.result;
        if (!data || data.length === 0) return null;
        
        const candle = data[0];
        return {
            symbol: candle.symbol,
            timeframe: '1m',
            open_time: candle.open_time,
            open_price: candle.open,
            high_price: candle.high,
            low_price: candle.low,
            close_price: candle.close,
            volume: candle.volume,
            source: 'bybit'
        };
    } catch (error) {
        console.error('Bybit API Error:', error.message);
        return null;
    }
}
*/

async function fetchGeminiCandles() {
    const url = `https://api.gemini.com/v2/candles/btcusd/1m`;
    try {
        const response = await axios.get(url);
        const data = response.data;
        if (!data || data.length === 0) return null;

        const candle = data[0]; // [time, open, high, low, close, volume]
        return {
            symbol: 'BTCUSD',
            timeframe: '1m',
            open_time: Math.floor(candle[0] / 1000), // Convert ms to s
            open_price: candle[1],
            high_price: candle[2],
            low_price: candle[3],
            close_price: candle[4],
            volume: candle[5],
            source: 'gemini'
        };
    } catch (error) {
        console.error('Gemini API Error:', error.message);
        return null;
    }
}

async function storeCandle(candle) {
    if (!candle) return null;
    
    const client = await pool.connect();
    try {
        const query = `
            INSERT INTO candlestick_data (symbol, timeframe, open_time, open_price, high_price, low_price, close_price, volume, source)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (symbol, open_time, source) DO NOTHING
            RETURNING *;
        `;
        const values = [
            candle.symbol, candle.timeframe, candle.open_time, candle.open_price, 
            candle.high_price, candle.low_price, candle.close_price, candle.volume, candle.source
        ];
        
        const res = await client.query(query, values);
        return res.rows.length > 0 ? res.rows[0] : null; // Return the inserted row or null if it was a conflict
    } catch (error) {
        console.error('Database Store Error:', error);
        return null;
    } finally {
        client.release();
    }
}

async function fetchAndStoreCandles() {
    // const bybitCandle = await fetchBybitCandles(); // Temporarily disabled due to 404 error
    const geminiCandle = await fetchGeminiCandles();
    
    // const storedBybit = await storeCandle(bybitCandle); // Temporarily disabled due to 404 error
    const storedGemini = await storeCandle(geminiCandle);

    return { storedGemini }; // Only return Gemini data for now
}

module.exports = { fetchAndStoreCandles, getLatestCandlesFromDB };
