#!/usr/bin/env node
/**
 * Renders the built engine in headless Chrome and saves a contact sheet, so
 * changes can be checked by eye without a phone.
 *
 *   node avatar-engine/scripts/shoot.js out.png '[{"js":"avatar.motion.yaw=1","steps":60}]' [width] [height]
 *
 * Each shot runs `js`, advances the simulation by `steps` 60ths of a second,
 * then captures the canvas.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const [, , out, shotsArg, w = '420', h = '760'] = process.argv;
const shots = JSON.parse(fs.existsSync(shotsArg) ? fs.readFileSync(shotsArg, 'utf8') : shotsArg);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const engine = path.join(__dirname, '../../assets/avatar/engine.html');

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'avatar-shoot-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--allow-file-access-from-files', '--ignore-gpu-blocklist', '--enable-webgl', `--window-size=${w},${h}`, 'about:blank',
  ]);
  const ws = await new Promise((res, rej) => {
    let log = '';
    chrome.stderr.on('data', (d) => {
      log += d;
      const m = log.match(/ws:\/\/\S+/);
      if (m) res(m[0]);
    });
    chrome.on('exit', () => rej(new Error(log)));
    setTimeout(() => rej(new Error(`Chrome did not start\n${log}`)), 20000);
  });
  const port = new URL(ws).port;
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const sock = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (sock.onopen = r));
  let id = 0;
  const waiting = new Map();
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) waiting.get(m.id)?.(m);
    else if (m.method === 'Runtime.exceptionThrown') console.error('PAGE ERROR', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled') console.log('page:', ...m.params.args.map((a) => a.value ?? a.description));
  };
  const send = (method, params = {}) => new Promise((r) => {
    waiting.set(++id, r);
    sock.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return r.result.result.value;
  };
  try {
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1.5, mobile: false });
    await send('Page.navigate', { url: `file://${engine}` });
    for (let i = 0; i < 100; i++) {
      if (await run('!!window.avatar').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await run('window.hold = true; window.sheet = []');
    // ./name.png inside a shot is replaced by that file as a data URI.
    const embed = (js) => js.replace(/file:([^'"`]+\.(png|jpg))/g, (_, f, t) => `data:image/${t === 'jpg' ? 'jpeg' : t};base64,${fs.readFileSync(f).toString('base64')}`);
    for (const s of shots) {
      const info = await run(`(async()=>{ const r = await (async()=>{ ${embed(s.js || '')} })(); const t0=performance.now(); for(let i=0;i<${s.steps ?? 30};i++) avatar.tick(1/60);
        const ms=(performance.now()-t0)/${s.steps ?? 30};
        const c=document.createElement('canvas'); c.width=avatar.canvas.width; c.height=avatar.canvas.height; const g=c.getContext('2d'); g.fillStyle='#F4F1EC'; g.fillRect(0,0,c.width,c.height); g.drawImage(avatar.canvas,0,0); sheet.push(c);
        return (r===undefined?'':JSON.stringify(r)+' ')+ms.toFixed(2)+' ms/frame'; })()`);
      console.log(info);
    }
    const cols = Math.min(shots.length, Number(process.env.COLS) || 5);
    const data = await run(`(()=>{ const W=sheet[0].width,H=sheet[0].height,n=sheet.length,C=${cols}; const c=document.createElement('canvas'); c.width=W*C; c.height=H*Math.ceil(n/C); const g=c.getContext('2d'); sheet.forEach((s,i)=>g.drawImage(s,(i%C)*W,Math.floor(i/C)*H)); return c.toDataURL('image/png').split(',')[1]; })()`);
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    console.log('saved', out);
  } finally {
    sock.close();
    chrome.kill();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
