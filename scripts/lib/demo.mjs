// Levanta todo lo que la demostración necesita en esta máquina, sin cuentas:
// simulador de HubSpot y Airtable, receptor de correo y n8n con los tres flujos publicados.
// Lo usan la prueba de punta a punta, la demostración y las capturas.
import { mkdirSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { crearSimulador, BASE_SIMULADA } from '../../simulador/servidor.mjs';
import { crearReceptor } from '../../correo/receptor_smtp.mjs';
import { VERSION_N8N, entornoN8n, prepararN8n, iniciarN8n, detenerProceso, esperarN8n } from './n8n.mjs';

export const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PUERTOS = { n8n: 5680, broker: 5700, simulador: 5710, smtp: 5725 };
export const SIM = 'http://127.0.0.1:' + PUERTOS.simulador;
export const WEBHOOK = 'http://127.0.0.1:' + PUERTOS.n8n + '/webhook/';
export const BANDEJA = join(RAIZ, 'correo', 'bandeja');

export const ENTORNO_DEMO = {
  HUBSPOT_BASE_URL: SIM + '/hubspot',
  HUBSPOT_TOKEN: 'simulador-hubspot',
  HUBSPOT_PIPELINE_ID: 'default',
  AIRTABLE_BASE_URL: SIM + '/airtable',
  AIRTABLE_TOKEN: 'simulador-airtable',
  AIRTABLE_BASE_ID: BASE_SIMULADA,
  CORREO_REMITENTE: 'admisiones@alcaravan.ejemplo.test',
  CORREO_EQUIPO: 'equipo-admisiones@alcaravan.ejemplo.test',
  // Los flujos 02 y 03 tienen horario (8:00 y 8:30). En la demo se apaga: si no, a esa hora
  // correrían con la fecha real en medio de una prueba que usa fechas simuladas.
  EMBUDO_HORARIO_APAGADO: 'true',
};

export function puertoLibre(puerto) {
  return new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.listen(puerto, '127.0.0.1', () => s.close(() => ok(true)));
  });
}

function correrNode(script, env, argumentos = []) {
  return new Promise((ok) => {
    const hijo = spawn(process.execPath, [script, ...argumentos], { env, cwd: RAIZ, windowsHide: true });
    let salida = '';
    hijo.stdout.on('data', (d) => (salida += d));
    hijo.stderr.on('data', (d) => (salida += d));
    hijo.on('close', (codigo) => ok({ codigo, salida }));
  });
}

// nombre: subcarpeta de n8n para este uso (e2e, demo, capturas). Se crea en cada arranque y se borra al apagar,
// salvo si algo falló: ahí queda para leer la bitácora (y la siguiente corrida la reemplaza).
export async function levantarDemo({ nombre, retrasoBusquedaMs = 0, log = console.log, puertosExtra = {} }) {
  const puertos = { ...PUERTOS, ...puertosExtra };
  const ocupados = [];
  for (const [clave, puerto] of Object.entries(puertos)) if (!(await puertoLibre(puerto))) ocupados.push(clave + ' ' + puerto);
  if (ocupados.length) throw new Error('Puertos ocupados: ' + ocupados.join(', ') + '. Cierre lo que los usa y vuelva a correr.');

  const carpetaN8n = join(process.env.N8N_USER_FOLDER || join(tmpdir(), 'embudo-admision-n8n'), nombre);
  if (existsSync(join(carpetaN8n, '.creado-por-embudo'))) rmSync(carpetaN8n, { recursive: true, force: true });
  mkdirSync(carpetaN8n, { recursive: true });
  writeFileSync(join(carpetaN8n, '.creado-por-embudo'), 'Carpeta temporal de n8n creada por los scripts del repo. Se borra al apagar o en la siguiente corrida.\n');

  mkdirSync(BANDEJA, { recursive: true });
  for (const f of readdirSync(BANDEJA)) if (/\.(eml|html)$|^bandeja\.jsonl$/.test(f)) rmSync(join(BANDEJA, f));

  const simulador = crearSimulador({ retrasoBusquedaMs, esperaTimeoutMs: 15000 });
  await simulador.escuchar(PUERTOS.simulador);
  const receptor = crearReceptor({ carpeta: BANDEJA });
  await receptor.escuchar(PUERTOS.smtp);
  let n8n = null;
  const apagar = async ({ borrarCarpeta = true } = {}) => {
    detenerProceso(n8n && n8n.hijo);
    await simulador.cerrar();
    await receptor.cerrar();
    if (borrarCarpeta && existsSync(join(carpetaN8n, '.creado-por-embudo'))) {
      try { rmSync(carpetaN8n, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* si Windows la tiene tomada, la borra la siguiente corrida */ }
    }
  };
  try {
    log('Simulador en ' + SIM + ' y receptor de correo en el puerto ' + PUERTOS.smtp);
    // El simulador arranca como una cuenta nueva: ahí sí se pueden reemplazar las etapas del pipeline «default».
    for (const [script, argumentos] of [['scripts/preparar_hubspot.mjs', ['--reemplazar-etapas-de-default']], ['scripts/preparar_airtable.mjs', []]]) {
      // Asíncrono: el simulador vive en este mismo proceso y tiene que poder responder.
      const r = await correrNode(join(RAIZ, script), { ...process.env, ...ENTORNO_DEMO }, argumentos);
      if (r.codigo !== 0) throw new Error(script + ' falló:\n' + r.salida);
    }
    log('HubSpot y Airtable simulados preparados con los mismos scripts de la fase B');
    const entorno = entornoN8n({ carpeta: carpetaN8n, puerto: PUERTOS.n8n, broker: PUERTOS.broker, extra: ENTORNO_DEMO });
    log('Importando credencial y flujos en n8n ' + VERSION_N8N + ' (la primera vez npx descarga n8n y tarda varios minutos)');
    prepararN8n({ carpeta: carpetaN8n, entorno, raiz: RAIZ, smtp: { host: '127.0.0.1', port: PUERTOS.smtp, secure: false } });
    n8n = iniciarN8n({ entorno, bitacora: join(carpetaN8n, 'n8n.log') });
    for (const ruta of ['solicitud', 'seguimiento', 'reporte']) {
      if (!(await esperarN8n(PUERTOS.n8n, ruta))) throw new Error('n8n no registró el webhook ' + ruta + '. Bitácora: ' + join(carpetaN8n, 'n8n.log'));
    }
    log('n8n arriba en http://127.0.0.1:' + PUERTOS.n8n + ' con los 3 flujos publicados');
    return { simulador, receptor, n8n, carpetaN8n, apagar };
  } catch (e) {
    await apagar({ borrarCarpeta: false });
    throw e;
  }
}

export async function sim(metodo, ruta, cuerpo) {
  const r = await fetch(SIM + ruta, { method: metodo, headers: { 'content-type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  return r.json();
}

export async function webhook(ruta, cuerpo) {
  const r = await fetch(WEBHOOK + ruta, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(120000) });
  const texto = await r.text();
  let datos;
  try { datos = JSON.parse(texto); } catch { datos = { crudo: texto }; }
  return { http: r.status, ...datos };
}
