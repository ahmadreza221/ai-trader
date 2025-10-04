const express = require('express');
const path = require('path');
const http = require('http');
const { Server } = require("socket.io");
const fs = require('fs');
const util = require('util');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const port = process.env.PORT || 3000;
const pool = require('./db');
const { initializeScheduler } = require('./scheduler');
const { getLatestCandlesFromDB } = require('./dataFetcher'); // Import the new function
const { runAnalysis } = require('./analysisService'); // Import runAnalysis
require('./telegramBot');

// Initialize the scheduler and pass the io instance
initializeScheduler(io);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Create a write stream for logging to a file
const logFile = fs.createWriteStream(path.join(__dirname, 'app.log'), { flags: 'a' });
// Override console.log, console.error to also write to the log file
const originalConsoleLog = console.log;
const originalConsoleError = console.error;

console.log = function (msg, ...args) {
  logFile.write(`[INFO] ${new Date().toISOString()} ${util.format(msg, ...args)}\n`);
  originalConsoleLog(msg, ...args);
};

console.error = function (msg, ...args) {
  logFile.write(`[ERROR] ${new Date().toISOString()} ${util.format(msg, ...args)}\n`);
  originalConsoleError(msg, ...args);
};

io.on('connection', async (socket) => {
  console.log('A user connected to the dashboard.');

  // Send initial historical candles to the newly connected client
  const initialCandles = await getLatestCandlesFromDB(50); // Fetch last 50 candles
  initialCandles.forEach(candle => {
    socket.emit('new-candle', candle);
  });

  socket.on('disconnect', () => {
    console.log('User disconnected.');
  });
});

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'UP' });
});

app.get('/last-signal', async (req, res) => {
  const client = await pool.connect();
  try {
    const result = await client.query(
      'SELECT * FROM trading_signals ORDER BY created_at DESC LIMIT 1'
    );
    if (result.rows.length > 0) {
      res.status(200).json(result.rows[0]);
    } else {
      res.status(404).json({ message: 'No signals found' });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Internal server error' });
  } finally {
    client.release();
  }
});

app.post('/run-analysis', async (req, res) => {
    try {
        const result = await runAnalysis();
        if (result) {
            const { newSignal, updatedSignals } = result;
            
            // Send new signal to channel
            if (newSignal) {
                const { sendSignalToChannel, updateSignalMessage } = require('./telegramBot');
                await sendSignalToChannel(newSignal);
            }
            
            // Update existing signals
            if (updatedSignals && updatedSignals.length > 0) {
                const { updateSignalMessage } = require('./telegramBot');
                for (const updatedSignal of updatedSignals) {
                    await updateSignalMessage(updatedSignal);
                }
            }
            
            res.status(200).json({ message: 'Analysis complete, signal stored.', signal: result });
        } else {
            res.status(200).json({ message: 'No new data to analyze.' });
        }
    } catch (error) {
        console.error('Failed to run analysis:', error);
        res.status(500).json({ message: 'Failed to run analysis', error: error.message });
    }
});

// System stats endpoint
app.get('/stats', async (req, res) => {
    const client = await pool.connect();
    try {
        const candleResult = await client.query('SELECT COUNT(*) as count FROM candlestick_data');
        const signalResult = await client.query('SELECT decision FROM trading_signals ORDER BY created_at DESC LIMIT 1');
        const lastUpdateResult = await client.query('SELECT MAX(created_at) as last_update FROM candlestick_data');
        
        res.status(200).json({
            candleCount: parseInt(candleResult.rows[0].count),
            lastSignal: signalResult.rows[0]?.decision || null,
            lastUpdate: lastUpdateResult.rows[0]?.last_update || null
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Internal server error' });
    } finally {
        client.release();
    }
});

// Logs endpoint - Now it reads from the actual log file
app.get('/logs', async (req, res) => {
    try {
        const data = await fs.promises.readFile(path.join(__dirname, 'app.log'), 'utf8');
        const lines = data.split('\n').filter(line => line.trim() !== '');
        const formattedLogs = lines.map(line => {
            const match = line.match(/^\[(INFO|ERROR)\] (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}.\d{3}Z) (.*)$/);
            if (match) {
                return { timestamp: new Date(match[2]), level: match[1].toLowerCase(), message: match[3] };
            }
            return { timestamp: new Date(), level: 'info', message: line };
        }).slice(-100); // Only send last 100 log entries
        res.status(200).json(formattedLogs);
    } catch (error) {
        console.error('Error reading log file:', error);
        res.status(500).json({ message: 'Error reading logs.' });
    }
});

server.listen(port, () => {
  console.log(`Server is running with WebSocket on port ${port}`);
});

