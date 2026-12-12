// preparar_hubspot.mjs no reemplaza las etapas del pipeline «default» (el de ventas en una cuenta real)
// salvo con la bandera explícita.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { crearSimulador } from '../simulador/servidor.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/preparar_hubspot.mjs', import.meta.url));
let sim;
let url;

before(async () => {
  sim = crearSimulador({ retrasoBusquedaMs: 0 });
  url = 'http://127.0.0.1:' + (await sim.escuchar(0));
});
after(() => sim.cerrar());

function correr(argumentos) {
  return new Promise((ok) => {
    const env = { ...process.env, HUBSPOT_BASE_URL: url + '/hubspot', HUBSPOT_TOKEN: 'simulador-hubspot', HUBSPOT_PIPELINE_ID: 'default' };
    const hijo = spawn(process.execPath, [SCRIPT, ...argumentos], { env, cwd: tmpdir(), windowsHide: true });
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
