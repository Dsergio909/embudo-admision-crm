// preparar_hubspot.mjs no reemplaza las etapas del pipeline «default» (el de ventas en una cuenta real)
// salvo con la bandera explícita.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { crearSimulador, BASE_SIMULADA } from '../simulador/servidor.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/preparar_hubspot.mjs', import.meta.url));
const SCRIPT_AIRTABLE = fileURLToPath(new URL('../scripts/preparar_airtable.mjs', import.meta.url));
let sim;
let url;

before(async () => {
  sim = crearSimulador({ retrasoBusquedaMs: 0 });
  url = 'http://127.0.0.1:' + (await sim.escuchar(0));
});
after(() => sim.cerrar());

function correr(argumentos, script = SCRIPT) {
  return new Promise((ok) => {
    const env = {
      ...process.env, HUBSPOT_BASE_URL: url + '/hubspot', HUBSPOT_TOKEN: 'simulador-hubspot', HUBSPOT_PIPELINE_ID: 'default',
      AIRTABLE_BASE_URL: url + '/airtable', AIRTABLE_TOKEN: 'simulador-airtable', AIRTABLE_BASE_ID: BASE_SIMULADA,
    };
    const hijo = spawn(process.execPath, [script, ...argumentos], { env, cwd: tmpdir(), windowsHide: true });
    let salida = '';
    hijo.stdout.on('data', (d) => (salida += d));
    hijo.stderr.on('data', (d) => (salida += d));
    hijo.on('close', (codigo) => ok({ codigo, salida }));
  });
}

const etapasDefault = async () => (await (await fetch(url + '/__sim/estado')).json()).hubspot.pipelines.find((p) => p.id === 'default').stages.map((s) => s.id);

test('sin la bandera no toca las etapas de «default»; con ella, sí', async () => {
  await fetch(url + '/__sim/reiniciar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const antes = await etapasDefault();
  const sinBandera = await correr([]);
  assert.equal(sinBandera.codigo, 1, sinBandera.salida);
  assert.match(sinBandera.salida, /No toqué el pipeline «default»/);
  assert.deepEqual(await etapasDefault(), antes);
  const conBandera = await correr(['--reemplazar-etapas-de-default']);
  assert.equal(conBandera.codigo, 0, conBandera.salida);
  assert.deepEqual(await etapasDefault(), ['solicitud_recibida', 'contactado', 'pago_pendiente', 'matriculado', 'no_continua']);
});

// En una base de la versión anterior (Aspirantes sin Confirmacion_enviada), los que ya estaban quedan marcados
// como confirmados al crear el campo; así un reenvío no les manda otra confirmación. Los nuevos no se tocan.
test('preparar_airtable marca como confirmados a los aspirantes que ya estaban', async () => {
  const pedir = async (metodo, ruta, cuerpo) => (await fetch(url + '/airtable' + ruta, {
    method: metodo, headers: { Authorization: 'Bearer simulador-airtable', 'content-type': 'application/json' }, body: cuerpo && JSON.stringify(cuerpo),
  })).json();
  await fetch(url + '/__sim/reiniciar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await pedir('POST', '/v0/meta/bases/' + BASE_SIMULADA + '/tables', { name: 'Aspirantes', fields: [{ name: 'Solicitud', type: 'singleLineText' }, { name: 'Correo', type: 'singleLineText' }] });
  for (let i = 0; i < 12; i += 6) {
    await pedir('POST', '/v0/' + BASE_SIMULADA + '/Aspirantes', { records: Array.from({ length: 6 }, (_, j) => ({ fields: { Solicitud: 'ANT-' + (i + j), Correo: 'antes' + (i + j) + '@ejemplo.test' } })) });
  }
  const primera = await correr([], SCRIPT_AIRTABLE);
  assert.equal(primera.codigo, 0, primera.salida);
  assert.match(primera.salida, /12 aspirantes que ya estaban/);
  await pedir('POST', '/v0/' + BASE_SIMULADA + '/Aspirantes', { fields: { Solicitud: 'NUEVA-1', Correo: 'nueva@ejemplo.test' } });
  const segunda = await correr([], SCRIPT_AIRTABLE);
  assert.equal(segunda.codigo, 0, segunda.salida);
  assert.doesNotMatch(segunda.salida, /ya estaban/);
  const filas = (await pedir('GET', '/v0/' + BASE_SIMULADA + '/Aspirantes')).records;
  assert.equal(filas.length, 13);
  for (const f of filas) assert.equal(Boolean(f.fields.Confirmacion_enviada), f.fields.Solicitud !== 'NUEVA-1', f.fields.Solicitud);
});
