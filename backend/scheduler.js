const schedule = require('node-schedule');
const { runAnalysis } = require('./analysisService');
const { sendHeartbeat, sendSignalToChannel, updateSignalMessage, sendRapidSignalToChannel } = require('./telegramBot');
const { fetchAndStoreCandles } = require('./dataFetcher');
const { generateMinuteReport, analyzeMultiAssetCorrelation } = require('./minuteReportService');
const { detectRapidSignal, updateAllRapidSignals } = require('./rapidSignalService');

function initializeScheduler(io) {
    // Job 1: Fetch candles every minute
    schedule.scheduleJob('* * * * *', async () => {
        console.log('Fetching 1-minute candles...');
        const { storedGemini } = await fetchAndStoreCandles();
        if (storedGemini) {
            io.emit('new-candle', storedGemini);
        }
    });

    // Job 2: Generate minute reports for BTC and ETH every minute
    schedule.scheduleJob('* * * * *', async () => {
        console.log('📊 Generating minute financial reports...');
        try {
            await generateMinuteReport('BTCUSDT');
            await generateMinuteReport('ETHUSDT');
        } catch (error) {
            console.error('Error generating minute reports:', error);
        }
    });

    // Job 3: Check for rapid signal conditions every minute
    schedule.scheduleJob('* * * * *', async () => {
        console.log('🔍 Checking for rapid signal conditions...');
        try {
            const rapidSignal = await detectRapidSignal();
            
            if (rapidSignal) {
                console.log('🚀 RAPID SIGNAL DETECTED! Sending to Telegram...');
                await sendRapidSignalToChannel(rapidSignal);
                io.emit('rapid-signal', rapidSignal);
            }
            
            // بررسی و به‌روزرسانی سیگنال‌های فعال
            const updatedSignals = await updateAllRapidSignals();
            const { updateRapidSignalMessage } = require('./telegramBot');
            for (const updated of updatedSignals) {
                await updateRapidSignalMessage(updated);
                io.emit('rapid-signal-updated', updated);
            }
        } catch (error) {
            console.error('Error in rapid signal detection:', error);
        }
    });

    // Job 4: Send heartbeat to Telegram every 2 minutes
    schedule.scheduleJob('*/2 * * * *', () => {
        console.log('Sending heartbeat...');
        sendHeartbeat();
    });

    // Job 5: Run hourly analysis with signal tracking
    schedule.scheduleJob('0 * * * *', async () => {
        console.log('Running hourly analysis with signal tracking...');
        const result = await runAnalysis();
        
        if (result) {
            const { newSignal, updatedSignals } = result;
            
            // Send new signal to channel
            if (newSignal) {
                await sendSignalToChannel(newSignal);
                io.emit('new-signal', newSignal);
            }
            
            // Update existing signals
            for (const updatedSignal of updatedSignals) {
                await updateSignalMessage(updatedSignal);
                io.emit('signal-updated', updatedSignal);
            }
        }
    });

    console.log('🚀 Advanced scheduler started:');
    console.log('   - Candles: Every minute');
    console.log('   - Financial reports (BTC/ETH): Every minute');
    console.log('   - Rapid signal detection: Every minute');
    console.log('   - Heartbeat: Every 2 minutes');
    console.log('   - Hourly analysis: Every hour');
    sendHeartbeat();
}

module.exports = { initializeScheduler };
