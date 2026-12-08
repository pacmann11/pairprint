// Settings that change between environments. Prices must match the bot server (.env).
export const CONFIG = {
  appName: 'PairPrint',
  priceStars: 99,          // Telegram: PRICE_STARS on the server (owner tests at 5 via /testapp)
  priceRub: 249,           // MAX, the own site and Telegram (tgRub), YooKassa: RUB_PRICE on the server
  tgRub: true,             // Telegram: second button «card / SBP» next to Stars (Russian interface). Server: TG_RUB=1
  priceVotes: 35,          // VK: VK_VOTES on the server (VK rule: not dearer than the ruble price elsewhere)
  botUsername: 'PairPrintBot', // bot in @BotFather (no @)
  maxBot: 'id432905356166_2_bot', // MAX bot nickname for links back into MAX (created 07.12, in moderation)
  site: 'https://pairprint.adsement.com/', // own site: pays in rubles, return address after YooKassa
  seller: 'ИП Ермолаев Дмитрий Владимирович · ИНН 432905356166 · ОГРНИП 320435000013517 · Ermolaev_bus@mail.ru', // shown where rubles are paid
  apiBase: 'https://pairprint-api.adsement.com', // bot server: invoices + funnel events (tools/deploy_bot.sh)
  version: '4', // 3 = 07.12 MAX + VK + own site (YooKassa, VK votes); 4 = 08.12 rubles in Telegram next to Stars
};
