-- Create candlestick data table
CREATE TABLE candlestick_data (
    id SERIAL PRIMARY KEY,
    symbol VARCHAR(20) NOT NULL,
    timeframe VARCHAR(10) NOT NULL,
    open_time BIGINT NOT NULL,
    open_price NUMERIC(20, 8) NOT NULL,
    high_price NUMERIC(20, 8) NOT NULL,
    low_price NUMERIC(20, 8) NOT NULL,
    close_price NUMERIC(20, 8) NOT NULL,
    volume NUMERIC(20, 8) NOT NULL,
    source VARCHAR(20) NOT NULL, -- e.g., 'bybit', 'gemini'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (symbol, open_time, source)
);

-- Create trading signals table
CREATE TABLE trading_signals (
    id SERIAL PRIMARY KEY,
    signal_number INTEGER NOT NULL,
    decision VARCHAR(10) NOT NULL, -- 'BUY' or 'SELL'
    entry_price NUMERIC(20, 8) NOT NULL,
    stop_loss NUMERIC(20, 8) NOT NULL,
    take_profit NUMERIC(20, 8) NOT NULL,
    time_horizon VARCHAR(50),
    confidence_pct NUMERIC(5, 2),
    reasoning TEXT,
    status VARCHAR(20) DEFAULT 'active', -- active, profit, loss, expired, reviewing
    result_price NUMERIC(20, 8),
    profit_loss_amount NUMERIC(20, 8),
    profit_loss_pct NUMERIC(10, 4),
    telegram_message_id INTEGER,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Create volume data table for buy/sell volumes
CREATE TABLE volume_data (
    id SERIAL PRIMARY KEY,
    symbol VARCHAR(20) NOT NULL,
    timestamp BIGINT NOT NULL,
    buy_volume NUMERIC(20, 8) NOT NULL,
    sell_volume NUMERIC(20, 8) NOT NULL,
    source VARCHAR(20) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (symbol, timestamp, source)
);

-- Create an index on open_time for faster queries
CREATE INDEX idx_candlestick_data_open_time ON candlestick_data(open_time);

