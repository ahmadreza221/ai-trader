const TelegramBot = require('node-telegram-bot-api');

const token = process.env.TELEGRAM_BOT_TOKEN;
const bot = new TelegramBot(token, { polling: true });

function sendTelegramMessage(chatId, message) {
  bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
}

bot.on('message', (msg) => {
  const chatId = msg.chat.id;
  if (chatId.toString() !== process.env.TELEGRAM_OWNER_ID) {
    bot.sendMessage(chatId, 'You are not authorized to use this bot.');
    return;
  }
  bot.sendMessage(chatId, 'Welcome to the Trading AI Bot!');
});

module.exports = { sendTelegramMessage };
