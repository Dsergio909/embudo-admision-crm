import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { construir } from '../scripts/construir_flujos.mjs';
import { leerCsv, escribirCsv, fechaEspanolAIso } from '../scripts/lib/csv.mjs';
import { crearReceptor } from '../correo/receptor_smtp.mjs';

const leer = (r) => readFileSync(new URL('../' + r, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('los JSON de n8n y el formulario están al día con src/ y config/', () => {
  for (const [ruta, contenido] of Object.entries(construir())) {
    assert.equal(leer(ruta), contenido, ruta + ' está desactualizado: corra npm run construir');
  }
});

test('cada nodo Code tiene la copia exacta de las reglas que usa', () => {
  const reglas = leer('src/reglas.js').split('/* exportar-inicio */')[0].trimEnd();
  const flujo = JSON.parse(leer('workflows/01_entrada.json'));
  const validar = flujo.nodes.find((n) => n.name === 'Validar y normalizar');
  assert.ok(validar.parameters.jsCode.includes(reglas));
});

test('los flujos se pueden importar: nodos con nombre único y conexiones a nodos que existen', () => {
  for (const archivo of ['01_entrada', '02_seguimiento', '03_reporte']) {
    const f = JSON.parse(leer('workflows/' + archivo + '.json'));
    const nombres = new Set(f.nodes.map((n) => n.name));
    assert.equal(nombres.size, f.nodes.length, archivo + ': nombres repetidos');
    for (const [desde, c] of Object.entries(f.connections)) {
      assert.ok(nombres.has(desde), archivo + ': ' + desde);
      for (const salida of c.main) for (const destino of salida) assert.ok(nombres.has(destino.node), archivo + ': ' + destino.node);
    }
    const sinTocar = f.nodes.filter((n) => !n.type.includes('Trigger') && !n.type.endsWith('webhook') && !Object.values(f.connections).some((c) => c.main.flat().some((d) => d.node === n.name)));
    assert.deepEqual(sinTocar.map((n) => n.name), [], archivo + ': nodos sin entrada');
    assert.ok(!JSON.stringify(f).match(/pat[A-Za-z0-9]{14}\.|pat-na1-|Bearer [A-Za-z0-9]{20,}/), archivo + ': parece tener un token');
  }
});

test('el flujo 01 no guarda sus ejecuciones (llevan datos personales) y n8n las borra en el acto', async () => {
  const f = JSON.parse(leer('workflows/01_entrada.json'));
  assert.deepEqual(
    { exito: f.settings.saveDataSuccessExecution, error: f.settings.saveDataErrorExecution, manual: f.settings.saveManualExecutions, progreso: f.settings.saveExecutionProgress },
    { exito: 'none', error: 'none', manual: false, progreso: false },
  );
  const { entornoN8n } = await import('../scripts/lib/n8n.mjs');
  assert.equal(entornoN8n({ carpeta: 'x' }).EXECUTIONS_DATA_PRUNE, 'false');
  assert.match(leer('.env.ejemplo'), /^EXECUTIONS_DATA_PRUNE=false$/m);
});

test('las búsquedas paginadas pasan por negociosDePaginas (falla si n8n cortó antes de terminar)', () => {
  for (const [archivo, nodo] of [['02_seguimiento', 'Elegir recordatorios'], ['03_reporte', 'Calcular indicadores']]) {
    const f = JSON.parse(leer('workflows/' + archivo + '.json'));
    assert.match(f.nodes.find((n) => n.name === nodo).parameters.jsCode, /const negocios = negociosDePaginas\(\$input\.all\(\)\.map\(\(i\) => i\.json\)\);/, archivo);
  }
});

test('datos ficticios: 60 filas en formato español con su esperado', () => {
  const texto = readFileSync(new URL('../datos/solicitudes_ficticias.csv', import.meta.url), 'utf8');
  assert.ok(texto.startsWith('﻿'), 'falta el BOM para Excel');
  assert.ok(texto.split('\n')[0].includes(';'), 'el separador debe ser punto y coma');
  const filas = leerCsv(texto);
  assert.equal(filas.length, 60);
  for (const f of filas) {
    assert.match(f.fecha, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    assert.match(f.esperado, /^(nuevo:[ABC]|duplicado|revision:[a-z_]+)$/);
    assert.equal(f.ficticio, 'sí');
    assert.ok(!f.correo.trim() || /@ejemplo(\.test)?/i.test(f.correo) || /ejemplo\.test/i.test(f.correo), f.correo);
  }
  const tipos = filas.reduce((s, f) => ((s[f.caso] = (s[f.caso] || 0) + 1), s), {});
  assert.equal(tipos.duplicada, 6);
  assert.equal(tipos.sin_autorizacion, 3);
  assert.equal(tipos.cohorte_sin_cupo, 3);
});

test('CSV: lee punto y coma o coma, comillas y fechas dd/mm/aaaa', () => {
  const texto = escribirCsv(['a', 'b'], [{ a: 'x;y', b: 'dice "hola"' }, { a: ' espacio', b: '' }]);
  assert.deepEqual(leerCsv(texto), [{ a: 'x;y', b: 'dice "hola"' }, { a: ' espacio', b: '' }]);
  assert.deepEqual(leerCsv('a,b\n1,2\n'), [{ a: '1', b: '2' }]);
  assert.equal(fechaEspanolAIso('05/01/2027 09:30'), '2027-01-05T14:30:00.000Z');
  assert.throws(() => fechaEspanolAIso('2027-01-05'));
});

test('receptor SMTP: guarda .eml, .html y una línea con el asunto decodificado', async () => {
  const carpeta = mkdtempSync(join(tmpdir(), 'receptor-'));
  const receptor = crearReceptor({ carpeta });
  const puerto = await receptor.escuchar(0);
  const mensaje = [
    'From: a@ejemplo.test', 'To: b@ejemplo.test', 'Subject: =?UTF-8?Q?Admisi=C3=B3n?=', 'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="xx"', '', '--xx', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '',
    'Hola =C3=B1and=C3=BA', '--xx', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from('<p>Hola ñandú</p>').toString('base64'), '--xx--', '',
  ].join('\r\n');
  // Si la conexión falla (por ejemplo, un entorno que bloquea el puerto local), el receptor se cierra igual.
  try {
    await new Promise((ok, mal) => {
      const s = connect(puerto, '127.0.0.1');
      const pasos = ['EHLO prueba', 'MAIL FROM:<a@ejemplo.test>', 'RCPT TO:<b@ejemplo.test>', 'DATA', mensaje + '\r\n.', 'QUIT'];
      let i = 0;
      s.on('data', () => { if (i < pasos.length) s.write(pasos[i++] + '\r\n'); });
      s.on('end', ok);
      s.on('error', mal);
    });
  } finally {
    await receptor.cerrar();
  }
  const linea = JSON.parse(readFileSync(join(carpeta, 'bandeja.jsonl'), 'utf8').trim());
  assert.equal(linea.asunto, 'Admisión');
  assert.deepEqual(linea.para, ['b@ejemplo.test']);
  const html = readdirSync(carpeta).find((f) => f.endsWith('.html'));
  assert.equal(readFileSync(join(carpeta, html), 'utf8'), '<p>Hola ñandú</p>');
});

test('en la demo y en las pruebas los horarios de n8n están apagados', async () => {
  const { ENTORNO_DEMO } = await import('../scripts/lib/demo.mjs');
  assert.equal(ENTORNO_DEMO.EMBUDO_HORARIO_APAGADO, 'true');
  for (const archivo of ['02_seguimiento', '03_reporte']) {
    const f = JSON.parse(leer('workflows/' + archivo + '.json'));
    const corte = f.nodes.find((n) => n.name === 'Fecha de corte');
    assert.match(corte.parameters.jsCode, /if \(!entrada\.body && \$env\.EMBUDO_HORARIO_APAGADO === 'true'\) return \[\];/, archivo);
  }
});
