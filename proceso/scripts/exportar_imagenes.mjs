// Exporta cada diagrama a SVG y PNG con bpmn-js (el visor de bpmn.io) dentro de
// Edge o Chrome sin ventana (headless). También saca una versión partida en dos.
// Color: blanco y negro de BPMN; solo el carril «Sistema» lleva el azul petróleo #0b5a6b.
import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const require = createRequire(import.meta.url);
const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const salida = join(raiz, 'imagenes');
mkdirSync(salida, { recursive: true });

const candidatos = [
  process.env.NAVEGADOR,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge'
].filter(Boolean);
const navegador = candidatos.find(p => existsSync(p));
if (!navegador) { console.error('No encontré Edge ni Chrome. Pon la ruta en la variable NAVEGADOR.'); process.exit(1); }

const dist = join(dirname(require.resolve('bpmn-js/package.json')), 'dist');
const ACENTO = '#0b5a6b';
const CARRIL_SISTEMA = 'Carril_sistema';

const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${pathToFileURL(join(dist, 'assets/diagram-js.css'))}">
<link rel="stylesheet" href="${pathToFileURL(join(dist, 'assets/bpmn-js.css'))}">
<style>html,body{margin:0;background:#fff}#lienzo{width:6000px;height:2000px}</style>
<script src="${pathToFileURL(join(dist, 'bpmn-viewer.production.min.js'))}"></script>
</head><body><div id="lienzo"></div></body></html>`;
const carpetaTemporal = mkdtempSync(join(tmpdir(), 'visor-bpmn-'));
const pagina = join(carpetaTemporal, 'visor.html');
writeFileSync(pagina, html);

const browser = await puppeteer.launch({ executablePath: navegador, headless: true, args: ['--no-first-run', '--no-default-browser-check'] });
try {
  for (const nombre of ['admision_antes', 'admision_despues']) {
    const xml = readFileSync(join(raiz, nombre + '.bpmn'), 'utf8');
    const page = await browser.newPage();
    await page.goto(pathToFileURL(pagina).href);
    const res = await page.evaluate(async (xml, ACENTO, CARRIL) => {
      const viewer = new BpmnJS({ container: '#lienzo' });
      const { warnings } = await viewer.importXML(xml);
      const reg = viewer.get('elementRegistry');
      const carril = reg.get(CARRIL);
      if (carril) {
        const enCarril = new Set((carril.businessObject.flowNodeRef || []).map(n => n.id));
        const pintar = (gfx, conTexto) => {
          gfx.querySelectorAll('.djs-visual > *').forEach(el => {
            if (el.tagName === 'text') { if (conTexto) el.style.fill = ACENTO; return; }
            const negro = /^rgb\(34, 36, 42\)$|^rgb\(0, 0, 0\)$/;
            const cs = getComputedStyle(el);
            if (negro.test(cs.stroke)) el.style.stroke = ACENTO;
            if (negro.test(cs.fill)) el.style.fill = ACENTO;
          });
        };
        pintar(reg.getGraphics(carril), true);
        for (const id of enCarril) { const g = reg.getGraphics(id); if (g) pintar(g, false); }
      }
      const { svg } = await viewer.saveSVG();
      return { svg, warnings: warnings.map(w => w.message) };
    }, xml, ACENTO, CARRIL_SISTEMA);
    if (res.warnings.length) { console.error(`Avisos al importar ${nombre}:`, res.warnings); process.exitCode = 1; }
    let svg = res.svg.replace(/<\?xml[^>]*>\s*/, '').replace(/<!DOCTYPE[^>]*>\s*/, '').replace(/<!--[^]*?-->\s*/, '');
    // bpmn-js pone nombres al azar a las puntas de flecha: se renombran en orden
    // para que exportar dos veces dé el mismo SVG
    const ids = [...new Set([...svg.matchAll(/id="(marker-[a-z0-9]+)"/g)].map(m => m[1]))];
    ids.forEach((id, i) => { svg = svg.split(id).join(`${nombre}-punta-${i + 1}`); });
    writeFileSync(join(salida, nombre + '.svg'), svg);
    await page.close();

    const vb = svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
    const [vx, vy, vw, vh] = vb;
    await fotografiar(svg, vw, vh, join(salida, nombre + '.png'));

    // Versión partida en dos: corta en un hueco entre columnas y repite a la izquierda
    // la franja con los nombres del pool y de los carriles.
    // formas y rótulos (de nodos y de flechas): ninguno debe quedar partido
    const formas = xml.split('\n')
      .filter(l => l.includes('<dc:Bounds') && !/bpmnElement="(Participante|Carril)_/.test(l))
      .flatMap(l => [...l.matchAll(/<dc:Bounds x="(-?\d+)" y="-?\d+" width="(\d+)"/g)])
      .map(m => [Number(m[1]), Number(m[1]) + Number(m[2])]);
    // el nombre del pool del aspirante va centrado: tampoco se corta
    const asp = xml.match(/bpmnElement="Participante_aspirante"[^>]*><dc:Bounds x="(\d+)" y="\d+" width="(\d+)"/);
    const centro = Number(asp[1]) + Number(asp[2]) / 2;
    formas.push([centro - 50, centro + 50]);
    const mitad = vx + vw / 2;
    let corte = null;
    for (let d = 0; d < vw / 2 && corte === null; d += 5) {
      for (const x of [mitad + d, mitad - d]) if (!formas.some(([a, b]) => a - 8 < x && x < b + 8)) { corte = x; break; }
    }
    const FRANJA = 70; // pool (30) + carril (30) + margen
    const izq = { x: vx, w: corte - vx };
    const der = { x: corte, w: vx + vw - corte };
    const cuerpo = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    const defs = '';
    const parte = (p, conFranja) => {
      const W = p.w + (conFranja ? FRANJA : 0);
      return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${vh}" viewBox="0 0 ${W} ${vh}">${defs}` +
        `<rect width="${W}" height="${vh}" fill="#fff"/>` +
        (conFranja ? `<svg x="0" y="0" width="${FRANJA}" height="${vh}" viewBox="${vx} ${vy} ${FRANJA} ${vh}">${cuerpo}</svg>` : '') +
        `<svg x="${conFranja ? FRANJA : 0}" y="0" width="${p.w}" height="${vh}" viewBox="${p.x} ${vy} ${p.w} ${vh}">${cuerpo}</svg>` +
        // si el nombre del aspirante quedó en la otra parte, se repite aquí con la misma letra
        (centro < p.x || centro > p.x + p.w
          ? `<text x="${(conFranja ? FRANJA : 0) + p.w / 2}" y="${Number(asp[0].match(/y="(\d+)"/)[1]) + 39 - vy}" text-anchor="middle" style="font-family: Arial, sans-serif; font-size: 12px; fill: rgb(34, 36, 42);">Aspirante</text>`
          : '') + '</svg>';
    };
    const p1 = parte(izq, false), p2 = parte(der, true);
    writeFileSync(join(salida, nombre + '_parte1.svg'), p1);
    writeFileSync(join(salida, nombre + '_parte2.svg'), p2);
    await fotografiar(p1, izq.w, vh, join(salida, nombre + '_parte1.png'));
    await fotografiar(p2, der.w + FRANJA, vh, join(salida, nombre + '_parte2.png'));
    console.log(`imágenes: ${nombre} (${Math.round(vw)} x ${Math.round(vh)} px; corte en x=${corte})`);
  }
} finally {
  await browser.close();
  rmSync(carpetaTemporal, { recursive: true, force: true }); // solo la página temporal creada arriba
}

async function fotografiar(svg, w, h, destino) {
  const page = await browser.newPage();
  await page.setViewport({ width: Math.ceil(w), height: Math.ceil(h), deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#fff">${svg}</body></html>`);
  await page.screenshot({ path: destino, clip: { x: 0, y: 0, width: Math.ceil(w), height: Math.ceil(h) } });
  await page.close();
}
