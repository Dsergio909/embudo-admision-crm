// Capturas para el README y prueba a mano del formulario, con Edge o Chrome sin ventana.
// 1) Genera la hoja «antes» (docs/antes/hoja_manual.html) con los datos ficticios.
// 2) Levanta simulador, correo y n8n; usa el formulario con teclado y ratón simulados y anota cada control.
// 3) Saca las capturas a docs/capturas/ y deja resultados/formulario_a_mano.json.
// Uso: npm run capturas   (primero npm run e2e, que deja informe/index.html)
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { levantarDemo, RAIZ, BANDEJA, sim } from './lib/demo.mjs';
import { servirEstaticos, PUERTO_ESTATICO } from './demo.mjs';
import { abrirNavegador } from './lib/cdp.mjs';
import { leerCsv } from './lib/csv.mjs';

const CAPTURAS = join(RAIZ, 'docs', 'capturas');
const BASE = 'http://127.0.0.1:' + PUERTO_ESTATICO;
const N8N = 'http://127.0.0.1:5680';
const inicio = Date.now();
const log = (...a) => console.log('[' + ((Date.now() - inicio) / 1000).toFixed(0).padStart(4) + ' s]', ...a);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- La hoja «antes»: así se lleva a mano en Excel ----------
const escapar = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function hojaAntes() {
  const filas = leerCsv(readFileSync(join(RAIZ, 'datos', 'solicitudes_ficticias.csv'), 'utf8')).slice(0, 22);
  // Lo que pasa cuando se copia a mano desde el correo: cada quien escribe distinto y nadie sabe a quién ya llamó.
  const notas = ['llamé, no contestó', '', 'pendiente', 'ya pagó?', '', 'escribir el lunes', 'no contesta', '', '', 'repetido??', 'llamado', '', 'mandar info', '', 'pendiente', '', '', 'ok', '', 'preguntar al equipo', '', ''];
  const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const encabezado = ['Fecha', 'Nombre', 'Correo', 'Cel', 'Ciudad', 'Curso', '¿Llamado?', 'Notas'];
  const cuerpo = filas.map((f, i) => {
    const celdas = [
      f.fecha.slice(0, 10).replace(/\/2026|\/2027/, ''),
      (f.nombres + ' ' + f.apellidos).trim() || '¿?',
      f.correo,
      f.celular.replace(/^\+57 ?/, ''),
      f.ciudad.toUpperCase() === f.ciudad ? f.ciudad : f.ciudad.toLowerCase(),
      f.cohorte.split('-')[0].toLowerCase(),
      ['sí', '', 'no', 'Si', '', 'x'][i % 6],
      notas[i],
    ];
    const marca = i === 3 || i === 9 ? ' class="amarilla"' : i === 6 ? ' class="roja"' : '';
    return '<tr><th>' + (i + 2) + '</th>' + celdas.map((c, j) => '<td' + (j === 7 ? marca : '') + '>' + escapar(c) + '</td>').join('') + '</tr>';
  });
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>Antes: hoja de inscritos llevada a mano</title>
<style>
body{margin:0;font:13px Calibri,Arial,sans-serif;color:#000;background:#fff}
.barra{background:#f3f3f3;border-bottom:1px solid #d4d4d4;padding:6px 10px;font-size:12px;color:#333}
.formula{border-bottom:1px solid #d4d4d4;padding:4px 10px;font-size:12px}
table{border-collapse:collapse;table-layout:fixed}
th,td{border:1px solid #d4d4d4;padding:2px 6px;height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
thead th,tbody th{background:#f3f3f3;color:#444;font-weight:normal;text-align:center}
tbody th{width:32px}
td.amarilla{background:#ffff00}td.roja{background:#ff9999}
.pie{padding:8px 10px;font-size:12px;color:#555}
</style></head><body>
<div class="barra">inscritos_cursos_FINAL_v3 (2).xlsx · Hoja1</div>
<div class="formula">fx</div>
<table>
<colgroup><col style="width:32px"><col style="width:70px"><col style="width:210px"><col style="width:270px"><col style="width:130px"><col style="width:120px"><col style="width:70px"><col style="width:80px"><col style="width:170px"></colgroup>
<thead><tr><th></th>${cols.map((c) => '<th>' + c + '</th>').join('')}</tr>
<tr><th>1</th>${encabezado.map((c) => '<td><b>' + c + '</b></td>').join('')}</tr></thead>
<tbody>${cuerpo.join('\n')}</tbody></table>
<p class="pie">Hoja de ejemplo generada con los datos ficticios del repo para mostrar cómo se lleva el proceso a mano. Todos los datos son inventados.</p>
</body></html>
`;
}

// ---------- Prueba a mano del formulario ----------
async function probarFormulario(p, revisar) {
  const url = BASE + '/formulario/';
  await p.tamano(1280, 900);
  await p.ir(url);
  await p.captura(join(CAPTURAS, '01_formulario_vacio.png'));
  revisar('Las 4 cohortes aparecen en la lista', await p.evaluar('document.querySelectorAll("#cohorte option[value]:not([value=\\"\\"])").length') === 4);
  revisar('Cada campo tiene su etiqueta (label)', await p.evaluar('[...document.querySelectorAll("#ficha input:not([type=radio]), #ficha select")].every((e) => document.querySelector("label[for=\\"" + e.id + "\\"]") || e.closest("label"))'));

  // Orden con teclado: Tab recorre los campos en el orden en que se leen.
  await p.evaluar('document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); true');
  const orden = [];
  await p.evaluar('document.getElementById("nombres").focus(); true');
  orden.push(await p.enfocado());
  for (let i = 0; i < 11; i++) {
    await p.tecla('Tab');
    orden.push(await p.enfocado());
  }
  const esperado = ['nombres', 'apellidos', 'correo', 'celular', 'ciudad', 'cohorte', 'situacion=empleado', 'experiencia=ninguna', 'financia=si', 'autoriza_datos', 'enviar'];
  revisar('Tab recorre los campos en orden (' + orden.slice(0, 11).join(' > ') + ')', JSON.stringify(orden.slice(0, 11)) === JSON.stringify(esperado));

  // Enviar vacío: errores junto a cada campo y resumen con enlaces.
  await p.clic('#enviar');
  await p.esperarQue('!document.getElementById("resumen-errores").classList.contains("oculto")');
  const errores = await p.evaluar('[...document.querySelectorAll(".error:not(.oculto)")].map((e) => e.id)');
  revisar('Enviar vacío muestra 10 errores, uno junto a cada campo', errores.length === 10);
  revisar('El foco va al resumen de errores', (await p.enfocado()) === 'resumen-errores');
  revisar('Los campos con error quedan marcados con aria-invalid', await p.evaluar('document.querySelectorAll("[aria-invalid=true]").length') === 10);
  await p.captura(join(CAPTURAS, '02_formulario_con_errores.png'));
  await p.clic('#lista-errores li:nth-child(4) a');
  revisar('El enlace del resumen lleva al campo (celular)', (await p.enfocado()) === 'celular');

  // Cada campo de texto: valor malo, sale con Tab, ve el error; lo corrige y el error se va.
  const casos = [
    ['correo', 'ana.perez@ejemplo', 'ana.perez@ejemplo.test'],
    ['correo', 'ana..perez@ejemplo.test', 'ana.perez@ejemplo.test'],
    ['celular', '300 000 00', '300 000 0099'],
    ['celular', '601 000 0099', '+57 300 000 0099'],
    ['celular', '300 000 00AB', '300 000 0099'],
  ];
  for (const [campo, malo, bueno] of casos) {
    await p.evaluar('(() => { const e = document.getElementById("' + campo + '"); e.value = ""; e.focus(); return true; })()');
    await p.escribir(malo);
    await p.tecla('Tab');
    const conError = await p.evaluar('!document.getElementById("error-' + campo + '").classList.contains("oculto")');
    await p.evaluar('(() => { const e = document.getElementById("' + campo + '"); e.value = ""; e.focus(); return true; })()');
    await p.escribir(bueno);
    await p.tecla('Tab');
    const sinError = await p.evaluar('document.getElementById("error-' + campo + '").classList.contains("oculto")');
    revisar(campo + ': «' + malo + '» da error y «' + bueno + '» lo quita', conError && sinError);
  }
  for (const [campo, valor] of [['nombres', 'ana maría'], ['apellidos', 'pérez de la torre'], ['ciudad', 'bogotá']]) {
    await p.evaluar('(() => { const e = document.getElementById("' + campo + '"); e.value = ""; e.focus(); return true; })()');
    await p.escribir(valor);
    await p.tecla('Tab');
    revisar(campo + ': al escribirlo se quita el error', await p.evaluar('document.getElementById("error-' + campo + '").classList.contains("oculto")'));
  }

  // Lista y opciones solo con teclado.
  await p.evaluar('document.getElementById("cohorte").focus(); true');
  await p.tecla('ArrowDown');
  revisar('La cohorte se elige con las flechas', (await p.evaluar('document.getElementById("cohorte").value')) !== '');
  await p.evaluar('document.getElementById("cohorte").value = "INC-2027-01"; document.getElementById("cohorte").dispatchEvent(new Event("change")); true');
  await p.evaluar('document.querySelector("input[name=situacion][value=empleado]").focus(); true');
  await p.tecla('Space');
  await p.tecla('ArrowDown');
  revisar('Situación: Espacio marca y la flecha cambia de opción', (await p.evaluar('document.querySelector("input[name=situacion]:checked")?.value')) === 'empresario');
  await p.evaluar('document.querySelector("input[name=experiencia][value=ninguna]").focus(); true');
  await p.tecla('Space');
  await p.tecla('ArrowDown');
  await p.tecla('ArrowDown');
  revisar('Experiencia se elige con el teclado', (await p.evaluar('document.querySelector("input[name=experiencia]:checked")?.value')) === 'de_1_a_3');
  await p.clic('input[name=financia][value=no]');
  revisar('Financia se elige con clic', (await p.evaluar('document.querySelector("input[name=financia]:checked")?.value')) === 'no');
  await p.evaluar('document.getElementById("autoriza_datos").focus(); true');
  await p.tecla('Space');
  revisar('La autorización se marca con Espacio', await p.evaluar('document.getElementById("autoriza_datos").checked'));
  revisar('Ya no queda ningún error a la vista', await p.evaluar('document.querySelectorAll(".error:not(.oculto)").length') === 0);

  // Recargar: todo vuelve a empezar, sin errores viejos.
  await p.recargar();
  revisar('Al recargar, el formulario queda vacío y sin errores', await p.evaluar('document.getElementById("nombres").value === "" && document.querySelectorAll(".error:not(.oculto)").length === 0 && document.getElementById("resumen-errores").classList.contains("oculto")'));

  // Envío real al webhook de n8n.
  const llenar = async () => {
    for (const [campo, valor] of [['nombres', 'ana maría'], ['apellidos', 'pérez de la torre'], ['correo', 'Ana.Perez.99@Ejemplo.test'], ['celular', '300 000 0099'], ['ciudad', 'bogotá']]) {
      await p.evaluar('document.getElementById("' + campo + '").focus(); true');
      await p.escribir(valor);
    }
    await p.evaluar('document.getElementById("cohorte").value = "INC-2027-01"; true');
    await p.clic('input[name=situacion][value=empleado]');
    await p.clic('input[name=experiencia][value=de_1_a_3]');
    await p.clic('input[name=financia][value=si]');
    await p.clic('#autoriza_datos');
  };
  await llenar();
  await p.clic('#enviar');
  await p.esperarQue('!document.getElementById("constancia").classList.contains("oculto")', 60000);
  const texto = await p.evaluar('document.getElementById("constancia").innerText');
  revisar('Enviar llega a n8n y muestra la constancia «Recibida» con su número', /Recibida/.test(texto) && /Número de solicitud\s*\d+/.test(texto));
  revisar('El foco va a la constancia', (await p.enfocado()) === 'constancia');
  await p.tamano(1280, 300);
  await p.captura(join(CAPTURAS, '03_confirmacion.png'));
  await p.tamano(1280, 900);

  // La misma persona otra vez: no se duplica.
  await p.recargar();
  await llenar();
  await p.clic('#enviar');
  await p.esperarQue('!document.getElementById("constancia").classList.contains("oculto")', 60000);
  revisar('Enviar dos veces lo mismo dice «Ya teníamos esta solicitud»', /Ya teníamos esta solicitud/.test(await p.evaluar('document.getElementById("constancia").innerText')));

  // Sin conexión: el mensaje lo dice y los datos siguen en el formulario.
  await p.ir(url + '?webhook=' + encodeURIComponent('http://127.0.0.1:5799/nada'));
  await llenar();
  await p.clic('#enviar');
  await p.esperarQue('!document.getElementById("constancia").classList.contains("oculto")', 30000);
  revisar('Sin conexión avisa y deja los datos escritos', /No hubo conexión/.test(await p.evaluar('document.getElementById("constancia").innerText')) && (await p.evaluar('document.getElementById("nombres").value')) === 'ana maría');

  // Celular de 390 px.
  await p.tamano(390, 844, true);
  await p.ir(url);
  revisar('En celular no hay barra horizontal', await p.evaluar('document.documentElement.scrollWidth <= 390'));
  await p.captura(join(CAPTURAS, '04_formulario_celular.png'));
  await p.tamano(1280, 900);
}

// ---------- Lienzos de n8n ----------
async function capturarLienzos(p, revisar) {
  // Dueño de prueba solo para esta carpeta temporal de n8n; la clave se genera aquí y no se guarda.
  const clave = 'Demo' + randomBytes(9).toString('hex') + '9';
  await p.ir(N8N + '/signin');
  const alta = await p.evaluar(`fetch('/rest/owner/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'demo@alcaravan.ejemplo.test', firstName: 'Demo', lastName: 'Embudo', password: '${clave}' }) }).then((r) => r.status)`);
  revisar('n8n acepta el dueño de prueba por su API interna (/rest/owner/setup)', alta === 200);
  if (alta !== 200) return;
  const nombres = { EmbudoEntrada001: '05_n8n_01_entrada.png', EmbudoSeguimient: '06_n8n_02_seguimiento.png', EmbudoReporte001: '07_n8n_03_reporte.png' };
  // Tema claro (la ficha y el README son claros). Lienzo ancho y al doble de resolución: el flujo 01 es largo y,
  // a 1920 px y escala 1, los nombres de los nodos salían de unos 5 px y no se leían.
  await p.enviar('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await p.tamano(2400, 900, false, 2);
  for (const [id, archivo] of Object.entries(nombres)) {
    await p.ir(N8N + '/workflow/' + id + '?theme=light');
    await p.esperarQue('document.querySelectorAll(".vue-flow__node").length > 3', 60000);
    await esperar(2500);
    // Cierra los avisos de n8n que tapan el lienzo (lista de producción y similares).
    // El primer clic abre una confirmación con un botón del mismo nombre; el segundo la acepta.
    for (let i = 0; i < 2; i++) {
      await p.evaluar('[...document.querySelectorAll("a, button")].filter((e) => (e.textContent || "").trim() === "Ignore for all workflows" && e.offsetParent).slice(-1).forEach((e) => e.click()); true');
      await esperar(800);
    }
    // En n8n la tecla «1» ajusta el lienzo a la ventana.
    await p.enviar('Input.dispatchKeyEvent', { type: 'keyDown', key: '1', code: 'Digit1', text: '1', windowsVirtualKeyCode: 49 });
    await p.enviar('Input.dispatchKeyEvent', { type: 'keyUp', key: '1', code: 'Digit1', windowsVirtualKeyCode: 49 });
    await esperar(1500);
    if (id !== 'EmbudoEntrada001') {
      await p.captura(join(CAPTURAS, archivo), { completa: false });
      revisar('Lienzo de ' + id + ' capturado', existsSync(join(CAPTURAS, archivo)));
      continue;
    }
    // El flujo 01 es largo: entero, o en dos partes, los nombres de los nodos quedan de unos 5 px al ancho del
    // README (900 px). Va en cuatro tramos, cada uno recortado a sus nodos y de unos 1.100 a 1.500 unidades
    // del lienzo: validación, cupo y cola de revisión; contacto; negocio y Airtable; confirmación y respuesta.
    const flujo = JSON.parse(readFileSync(join(RAIZ, 'workflows', '01_entrada.json'), 'utf8'));
    const x = (nombre) => flujo.nodes.find((n) => n.name === nombre).position[0];
    const cortes = [x('HubSpot: buscar contacto por correo'), x('HubSpot: buscar negocio por clave'), x('¿Falta la confirmación?')];
    const desde = [-Infinity, ...cortes];
    const hasta = [...cortes, Infinity];
    const tramos = desde.map((d, i) => [
      '05_n8n_01_entrada' + (i ? '_' + (i + 1) : '') + '.png',
      flujo.nodes.filter((n) => n.position[0] >= d && n.position[0] < hasta[i]),
    ]);
    for (const [nombre, nodos] of tramos) {
      const caja = await p.evaluar('(() => { const ids = ' + JSON.stringify(nodos.map((n) => n.id)) + '; const r = ids.map((id) => document.querySelector(".vue-flow__node[data-id=\\"" + id + "\\"]")).filter(Boolean).map((e) => e.getBoundingClientRect()); if (r.length !== ids.length) return null; return { x: Math.min(...r.map((a) => a.left)), y: Math.min(...r.map((a) => a.top)), x2: Math.max(...r.map((a) => a.right)), y2: Math.max(...r.map((a) => a.bottom)) }; })()');
      if (!caja) { revisar('Tramo ' + nombre + ': encontré todos sus nodos en el lienzo', false); continue; }
      // Margen para los nombres, que van debajo y a los lados de cada nodo.
      const recorte = { x: Math.max(0, caja.x - 70), y: Math.max(0, caja.y - 40), width: caja.x2 - caja.x + 140, height: caja.y2 - caja.y + 90 };
      // Los nodos del otro tramo que caen en el margen se ocultan (si no, salen cortados en el borde); sus líneas quedan.
      const otros = flujo.nodes.filter((n) => !nodos.includes(n)).map((n) => '.vue-flow__node[data-id="' + n.id + '"]').join(',');
      await p.evaluar('(() => { const s = document.createElement("style"); s.id = "ocultar-tramo"; s.textContent = ' + JSON.stringify(otros + '{visibility:hidden !important}') + '; document.head.appendChild(s); return true; })()');
      await esperar(300);
      await p.captura(join(CAPTURAS, nombre), { completa: false, recorte });
      await p.evaluar('(() => { document.getElementById("ocultar-tramo").remove(); return true; })()');
      revisar('Lienzo de ' + id + ' capturado (' + nombre + ')', existsSync(join(CAPTURAS, nombre)));
    }
  }
}

async function main() {
  mkdirSync(CAPTURAS, { recursive: true });
  mkdirSync(join(RAIZ, 'docs', 'antes'), { recursive: true });
  writeFileSync(join(RAIZ, 'docs', 'antes', 'hoja_manual.html'), hojaAntes(), 'utf8');
  if (!existsSync(join(RAIZ, 'informe', 'index.html'))) throw new Error('Falta informe/index.html: corra antes npm run e2e.');

  const controles = [];
  const revisar = (que, ok) => {
    controles.push({ que, ok: Boolean(ok) });
    log((ok ? 'OK    ' : 'FALLA ') + que);
  };
  const demo = await levantarDemo({ nombre: 'capturas', retrasoBusquedaMs: 1000, log, puertosExtra: { estatico: PUERTO_ESTATICO, navegador: 5730 } });
  const estatico = await servirEstaticos();
  let p = null;
  try {
    p = await abrirNavegador({ puerto: 5730 });
    await sim('POST', '/__sim/reloj', { ahora: '2027-01-05T15:00:00.000Z' });
    await probarFormulario(p, revisar);

    // El informe guardado por la prueba de punta a punta y un correo de confirmación de esta corrida.
    // Alto chico: la captura completa toma el alto del contenido y no deja espacio en blanco.
    await p.tamano(1280, 300);
    await p.ir(BASE + '/informe/index.html');
    await p.captura(join(CAPTURAS, '08_informe.png'));
    const correo = readdirSync(BANDEJA).filter((f) => f.endsWith('.html'))[0];
    if (correo) {
      await p.tamano(680, 300);
      await p.ir(BASE + '/correo/bandeja/' + correo);
      await p.captura(join(CAPTURAS, '09_correo_confirmacion.png'));
    }
    revisar('Llegó un correo de confirmación a la bandeja local', Boolean(correo));
    await p.tamano(1280, 300);
    await p.ir(BASE + '/docs/antes/hoja_manual.html');
    await p.captura(join(CAPTURAS, '00_antes_hoja_manual.png'));

    try {
      await capturarLienzos(p, revisar);
    } catch (e) {
      revisar('Capturas del lienzo de n8n (' + e.message + ')', false);
    }
  } finally {
    if (p) await p.cerrar();
    estatico.close();
    await demo.apagar();
  }
  mkdirSync(join(RAIZ, 'resultados'), { recursive: true });
  const ok = controles.filter((c) => c.ok).length;
  writeFileSync(join(RAIZ, 'resultados', 'formulario_a_mano.json'), JSON.stringify({ fecha: new Date().toISOString(), controles_revisados: controles.length, como_se_esperaba: ok, controles }, null, 2) + '\n', 'utf8');
  console.log('Capturas: ' + ok + '/' + controles.length + ' controles como se esperaba · ' + readdirSync(CAPTURAS).filter((f) => f.endsWith('.png')).length + ' imágenes en docs/capturas');
  process.exitCode = ok === controles.length ? 0 : 1;
}

main().catch((e) => {
  console.error('Capturas: ' + e.message);
  process.exitCode = 1;
});
