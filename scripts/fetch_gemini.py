import os
import psycopg2
import requests
import time
from dotenv import load_dotenv

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
DATABASE_URL = os.getenv("DATABASE_URL")

def get_gemini_klines(symbol='btcusd', timeframe='1m'):
    """Fetch 1-hour candlestick data from Gemini."""
    url = f"https://api.gemini.com/v2/candles/{symbol}/{timeframe}"
    response = requests.get(url)
    response.raise_for_status()
    # Gemini API returns [time, open, high, low, close, volume]
    return response.json()

def store_data(data, symbol, timeframe, source='gemini'):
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
                symbol.upper(),
                timeframe,
                item[0] // 1000,  # Convert ms to s
                item[1],
                item[2],
                item[3],
                item[4],
                item[5],
                source
            )
        )
    
    conn.commit()
    cur.close()
    conn.close()

if __name__ == "__main__":
    klines = get_gemini_klines()
    if klines:
        store_data(klines, 'BTCUSD', '1m')
        print("Successfully fetched and stored Gemini data.")
