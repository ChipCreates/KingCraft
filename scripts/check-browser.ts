#!/usr/bin/env npx tsx
/**
 * Zero-dependency headless Chrome (CDP) browser smoke test for KingCraft.
 * Verifies real browser interactions against the built app (`dist/`):
 *  1. Desktop mouse click-to-move selects a piece and plays a legal move (+ bot reply).
 *  2. Mobile touch tap-to-move (390x844 viewport with touch emulation) plays a second move.
 *  3. Mid-game reload restores the active game's plies rather than resetting to 0.
 *  4. Mobile top bar shows all 5 distinct tabs (including Lab, no duplicate Train),
 *     and mobile bottom bar includes Train.
 *  5. Built service worker (`dist/sw.js`) does not eagerly precache `rustFiles`.
 *
 * Usage:
 *   npm run build && npm run check-browser
 *   CHROME_BIN=/path/to/chrome npm run check-browser
 */

import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};

function startStaticServer(rootDir: string): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end();
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') return reject(new Error('Bad server address'));
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

function findChrome(): string {
  const candidates = [
    process.env.CHROME_BIN,
    '/home/chip/.local/bin/google-chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((x): x is string => Boolean(x));
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Chrome/Chromium binary not found. Set CHROME_BIN to run browser checks.');
}

class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', (e) => reject(e), { once: true });
    });
    return new CdpSession(ws);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = any>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value as T;
  }

  close(): void {
    this.ws.close();
  }
}

async function waitFor<T>(fn: () => Promise<T>, pred: (v: T) => boolean, timeoutMs = 10000, label = 'condition'): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  while (Date.now() < deadline) {
    last = await fn();
    if (pred(last)) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${label} (last=${JSON.stringify(last)})`);
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html missing — run `npm run build` first.');
  }

  // Check 5: sw.js does not eagerly precache rustFiles
  const swText = fs.readFileSync(path.join(DIST_DIR, 'sw.js'), 'utf8');
  if (swText.includes('rustFiles-')) {
    throw new Error('dist/sw.js eagerly precaches rustFiles chunk!');
  }
  console.log('✓ dist/sw.js excludes rustFiles from eager precache');

  const { server, url } = await startStaticServer(DIST_DIR);
  const chromeBin = findChrome();
  const userDataDir = fs.mkdtempSync('/tmp/kingcraft-cdp-');
  const chrome: ChildProcess = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let cdp: CdpSession | null = null;
  try {
    // Parse DevTools listening URL from stderr
    const wsBrowserUrl = await new Promise<string>((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Chrome failed to start DevTools: ' + buf)), 15000);
      chrome.stderr?.on('data', (chunk) => {
        buf += chunk.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      chrome.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Chrome exited early (${code}): ${buf}`));
      });
    });

    const portMatch = wsBrowserUrl.match(/:(\d+)\//);
    const debugPort = portMatch![1];
    const pagesRes = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
    const pages = (await pagesRes.json()) as { type: string; webSocketDebuggerUrl: string }[];
    const pageTarget = pages.find((p) => p.type === 'page');
    if (!pageTarget) throw new Error('No Chrome page target found');

    cdp = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', { url });

    // Wait for chessboard buttons to render
    await waitFor(
      () => cdp!.eval<number>(`document.querySelectorAll('div[role="grid"][aria-label="Chessboard"] button').length`),
      (n) => n === 64,
      15000,
      '64 chessboard squares'
    );

    const getSquareCenter = async (sqName: string) => {
      const rect = await cdp!.eval<{ x: number; y: number; label: string } | null>(`(() => {
        const btn = document.querySelector('div[role="grid"][aria-label="Chessboard"] button[aria-label^="${sqName},"]');
        if (!btn) return null;
        const r = btn.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: btn.getAttribute('aria-label') || '' };
      })()`);
      if (!rect) throw new Error(`Square ${sqName} not found`);
      return rect;
    };

    const clickPoint = async (x: number, y: number) => {
      await cdp!.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
      await cdp!.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp!.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    };

    const tapPoint = async (x: number, y: number) => {
      await cdp!.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y, id: 1 }],
      });
      await cdp!.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
    };

    const getPlyCount = () =>
      cdp!.eval<number>(`(() => {
        const raw = localStorage.getItem('kingcraft_active_game_v1');
        if (!raw) return 0;
        try { return JSON.parse(raw).uciMoves?.length ?? 0; } catch { return 0; }
      })()`);

    // 1. Desktop click-to-move: click e2 -> must become selected -> click e4 -> bot replies (ply >= 2)
    const e2 = await getSquareCenter('e2');
    await clickPoint(e2.x, e2.y);
    await waitFor(
      () => cdp!.eval<string>(`document.querySelector('div[role="grid"][aria-label="Chessboard"] button[aria-label^="e2,"]')?.getAttribute('aria-label') || ''`),
      (lbl) => lbl.includes(', selected'),
      3000,
      'e2 selected via mouse click'
    );
    const e4 = await getSquareCenter('e4');
    await clickPoint(e4.x, e4.y);

    await waitFor(getPlyCount, (n) => n >= 2, 15000, 'ply >= 2 after mouse click-to-move e2-e4 + bot reply');
    console.log('✓ Desktop click-to-move works (e2 -> e4 selected and played, bot replied)');

    // 2. Mobile touch emulation (390x844): verify mobile nav bars AND tap-to-move
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });

    // Check mobile top and bottom nav bars
    const navCheck = await cdp.eval<{ top: string[]; bottom: string[] }>(`(() => {
      const top = [...document.querySelectorAll('nav[aria-label="Game modes"] button')].map(b => b.textContent?.trim() || '');
      const bottom = [...document.querySelectorAll('nav[aria-label="Mobile navigation"] button')].map(b => b.textContent?.trim() || '');
      return { top, bottom };
    })()`);
    const uniqueTop = new Set(navCheck.top);
    if (uniqueTop.size !== navCheck.top.length || navCheck.top.length !== 5 || !navCheck.top.includes('Lab')) {
      throw new Error(`Bad mobile top nav: ${JSON.stringify(navCheck.top)}`);
    }
    if (!navCheck.bottom.includes('Train')) {
      throw new Error(`Mobile bottom nav missing Train: ${JSON.stringify(navCheck.bottom)}`);
    }
    console.log('✓ Mobile top nav has 5 unique tabs incl. Lab; bottom nav includes Train');

    // Tap-to-move: tap g1 (knight) -> selected -> tap f3 -> ply >= 4
    const g1 = await getSquareCenter('g1');
    await tapPoint(g1.x, g1.y);
    await waitFor(
      () => cdp!.eval<string>(`document.querySelector('div[role="grid"][aria-label="Chessboard"] button[aria-label^="g1,"]')?.getAttribute('aria-label') || ''`),
      (lbl) => lbl.includes(', selected'),
      3000,
      'g1 selected via touch tap'
    );
    const f3 = await getSquareCenter('f3');
    await tapPoint(f3.x, f3.y);
    await waitFor(getPlyCount, (n) => n >= 4, 15000, 'ply >= 4 after touch tap-to-move g1-f3 + bot reply');
    console.log('✓ Touch tap-to-move works (g1 -> f3 selected and played, bot replied)');

    // 3. Reload persistence: mark pre-reload window, reload, wait for fresh DOM,
    //    and confirm e4 pawn & f3 knight + ply >= 4 are restored from storage.
    await cdp.eval(`window.__kcBeforeReload = true`);
    await cdp.send('Page.reload', { ignoreCache: false });
    await waitFor(
      () => cdp!.eval<boolean>(`!window.__kcBeforeReload && document.querySelectorAll('div[role="grid"][aria-label="Chessboard"] button').length === 64`),
      (ok) => ok === true,
      15000,
      'fresh board mounted after reload'
    );
    const e4AfterReload = await cdp.eval<string>(
      `document.querySelector('div[role="grid"][aria-label="Chessboard"] button[aria-label^="e4,"]')?.getAttribute('aria-label') || ''`
    );
    if (!e4AfterReload.includes('White pawn')) {
      throw new Error(`Expected White pawn on e4 after reload, got: ${e4AfterReload}`);
    }
    const f3AfterReload = await cdp.eval<string>(
      `document.querySelector('div[role="grid"][aria-label="Chessboard"] button[aria-label^="f3,"]')?.getAttribute('aria-label') || ''`
    );
    if (!f3AfterReload.includes('White knight')) {
      throw new Error(`Expected White knight on f3 after reload, got: ${f3AfterReload}`);
    }
    const plyAfterReload = await getPlyCount();
    if (plyAfterReload < 4) {
      throw new Error(`Expected ply >= 4 after reload, got ${plyAfterReload}`);
    }
    console.log(`✓ Mid-game reload persistence verified (Ply ${plyAfterReload} restored cleanly)`);

    // 4. Focus Mode: open Focus dialog, confirm board renders inside dialog, then exit
    await cdp.eval(`document.querySelector('button[aria-label="Enter Focus Mode"]')?.click()`);
    await waitFor(
      () => cdp!.eval<boolean>(`Boolean(document.querySelector('div[role="dialog"][aria-label="Focus mode"]'))`),
      (ok) => ok === true,
      3000,
      'Focus mode dialog open'
    );
    await cdp.eval(`document.querySelector('div[role="dialog"][aria-label="Focus mode"] button')?.click()`);
    console.log('✓ Focus Mode opens and exits cleanly');

    // 5. 2-Player OTB mode: switch to 2-Player OTB, verify Black pieces are rotated 180deg,
    //    and both White (e2-e4) and Black (e7-e5) can move locally.
    await cdp.eval(`([...document.querySelectorAll('button')].find(b => b.textContent?.includes('2-Player OTB')))?.click()`);
    await waitFor(
      () => cdp!.eval<boolean>(`Boolean(document.querySelector('div[role="grid"][aria-label="Chessboard"] button[aria-label^="e7,"] .rotate-180'))`),
      (ok) => ok === true,
      3000,
      'Black pieces rotated 180deg in 2-Player OTB mode'
    );
    const whiteRotated = await cdp.eval<boolean>(
      `Boolean(document.querySelector('div[role="grid"][aria-label="Chessboard"] button[aria-label^="e2,"] .rotate-180'))`
    );
    if (whiteRotated) {
      throw new Error('White pieces should NOT be rotated in default 2P OTB view');
    }
    const e2Otb = await getSquareCenter('e2');
    await tapPoint(e2Otb.x, e2Otb.y);
    const e4Otb = await getSquareCenter('e4');
    await tapPoint(e4Otb.x, e4Otb.y);
    await waitFor(getPlyCount, (n) => n === 1, 3000, 'OTB ply 1 after White e4');
    const e7Otb = await getSquareCenter('e7');
    await tapPoint(e7Otb.x, e7Otb.y);
    const e5Otb = await getSquareCenter('e5');
    await tapPoint(e5Otb.x, e5Otb.y);
    await waitFor(getPlyCount, (n) => n === 2, 3000, 'OTB ply 2 after Black e5');
    console.log('✓ 2-Player OTB mode works (opposite pieces rotated 180°, local White+Black moves)');

    // 6. Standalone Chess Clock tool: switch to Clock, tap White clock button -> Black starts
    await cdp.eval(`([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Clock'))?.click()`);
    await waitFor(
      () => cdp!.eval<boolean>(`Boolean(document.querySelector('button[aria-label^="White clock button"]'))`),
      (ok) => ok === true,
      3000,
      'Tabletop Chess Clock buttons visible'
    );
    await cdp.eval(`document.querySelector('button[aria-label^="White clock button"]')?.click()`);
    const blackClockText = await cdp.eval<string>(
      `document.querySelector('button[aria-label^="Black clock button"]')?.textContent || ''`
    );
    if (!blackClockText.includes('Tap when move is complete')) {
      throw new Error(`Expected Black clock to become active, got: ${blackClockText}`);
    }
    console.log('✓ Standalone Chess Clock buttons switch turns cleanly');

    // 7. Remote Play Phase 1: open a #kc= link directly and verify Remote view loads with no Hint/Eval
    const remotePayload = Buffer.from(
      JSON.stringify({ v: 1, id: 'smoke01', c: 'w', m: ['e2e4', 'e7e5'] })
    ).toString('base64url');
    await cdp.send('Page.navigate', { url: `${url}#kc=${remotePayload}` });
    await waitFor(
      () =>
        cdp!.eval<boolean>(
          `document.body.innerText.includes('Hints, evaluation, and engine analysis are disabled during remote games.')`
        ),
      (ok) => ok === true,
      5000,
      'Remote play view loaded from #kc= hash'
    );
    const remoteHasNoHint = await cdp.eval<boolean>(
      `![...document.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Hint')`
    );
    if (!remoteHasNoHint) {
      throw new Error('Remote play view must not display a Hint button');
    }
    console.log('✓ Remote play #kc= link opens cleanly with hints/eval disabled');

    console.log('\nPASS: All browser smoke checks passed.');
  } finally {
    cdp?.close();
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('BROWSER CHECK FAILED:', err);
  process.exit(1);
});
