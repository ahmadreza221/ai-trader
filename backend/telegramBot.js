const TelegramBot = require('node-telegram-bot-api');

const token = process.env.TELEGRAM_BOT_TOKEN;
const bot = new TelegramBot(token, { polling: false });

const CHANNEL_ID = '-1003154296876'; // Your channel ID
const OWNER_ID = process.env.TELEGRAM_OWNER_ID;

function sendTelegramMessage(chatId, message) {
  bot.sendMessage(chatId, message)
    .then(() => {
      console.log('Telegram message sent successfully');
    })
    .catch((error) => {
      console.error('Error sending Telegram message:', error);
    });
}

async function sendSignalToChannel(signal) {
  const emoji = signal.decision === 'خرید' ? '🟢📈' : '🔴📉';
  
  // Get success rate statistics
  const { calculateSuccessRate } = require('./analysisService');
  const stats = await calculateSuccessRate();

  const successText = stats.total > 0 ? 
    `📈 نرخ موفقیت: ${stats.success_rate}% (${stats.profits} سود، ${stats.losses} ضرر از ${stats.total} سیگنال)` :
    `📈 نرخ موفقیت: -- (اولین سیگنال)`;

  const profitText = stats.net_profit_loss !== undefined ? 
    `💵 سود خالص: ${stats.net_profit_loss > 0 ? '+' : ''}${stats.net_profit_loss} دلار` : '';

  const message = `
${emoji} سیگنال معاملاتی #${signal.signal_number} ${emoji}

💰 تصمیم: ${signal.decision}
🎯 قیمت ورود: ${parseFloat(signal.entry_price).toFixed(2)}
🛑 حد ضرر: ${parseFloat(signal.stop_loss).toFixed(2)}
🏆 هدف سود: ${parseFloat(signal.take_profit).toFixed(2)}
⏰ بازه زمانی: ${signal.time_horizon}
📊 اطمینان: ${signal.confidence_pct}%
💡 تحلیل: ${signal.reasoning}

⚡ اهرم: 100x
${successText}
${profitText ? profitText + '\n' : ''}📅 زمان: ${new Date().toLocaleString('fa-IR')}

🔄 وضعیت: در حال بررسی...
  `;

  try {
    const sentMessage = await bot.sendMessage(CHANNEL_ID, message);
    
    // Update signal with message ID for future editing
    const pool = require('./db');
    const client = await pool.connect();
    try {
      await client.query(
        'UPDATE trading_signals SET telegram_message_id = $1 WHERE id = $2',
        [sentMessage.message_id, signal.id]
      );
    } finally {
      client.release();
    }
    
    console.log('Signal sent to channel successfully');
    return sentMessage;
  } catch (error) {
    console.error('Error sending signal to channel:', error);
    return null;
  }
}

async function updateSignalMessage(signal) {
  if (!signal.telegram_message_id) return;
  
  const emoji = signal.decision === 'خرید' ? '🟢📈' : '🔴📉';
  let statusEmoji = '';
  let statusText = '';
  let profitLossText = '';
  
  switch (signal.status) {
    case 'profit':
      statusEmoji = '✅💰';
      statusText = 'سود';
      profitLossText = `\n💵 سود: ${parseFloat(signal.profit_loss_amount).toFixed(2)} دلار (${parseFloat(signal.profit_loss_pct).toFixed(2)}%)`;
      break;
    case 'loss':
      statusEmoji = '❌💸';
      statusText = 'ضرر';
      profitLossText = `\n💸 ضرر: ${parseFloat(signal.profit_loss_amount).toFixed(2)} دلار (${parseFloat(signal.profit_loss_pct).toFixed(2)}%)`;
      break;
    case 'expired':
      statusEmoji = '⏰❓';
      statusText = 'نامشخص (منقضی شده)';
      break;
    case 'reviewing':
      statusEmoji = '🔄📊';
      statusText = 'در حال بررسی';
      break;
    default:
      statusEmoji = '🔄';
      statusText = 'فعال';
  }

  const message = `
${emoji} سیگنال معاملاتی #${signal.signal_number} ${emoji}

💰 تصمیم: ${signal.decision}
🎯 قیمت ورود: ${parseFloat(signal.entry_price).toFixed(2)}
🛑 حد ضرر: ${parseFloat(signal.stop_loss).toFixed(2)}
🏆 هدف سود: ${parseFloat(signal.take_profit).toFixed(2)}
⏰ بازه زمانی: ${signal.time_horizon}
📊 اطمینان: ${signal.confidence_pct}%
💡 تحلیل: ${signal.reasoning}

⚡ اهرم: 100x
📅 زمان: ${new Date(signal.created_at).toLocaleString('fa-IR')}

${statusEmoji} وضعیت: ${statusText}${profitLossText}
  `;

  try {
    await bot.editMessageText(message, {
      chat_id: CHANNEL_ID,
      message_id: signal.telegram_message_id
    });
    console.log(`Signal #${signal.signal_number} updated successfully`);
  } catch (error) {
    console.error('Error updating signal message:', error);
  }
}

function sendHeartbeat() {
  sendTelegramMessage(OWNER_ID, '✅ سیستم فعال است و در حال ذخیره کندل‌ها هستم.');
}

async function sendRapidSignalToChannel(signal) {
  const emoji = signal.decision === 'خرید' ? '🟢📈' : '🔴📉';
  const alertEmoji = '🚨⚡';
  
  // Get success rate statistics for rapid signals
  const { calculateRapidSignalSuccessRate } = require('./rapidSignalService');
  let stats = { total: 0, profits: 0, losses: 0, success_rate: 0, net_profit_loss: 0 };
  try {
    stats = await calculateRapidSignalSuccessRate();
  } catch (error) {
    console.log('Could not get rapid signal stats, using defaults');
  }

  const successText = stats.total > 0 ? 
    `📈 نرخ موفقیت سیگنال‌های سریع: ${stats.success_rate}% (${stats.profits} سود، ${stats.losses} ضرر از ${stats.total} سیگنال)` :
    `📈 نرخ موفقیت سیگنال‌های سریع: -- (اولین سیگنال)`;

  const profitText = stats.net_profit_loss !== undefined ? 
    `💵 سود خالص: ${stats.net_profit_loss > 0 ? '+' : ''}${stats.net_profit_loss} دلار` : '';

  const message = `
${alertEmoji} سیگنال سریع #${signal.signal_number} ${alertEmoji}
${emoji} شرایط ویژه شناسایی شد! ${emoji}

💰 تصمیم: ${signal.decision}
🎯 قیمت ورود: ${parseFloat(signal.entry_price).toFixed(2)}
🛑 حد ضرر: ${parseFloat(signal.stop_loss).toFixed(2)}
🏆 هدف سود: ${parseFloat(signal.take_profit).toFixed(2)}
📊 اطمینان: ${signal.confidence_pct}%
💡 دلیل: ${signal.reasoning}

🔍 شرایط تریگر:
${signal.trigger_reason}

⚡ اهرم: 100x
📈 ریسک: ${signal.risk_level === 'high' ? 'بالا' : signal.risk_level === 'medium' ? 'متوسط' : 'پایین'}
${successText}
${profitText ? profitText + '\n' : ''}📅 زمان: ${new Date().toLocaleString('fa-IR')}

🔄 وضعیت: در حال بررسی...
  `;

  try {
    const sentMessage = await bot.sendMessage(CHANNEL_ID, message);
    
    // Update signal with message ID for future editing
    const pool = require('./db');
    const client = await pool.connect();
    try {
      await client.query(
        'UPDATE rapid_signals SET telegram_message_id = $1 WHERE id = $2',
        [sentMessage.message_id, signal.id]
      );
    } finally {
      client.release();
    }
    
    console.log('Rapid signal sent to channel successfully');
    return sentMessage;
  } catch (error) {
    console.error('Error sending rapid signal to channel:', error);
    return null;
  }
}

async function updateRapidSignalMessage(signal) {
  if (!signal.telegram_message_id) return;
  
  const emoji = signal.decision === 'خرید' ? '🟢📈' : '🔴📉';
  const alertEmoji = '🚨⚡';
  let statusEmoji = '';
  let statusText = '';
  let profitLossText = '';
  
  switch (signal.status) {
    case 'profit':
      statusEmoji = '✅💰';
      statusText = 'سود';
      profitLossText = `\n💵 سود: ${parseFloat(signal.profit_loss_amount).toFixed(2)} دلار (${parseFloat(signal.profit_loss_pct).toFixed(2)}%)`;
      break;
    case 'loss':
      statusEmoji = '❌💸';
      statusText = 'ضرر';
      profitLossText = `\n💸 ضرر: ${parseFloat(signal.profit_loss_amount).toFixed(2)} دلار (${parseFloat(signal.profit_loss_pct).toFixed(2)}%)`;
      break;
    default:
      statusEmoji = '🔄';
      statusText = 'فعال';
  }

  const message = `
${alertEmoji} سیگنال سریع #${signal.signal_number} ${alertEmoji}
${emoji} شرایط ویژه شناسایی شد! ${emoji}

💰 تصمیم: ${signal.decision}
🎯 قیمت ورود: ${parseFloat(signal.entry_price).toFixed(2)}
🛑 حد ضرر: ${parseFloat(signal.stop_loss).toFixed(2)}
🏆 هدف سود: ${parseFloat(signal.take_profit).toFixed(2)}
📊 اطمینان: ${signal.confidence_pct}%
💡 دلیل: ${signal.reasoning}

🔍 شرایط تریگر:
${signal.trigger_reason}

⚡ اهرم: 100x
📅 زمان: ${new Date(signal.signal_time).toLocaleString('fa-IR')}

${statusEmoji} وضعیت: ${statusText}${profitLossText}
  `;

  try {
    await bot.editMessageText(message, {
      chat_id: CHANNEL_ID,
      message_id: signal.telegram_message_id
    });
    console.log(`Rapid signal #${signal.signal_number} updated successfully`);
  } catch (error) {
    console.error('Error updating rapid signal message:', error);
  }
}

module.exports = { 
  sendTelegramMessage, 
  sendSignalToChannel, 
  updateSignalMessage,
  sendHeartbeat,
  sendRapidSignalToChannel,
  updateRapidSignalMessage
};
