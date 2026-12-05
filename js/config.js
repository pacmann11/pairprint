// Settings that change between environments. Payments need botUsername + apiBase.
export const CONFIG = {
  appName: 'PairPrint',
  priceStars: 249,         // must match PRICE_STARS on the bot server (owner tests at 5 via /testapp)
  botUsername: 'PairPrintBot', // bot in @BotFather (no @)
  apiBase: 'https://pairprint-api.adsement.com', // bot server: invoices + funnel events (tools/deploy_bot.sh)
  version: '1',
};
