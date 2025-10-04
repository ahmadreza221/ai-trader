# AI Trader - Advanced Trading Bot 🚀

An advanced AI-powered trading bot with real-time financial analysis, GPT-4 integration, and comprehensive market monitoring.

## 🌟 Features

### Core Trading Features
- **Real-time Data Collection**: 1-minute candlestick data from Gemini Exchange
- **GPT-4 Powered Analysis**: Advanced AI-driven trading signal generation
- **Multi-Asset Support**: BTC and ETH correlation analysis
- **Persian Language Support**: All signals and analysis in Persian
- **100x Leverage Trading**: Optimized for high-leverage trading scenarios

### Advanced Financial Analysis
- **Minute-by-minute Reports**: Comprehensive financial reports with V.BASE/V.Total ratios
- **Volume Analysis**: Real-time buy/sell volume tracking and analysis
- **Market Pressure Detection**: Automatic detection of strong buy/sell pressure
- **Rapid Signal Detection**: Instant signals when conditions meet criteria (>70% buy/sell + V.BASE ratio >1)
- **Ichimoku Cloud Integration**: Technical analysis with Ichimoku indicators

### Automation & Monitoring
- **Telegram Integration**: 
  - Public channel broadcasting (@aitrader365)
  - Real-time signal notifications
  - Heartbeat monitoring every 2 minutes
- **Signal Tracking**: Profit/loss tracking with automatic status updates
- **Real-time Dashboard**: WebSocket-powered live dashboard
- **Comprehensive Logging**: Detailed logging system for monitoring

### Technical Infrastructure
- **Docker Containerized**: Easy deployment with Docker Compose
- **PostgreSQL Database**: Robust data storage with advanced schemas
- **RESTful API**: Complete API for external integrations
- **Automated Scheduling**: Cron-based task scheduling for all operations

## 📊 System Architecture

```
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   Gemini API    │    │   PostgreSQL     │    │  Telegram Bot   │
│  (Data Source)  │◄──►│   Database       │◄──►│   (Alerts)      │
└─────────────────┘    └──────────────────┘    └─────────────────┘
         │                       │                       │
         ▼                       ▼                       ▼
┌─────────────────────────────────────────────────────────────────┐
│                    AI Trading Bot Core                          │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────┐  │
│  │   Data      │  │  Analysis   │  │     Signal Generation   │  │
│  │ Collection  │  │  Engine     │  │      (GPT-4)           │  │
│  └─────────────┘  └─────────────┘  └─────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
         │                       │                       │
         ▼                       ▼                       ▼
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│  Web Dashboard  │    │   REST API       │    │  Docker Stack   │
│  (Real-time)    │    │  (Integration)   │    │  (Deployment)   │
└─────────────────┘    └──────────────────┘    └─────────────────┘
```

## 🚀 Quick Start

### Prerequisites
- Docker and Docker Compose
- Ubuntu 24.04 LTS (recommended)
- API keys for OpenAI, Bybit (optional), and Telegram

### Installation

1. **Clone the repository**
```bash
git clone https://github.com/ahmadreza221/ai-trader.git
cd ai-trader
```

2. **Configure environment variables**
```bash
cp env.example .env
# Edit .env with your API keys
```

3. **Update docker-compose.yml**
Replace placeholder values with your actual API keys:
```yaml
environment:
  OPENAI_API_KEY: "your_openai_api_key"
  TELEGRAM_BOT_TOKEN: "your_telegram_bot_token"
  TELEGRAM_OWNER_ID: "your_telegram_owner_id"
```

4. **Deploy with Docker**
```bash
sudo docker compose up -d
```

5. **Verify deployment**
```bash
curl http://localhost:3000/health
```

## 📋 API Endpoints

- `GET /health` - System health check
- `GET /last-signal` - Get the latest trading signal
- `POST /run-analysis` - Trigger manual analysis
- `GET /stats` - System statistics
- `GET /logs` - Application logs

## 🔧 Configuration

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `DATABASE_URL` | PostgreSQL connection string | Yes |
| `OPENAI_API_KEY` | OpenAI GPT-4 API key | Yes |
| `TELEGRAM_BOT_TOKEN` | Telegram bot token | Yes |
| `TELEGRAM_OWNER_ID` | Telegram owner user ID | Yes |
| `BYBIT_API_KEY` | Bybit API key (optional) | No |
| `BYBIT_API_SECRET` | Bybit API secret (optional) | No |

### Scheduling Configuration

- **Data Collection**: Every minute
- **Financial Reports**: Every minute (BTC & ETH)
- **Rapid Signal Detection**: Every minute
- **Heartbeat**: Every 2 minutes
- **Full Analysis**: Every hour

## 📈 Trading Logic

### Signal Generation Criteria

1. **Volume Analysis**: Buy/sell volume percentage calculation
2. **Market Pressure**: Detection of strong market movements
3. **V.BASE Ratio**: Volume comparison with 24h market average
4. **Multi-Asset Correlation**: BTC and ETH trend alignment
5. **GPT-4 Analysis**: AI-powered final decision making

### Risk Management

- **100x Leverage Optimization**: Stop-loss and take-profit optimized for high leverage
- **Dynamic Risk Assessment**: Real-time risk level calculation
- **Signal Tracking**: Automatic profit/loss monitoring
- **Conservative Approach**: Realistic profit targets and risk management

## 🔍 Monitoring & Logging

### Real-time Dashboard
Access the live dashboard at `http://your-server:3000`

Features:
- Live candlestick data
- Real-time signal updates
- System statistics
- Log monitoring

### Telegram Notifications
- **Signal Alerts**: Automatic signal broadcasting to public channel
- **System Status**: Regular heartbeat messages
- **Performance Tracking**: Success rate and profit/loss updates

## 🛠️ Development

### Project Structure
```
ai-trader/
├── backend/                 # Node.js backend application
│   ├── index.js            # Main application entry point
│   ├── scheduler.js        # Task scheduling system
│   ├── analysisService.js  # GPT-4 analysis engine
│   ├── dataFetcher.js      # Data collection services
│   ├── telegramBot.js      # Telegram integration
│   └── ...
├── database/               # Database schemas and migrations
├── docker-compose.yml      # Docker deployment configuration
└── README.md              # This file
```

### Key Services

1. **Data Collection Service**: Fetches real-time market data
2. **Analysis Engine**: Processes data and generates insights
3. **Signal Generator**: Creates trading signals using AI
4. **Notification Service**: Manages Telegram communications
5. **Dashboard Service**: Provides real-time web interface

## 📊 Database Schema

### Main Tables
- `candlestick_data`: Historical price data
- `trading_signals`: Generated trading signals
- `minute_financial_report`: Detailed financial reports
- `rapid_signals`: Fast-trigger signals
- `market_analysis`: Market sentiment data

## 🔐 Security

- **API Key Protection**: Environment variable configuration
- **Database Security**: Isolated PostgreSQL container
- **Network Security**: Internal Docker networking
- **Secret Management**: No hardcoded credentials

## 📝 Logging

Comprehensive logging system with:
- **Application Logs**: All system activities
- **Error Tracking**: Detailed error information
- **Performance Metrics**: System performance data
- **Trading History**: Complete trading signal history

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## 📄 License

This project is licensed under the MIT License - see the LICENSE file for details.

## ⚠️ Disclaimer

This trading bot is for educational and research purposes. Cryptocurrency trading involves significant risk. Always do your own research and never invest more than you can afford to lose.

## 🆘 Support

For support and questions:
- Open an issue on GitHub
- Check the documentation
- Review the logs for troubleshooting

---

**Built with ❤️ using Node.js, PostgreSQL, Docker, and GPT-4**
