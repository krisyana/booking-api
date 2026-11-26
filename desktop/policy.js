// Which navigations stay inside the app window. Kept free of Electron so it can be tested.
function decide(target, appUrl) {
  let url;
  try { url = new URL(target); } catch { return 'block'; }
  if (url.origin === new URL(appUrl).origin) return 'allow';
  // A real payment provider's page opens in the user's own browser.
  return url.protocol === 'https:' ? 'external' : 'block';
}

function isLocal(appUrl) {
  return ['127.0.0.1', 'localhost'].includes(new URL(appUrl).hostname);
}

module.exports = {decide, isLocal};
