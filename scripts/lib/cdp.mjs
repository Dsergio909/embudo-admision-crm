// Cliente mínimo de Chrome DevTools Protocol para Edge o Chrome sin ventana (--headless).
// Usa el WebSocket que ya trae Node 24: no hace falta Puppeteer ni Playwright.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RUTAS = [
  process.env.NAVEGADOR,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

export function buscarNavegador() {
  return RUTAS.find((r) => existsSync(r)) || null;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

export async function abrirNavegador({ puerto = 5730 } = {}) {
  const ejecutable = buscarNavegador();
  if (!ejecutable) throw new Error('No encontré Edge ni Chrome. Indique la ruta con la variable NAVEGADOR.');
  const perfil = mkdtempSync(join(tmpdir(), 'embudo-navegador-'));
  const hijo = spawn(ejecutable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--hide-scrollbars', '--force-device-scale-factor=1', '--remote-debugging-port=' + puerto, '--user-data-dir=' + perfil, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  let paginas = null;
  for (let i = 0; i < 60 && !paginas; i++) {
    try {
      const lista = await (await fetch('http://127.0.0.1:' + puerto + '/json/list')).json();
      paginas = lista.filter((p) => p.type === 'page');
      if (!paginas.length) paginas = null;
    } catch {}
    if (!paginas) await esperar(250);
  }
  if (!paginas) throw new Error('El navegador no abrió el puerto de depuración ' + puerto);
  const ws = new WebSocket(paginas[0].webSocketDebuggerUrl);
  await new Promise((ok, mal) => { ws.onopen = ok; ws.onerror = mal; });
  let id = 0;
  const pendientes = new Map();
  const oyentes = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendientes.has(d.id)) {
      const { ok, mal } = pendientes.get(d.id);
      pendientes.delete(d.id);
      if (d.error) mal(new Error(d.error.message));
      else ok(d.result);
    } else if (d.method) {
      for (const o of oyentes.slice()) o(d);
    }
  };
  const enviar = (metodo, params = {}) => new Promise((ok, mal) => {
    const n = ++id;
    pendientes.set(n, { ok, mal });
    ws.send(JSON.stringify({ id: n, method: metodo, params }));
  });
  const esperarEvento = (metodo, ms = 30000) => new Promise((ok, mal) => {
    const t = setTimeout(() => { quitar(); mal(new Error('No llegó ' + metodo)); }, ms);
    const o = (d) => { if (d.method === metodo) { clearTimeout(t); quitar(); ok(d.params); } };
    const quitar = () => { const i = oyentes.indexOf(o); if (i >= 0) oyentes.splice(i, 1); };
    oyentes.push(o);
  });
  await enviar('Page.enable');
  await enviar('Runtime.enable');
  await enviar('Network.enable');

  const pagina = {
    enviar,
    async tamano(ancho, alto, movil = false, escala = 1) {
      await enviar('Emulation.setDeviceMetricsOverride', { width: ancho, height: alto, deviceScaleFactor: escala, mobile: movil });
    },
    async ir(url) {
      const cargada = esperarEvento('Page.loadEventFired');
      await enviar('Page.navigate', { url });
      await cargada;
      await pagina.evaluar('document.fonts ? document.fonts.ready.then(() => true) : true');
    },
    async recargar() {
      const cargada = esperarEvento('Page.loadEventFired');
      await enviar('Page.reload', { ignoreCache: true });
      await cargada;
      await pagina.evaluar('document.fonts ? document.fonts.ready.then(() => true) : true');
    },
    async evaluar(expresion) {
      const r = await enviar('Runtime.evaluate', { expression: expresion, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('Error en la página: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async esperarQue(expresion, ms = 30000) {
      const limite = Date.now() + ms;
      while (Date.now() < limite) {
        if (await pagina.evaluar(expresion)) return true;
        await esperar(150);
      }
      throw new Error('Nunca se cumplió: ' + expresion);
    },
    async tecla(nombre, { shift = false } = {}) {
      const teclas = {
        Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
        Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
        Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
        ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
        ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
        Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
      };
      const t = teclas[nombre];
      const modifiers = shift ? 8 : 0;
      await enviar('Input.dispatchKeyEvent', { type: t.text ? 'keyDown' : 'rawKeyDown', modifiers, ...t });
      await enviar('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...t });
    },
    async escribir(texto) {
      await enviar('Input.insertText', { text: texto });
    },
    async clic(selector) {
      const caja = await pagina.evaluar('(() => { const e = document.querySelector(' + JSON.stringify(selector) + '); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()');
      if (!caja) throw new Error('No existe ' + selector);
      for (const type of ['mousePressed', 'mouseReleased']) await enviar('Input.dispatchMouseEvent', { type, x: caja.x, y: caja.y, button: 'left', clickCount: 1 });
    },
    async enfocado() {
      return pagina.evaluar('(() => { const e = document.activeElement; return e ? (e.id || (e.name ? e.name + "=" + e.value : e.tagName.toLowerCase())) : null; })()');
    },
    // recorte: { x, y, width, height } en píxeles CSS de la ventana (sin desplazamiento).
    async captura(archivo, { completa = true, recorte = null } = {}) {
      const { writeFileSync } = await import('node:fs');
      let clip = recorte ? { ...recorte, scale: 1 } : undefined;
      if (completa && !recorte) {
        const m = await enviar('Page.getLayoutMetrics');
        const ancho = Math.ceil(m.cssLayoutViewport.clientWidth);
        const alto = Math.ceil(m.cssContentSize.height);
        clip = { x: 0, y: 0, width: ancho, height: alto, scale: 1 };
      }
      const r = await enviar('Page.captureScreenshot', { format: 'png', captureBeyondViewport: completa && !recorte, ...(clip ? { clip } : {}) });
      writeFileSync(archivo, Buffer.from(r.data, 'base64'));
    },
    async cookie(nombre, valor, url) {
      await enviar('Network.setCookie', { name: nombre, value: valor, url });
    },
    async cerrar() {
      try { await enviar('Browser.close'); } catch {}
      try { ws.close(); } catch {}
      await esperar(500);
      if (hijo.exitCode === null) {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(hijo.pid), '/T', '/F'], { stdio: 'ignore' });
        else hijo.kill('SIGKILL');
      }
      await esperar(300);
      try { rmSync(perfil, { recursive: true, force: true }); } catch {}
    },
  };
  return pagina;
}
