import os
import psycopg2
import requests
from dotenv import load_dotenv

load_dotenv()

BYBIT_API_KEY = os.getenv("BYBIT_API_KEY")
BYBIT_API_SECRET = os.getenv("BYBIT_API_SECRET")
DATABASE_URL = os.getenv("DATABASE_URL")

def get_bybit_klines(symbol='BTCUSDT', interval='1'):
    """Fetch 1-hour candlestick data from Bybit."""
    url = f"https://api.bybit.com/v2/public/kline/list?symbol={symbol}&interval={interval}&limit=200"
    response = requests.get(url)
    response.raise_for_status()
    return response.json()['result']

def store_data(data, source='bybit'):
    """Store candlestick data in the PostgreSQL database."""
    conn = psycopg2.connect(DATABASE_URL)
    cur = conn.cursor()
    
    for item in data:
        cur.execute(
            """
            INSERT INTO candlestick_data (symbol, timeframe, open_time, open_price, high_price, low_price, close_price, volume, source)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (open_time) DO NOTHING;
            """,
            (
                item['symbol'],
                item['interval'],
                item['open_time'],
                item['open'],
                item['high'],
                item['low'],
                item['close'],
                item['volume'],
                source
            )
        )
    
    conn.commit()
    cur.close()
    conn.close()

if __name__ == "__main__":
    klines = get_bybit_klines()
    if klines:
        store_data(klines)
        print("Successfully fetched and stored Bybit data.")
