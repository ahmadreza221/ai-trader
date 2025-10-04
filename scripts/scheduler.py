import schedule
import time
import subprocess
import requests
import os

def send_telegram_status(message):
    """Send status message to Telegram."""
    try:
        bot_token = os.getenv("TELEGRAM_BOT_TOKEN")
        owner_id = os.getenv("TELEGRAM_OWNER_ID")
        url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
        data = {
            "chat_id": owner_id,
            "text": message
        }
        requests.post(url, data=data)
    except Exception as e:
        print(f"Failed to send Telegram message: {e}")

def run_fetch_scripts():
    """Run Bybit and Gemini data fetching scripts."""
    print("Running data fetching scripts...")
    send_telegram_status("🔄 شروع ذخیره‌سازی کندل‌های 1 دقیقه‌ای...")
    
    try:
        subprocess.run(["python", "fetch_bybit.py"], check=True)
        subprocess.run(["python", "fetch_gemini.py"], check=True)
        send_telegram_status("✅ کندل‌های جدید با موفقیت ذخیره شدند")
        print("Data fetching scripts finished successfully.")
    except subprocess.CalledProcessError as e:
        send_telegram_status(f"❌ خطا در ذخیره‌سازی کندل‌ها: {e}")
        print(f"Error running scripts: {e}")

# Schedule the job to run every 2 minutes
schedule.every(2).minutes.do(run_fetch_scripts)

if __name__ == "__main__":
    send_telegram_status("🚀 سیستم تحلیل معاملاتی راه‌اندازی شد - هر 2 دقیقه کندل‌های جدید ذخیره می‌شوند")
    
    # Run the job once immediately
    run_fetch_scripts()

    while True:
        schedule.run_pending()
        time.sleep(1)
