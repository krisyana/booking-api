// Desktop shell: shows the web UI served by the API, starting a local API if none is running.
const {app, BrowserWindow, shell} = require('electron');
const {spawn} = require('node:child_process');
const path = require('node:path');
const {decide, isLocal} = require('./policy');

// Must match the API's PUBLIC_BASE_URL: booking tokens are stored per origin.
const APP_URL = process.env.BOOKING_URL || 'http://127.0.0.1:8000';

let backend = null;
let backendLog = '';

async function isUp() {
  try {
    const res = await fetch(new URL('/ui/', APP_URL), {signal: AbortSignal.timeout(1000)});
    return res.ok;
  } catch { return false; }
}

function startBackend() {
  const {port} = new URL(APP_URL);
  backend = spawn('uv', ['run', 'uvicorn', 'app.main:app', '--port', port || '80'], {
    cwd: path.join(__dirname, '..'),
    detached: true, // own process group, so quitting also stops uvicorn under uv
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const keep = chunk => { backendLog = (backendLog + chunk).slice(-4000); process.stdout.write(chunk); };
  backend.stdout.on('data', keep);
  backend.stderr.on('data', keep);
  backend.on('error', err => { keep(String(err)); backend = null; });
  backend.on('exit', () => { backend = null; });
}

function stopBackend() {
  if (!backend) return;
  try { process.kill(-backend.pid, 'SIGTERM'); } catch { backend.kill(); }
  backend = null;
}

async function ensureApi() {
  if (await isUp()) return true;
  if (!isLocal(APP_URL)) return false;
  if (!backend) startBackend();
  for (let i = 0; i < 60 && backend; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (await isUp()) return true;
  }
  return false;
}

function statusPage(title, detail) {
  const esc = s => s.replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(
    `<meta name="color-scheme" content="light dark"><body style="font:15px system-ui;padding:32px">
     <h2>${esc(title)}</h2><pre style="white-space:pre-wrap">${esc(detail)}</pre></body>`);
}

async function load(win) {
  await win.loadURL(statusPage('Starting Booking…', ''));
  const ok = await ensureApi();
  if (win.isDestroyed()) return;
  await win.loadURL(ok ? new URL('/ui/', APP_URL).href : statusPage(
    'Cannot reach the booking API',
    `Tried ${APP_URL}. Check that PostgreSQL is running and the database is migrated ` +
    `(see README), then reopen this window.\n\n${backendLog}`));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 900, height: 760, minWidth: 380, minHeight: 500, title: 'Booking',
    webPreferences: {contextIsolation: true, sandbox: true, nodeIntegration: false},
  });
  const guard = (event, url) => {
    const verdict = decide(url, APP_URL);
    if (verdict === 'allow') return;
    event.preventDefault();
    if (verdict === 'external') shell.openExternal(url);
  };
  win.webContents.on('will-navigate', guard);
  win.webContents.on('will-redirect', guard);
  win.webContents.setWindowOpenHandler(({url}) => {
    if (decide(url, APP_URL) === 'external') shell.openExternal(url);
    return {action: 'deny'};
  });
  load(win).catch(err => console.error(err));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', stopBackend);
  process.on('SIGTERM', () => app.quit());
}
