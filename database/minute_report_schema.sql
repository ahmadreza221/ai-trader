-- جدول گزارش دقیقه‌ای کامل با تمام داده‌های مالی
CREATE TABLE IF NOT EXISTS minute_financial_report (
    id SERIAL PRIMARY KEY,
    symbol VARCHAR(20) NOT NULL,
    minute_timestamp BIGINT NOT NULL,
    report_time TIMESTAMP WITH TIME ZONE NOT NULL,
    
    -- اطلاعات معاملات
    total_trades INTEGER NOT NULL DEFAULT 0,
    total_volume NUMERIC(20, 8) NOT NULL DEFAULT 0,
    average_price NUMERIC(20, 8) NOT NULL DEFAULT 0,
    
    -- حجم خرید/فروش
    buy_volume NUMERIC(30, 8) NOT NULL DEFAULT 0,
    sell_volume NUMERIC(30, 8) NOT NULL DEFAULT 0,
    buy_volume_pct NUMERIC(10, 4) NOT NULL DEFAULT 50.0,
    sell_volume_pct NUMERIC(10, 4) NOT NULL DEFAULT 50.0,
    
    -- اطلاعات قیمت
    open_price NUMERIC(20, 8),
    high_price NUMERIC(20, 8),
    low_price NUMERIC(20, 8),
    close_price NUMERIC(20, 8),
    
    -- V.BASE و محاسبات
    vbase_market NUMERIC(30, 8) NOT NULL DEFAULT 0, -- حجم کل بازار (24h)
    vbase_vtotal_ratio NUMERIC(20, 10) NOT NULL DEFAULT 0, -- نسبت حجم دقیقه به کل بازار
    
    -- متریک‌های تحلیلی
    market_pressure VARCHAR(20), -- 'strong_buy', 'buy', 'neutral', 'sell', 'strong_sell'
    signal_strength NUMERIC(20, 4) DEFAULT 0,
    
    -- برای تحلیل چند ارز
    correlation_score NUMERIC(10, 4), -- همبستگی با سایر ارزها
    
    broker VARCHAR(20) DEFAULT 'BYBIT',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    
    UNIQUE (symbol, minute_timestamp)
);

-- ایندکس‌ها برای جستجوی سریع
CREATE INDEX IF NOT EXISTS idx_minute_report_timestamp ON minute_financial_report(minute_timestamp);
CREATE INDEX IF NOT EXISTS idx_minute_report_symbol_time ON minute_financial_report(symbol, minute_timestamp);
CREATE INDEX IF NOT EXISTS idx_minute_report_pressure ON minute_financial_report(market_pressure);

-- جدول سیگنال‌های سریع (زمانی که شرایط خاص شناسایی شود)
CREATE TABLE IF NOT EXISTS rapid_signals (
    id SERIAL PRIMARY KEY,
    signal_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    signal_number INTEGER NOT NULL,
    
    -- ارزهای درگیر
    primary_symbol VARCHAR(20) NOT NULL,
    correlated_symbols TEXT[], -- ارزهای دیگر که همزمان شرایط داشتند
    
    -- شرایط تریگر
    trigger_reason TEXT NOT NULL,
    btc_buy_pct NUMERIC(10, 4),
    eth_buy_pct NUMERIC(10, 4),
    btc_vbase_ratio NUMERIC(10, 6),
    eth_vbase_ratio NUMERIC(10, 6),
    
    -- تصمیم
    decision VARCHAR(10) NOT NULL,
    entry_price NUMERIC(20, 8) NOT NULL,
    stop_loss NUMERIC(20, 8) NOT NULL,
    take_profit NUMERIC(20, 8) NOT NULL,
    confidence_pct NUMERIC(5, 2) NOT NULL,
    reasoning TEXT,
    
    -- وضعیت
    status VARCHAR(20) DEFAULT 'active',
    telegram_message_id INTEGER,
    
    UNIQUE (signal_number)
);

CREATE INDEX IF NOT EXISTS idx_rapid_signals_time ON rapid_signals(signal_time);
CREATE INDEX IF NOT EXISTS idx_rapid_signals_status ON rapid_signals(status);
