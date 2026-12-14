// Cuadre por la API (solo lecturas): trae los negocios del pipeline de HubSpot y las filas de Airtable/Indicadores
// por las mismas rutas que usaría con las cuentas reales, y los compara con recalcular() y compararIndicadores()
// de scripts/cuadre.mjs. No escribe nada en ninguna cuenta. Dice cuántas llamadas hizo.
// Uso: node scripts/cuadre_real.mjs --simulador [--sim-url http://127.0.0.1:5710] [--fecha AAAA-MM-DD]
//      node scripts/cuadre_real.mjs --cuentas-reales [--fecha AAAA-MM-DD]   (lee .env; gasta 1 o más llamadas de cada cuenta)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { recalcular, compararIndicadores, indicadoresDesdeAirtable, CAMPOS_AIRTABLE } from './cuadre.mjs';
import { cargarEntorno } from './lib/api.mjs';

const V = '2026-09';
const POR_PAGINA = 100;
const MAX_PAGINAS = 50;
export const BASE_SIMULADA = 'appSIMULADOR000001';

// pedir(servicio, metodo, ruta, cuerpo) -> { estado, datos }. Cuenta cada llamada.
// Solo GET y la búsqueda de HubSpot (un POST que no escribe): cualquier otra cosa se rechaza aquí mismo.
export function crearPedidor({ hubspot, airtable }) {
  const llamadas = { hubspot: 0, airtable: 0 };
  async function pedir(servicio, metodo, ruta, cuerpo) {
    const soloLectura = metodo === 'GET' || (servicio === 'hubspot' && metodo === 'POST' && /\/search$/.test(ruta));
    if (!soloLectura) throw new Error('El cuadre solo lee: no hago ' + metodo + ' ' + ruta);
    const destino = servicio === 'hubspot' ? hubspot : airtable;
    llamadas[servicio] += 1;
    const r = await fetch(destino.base + ruta, {
      method: metodo,
      headers: { Authorization: 'Bearer ' + destino.token, 'Content-Type': 'application/json' },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(20000),
    });
    const texto = await r.text();
    let datos = null;
    try { datos = texto ? JSON.parse(texto) : null; } catch { datos = null; }
    return { estado: r.status, datos };
  }
  return { pedir, llamadas };
}

// Los negocios del pipeline con las propiedades que usa el recálculo, en la forma del estado del simulador.
export async function negociosPorApi(pedir, etapas, pipelineId) {
  const fechas = etapas.etapas.flatMap((e) => ['hs_v2_date_entered_' + e.hubspot_id, 'hs_v2_date_exited_' + e.hubspot_id]);
  const negocios = [];
  let after;
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const cuerpo = {
      filterGroups: [{ filters: [{ propertyName: 'pipeline', operator: 'EQ', value: pipelineId }] }],
      properties: ['dealstage', 'pipeline', 'createdate', ...fechas],
      limit: POR_PAGINA,
      ...(after ? { after } : {}),
    };
    const r = await pedir('hubspot', 'POST', '/crm/objects/' + V + '/deals/search', cuerpo);
    if (r.estado !== 200) throw new Error('HubSpot respondió ' + r.estado + ' al buscar negocios.');
    for (const n of r.datos.results || []) negocios.push({ id: n.id, properties: n.properties || {} });
    after = r.datos.paging?.next?.after;
    if (!after) return negocios;
  }
  throw new Error('Más de ' + MAX_PAGINAS * POR_PAGINA + ' negocios: el cuadre no sigue con una lista incompleta.');
}

export async function indicadoresPorApi(pedir, baseId) {
  const filas = [];
  let offset = '';
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const r = await pedir('airtable', 'GET', '/v0/' + baseId + '/Indicadores?pageSize=100' + (offset ? '&offset=' + encodeURIComponent(offset) : ''));
    if (r.estado !== 200) throw new Error('Airtable respondió ' + r.estado + ' al leer Indicadores.');
    filas.push(...(r.datos.records || []));
    offset = r.datos.offset || '';
    if (!offset) return filas;
  }
  throw new Error('Más de ' + MAX_PAGINAS * 100 + ' filas en Indicadores: el cuadre no sigue con una lista incompleta.');
}

// Mismo cálculo que el bloque principal de cuadre.mjs, con los datos traídos por la API.
export async function cuadrePorApi({ pedir, etapas, pipelineId = 'default', baseId, fecha }) {
  const negocios = await negociosPorApi(pedir, etapas, pipelineId);
  const filas = await indicadoresPorApi(pedir, baseId);
  const recalculo = recalcular({ hubspot: { negocios } }, etapas, pipelineId);
  const fechas = [...new Set(filas.map((r) => r.fields.Fecha).filter(Boolean))].sort();
  const corte = fecha || fechas[fechas.length - 1] || null;
  if (!corte) return { fecha: null, cifras: 0, diferencias: [], recalculo, sin_indicadores: true };
  const delCorte = filas.filter((r) => r.fields.Fecha === corte);
  const { diferencias, cifras } = compararIndicadores(indicadoresDesdeAirtable(delCorte, etapas), recalculo, { campos: CAMPOS_AIRTABLE, conTotal: false });
  return { fecha: corte, cifras, diferencias, recalculo };
}

export function leerEtapas() {
  return JSON.parse(readFileSync(new URL('../config/etapas.json', import.meta.url), 'utf8'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const valor = (bandera) => { const i = args.indexOf(bandera); return i >= 0 ? args[i + 1] : undefined; };
  const real = args.includes('--cuentas-reales');
  const simulado = args.includes('--simulador');
  if (real === simulado) {
    console.log('Diga contra qué corre: --simulador (con el simulador encendido) o --cuentas-reales (lee .env).');
    process.exit(2);
  }
  let destinos;
  let pipelineId = 'default';
  let baseId;
  if (simulado) {
    const sim = valor('--sim-url') || 'http://127.0.0.1:5710';
    if (!['127.0.0.1', 'localhost'].includes(new URL(sim).hostname)) {
      console.log('--sim-url tiene que ser de esta máquina (127.0.0.1 o localhost).');
      process.exit(2);
    }
    destinos = { hubspot: { base: sim + '/hubspot', token: 'simulador-hubspot' }, airtable: { base: sim + '/airtable', token: 'simulador-airtable' } };
    baseId = BASE_SIMULADA;
  } else {
    cargarEntorno();
    const faltan = ['HUBSPOT_BASE_URL', 'HUBSPOT_TOKEN', 'AIRTABLE_BASE_URL', 'AIRTABLE_TOKEN', 'AIRTABLE_BASE_ID'].filter((n) => !process.env[n]);
    if (faltan.length) {
      console.log('Faltan en .env: ' + faltan.join(', '));
      process.exit(2);
    }
    destinos = { hubspot: { base: process.env.HUBSPOT_BASE_URL, token: process.env.HUBSPOT_TOKEN }, airtable: { base: process.env.AIRTABLE_BASE_URL, token: process.env.AIRTABLE_TOKEN } };
    pipelineId = process.env.HUBSPOT_PIPELINE_ID || 'default';
    baseId = process.env.AIRTABLE_BASE_ID;
  }
  const { pedir, llamadas } = crearPedidor(destinos);
  try {
    const r = await cuadrePorApi({ pedir, etapas: leerEtapas(), pipelineId, baseId, fecha: valor('--fecha') });
    if (r.sin_indicadores) console.log('Airtable/Indicadores no tiene filas: primero hay que correr el reporte (flujo 03).');
    else console.log('Corte ' + r.fecha + ': ' + r.cifras + ' cifras revisadas, ' + r.diferencias.length + ' diferencias. Negocios en el pipeline: ' + r.recalculo.total_negocios + '.');
    for (const d of r.diferencias) console.log('  ' + JSON.stringify(d));
    console.log('Llamadas: HubSpot ' + llamadas.hubspot + ', Airtable ' + llamadas.airtable + ' (solo lecturas).');
    process.exitCode = r.sin_indicadores || r.diferencias.length ? 1 : 0;
  } catch (e) {
    console.log('El cuadre no terminó: ' + e.message);
    console.log('Llamadas hechas: HubSpot ' + llamadas.hubspot + ', Airtable ' + llamadas.airtable + '.');
    process.exitCode = 1;
  }
}
