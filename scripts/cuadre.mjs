// Cuadre: recalcula las cifras del informe directamente del estado del simulador, con un código
// escrito aparte del que usa n8n (src/seguimiento.js). Si las dos cuentas no dan igual, algo está mal.
// Uso: node scripts/cuadre.mjs [AAAA-MM-DD]   (con el simulador encendido; compara contra Airtable/Indicadores)

// Lleva las filas de Airtable/Indicadores a la forma del recálculo. Una etapa sin fila queda fuera y sale como diferencia.
export function indicadoresDesdeAirtable(filas, etapasConfig) {
  return {
    etapas: etapasConfig.etapas.flatMap((e) => {
      const fila = filas.find((x) => x.fields.Etapa === e.nombre);
      if (!fila) return [];
      const f = fila.fields;
      return [{ clave: e.clave, conteo: f.Hoy_en_etapa ?? null, llegaron: f.Llegaron ?? null, conversion: f.Conversion ?? null, mediana_dias: f.Mediana_dias ?? null }];
    }),
  };
}
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const DIA_MS = 24 * 60 * 60 * 1000;

export function recalcular(estadoSimulador, etapasConfig, pipelineId = 'default') {
  // Un negocio sin properties no tiene pipeline: queda fuera (y, si n8n lo contó, sale como diferencia en el total).
  const negocios = estadoSimulador.hubspot.negocios.filter((n) => (n.properties || {}).pipeline === pipelineId);
  const orden = etapasConfig.etapas.map((e) => e.hubspot_id);
  const enEmbudo = etapasConfig.etapas.filter((e) => e.embudo).map((e) => e.hubspot_id);
  const salida = {};
  for (const id of orden) {
    salida[id] = { conteo: 0, llegaron: null, conversion: null, duraciones: [], fechas_invertidas: 0 };
  }
  // Negocios en una etapa que no está en config/etapas.json: no se cuentan en ninguna fila y salen como diferencia.
  const fueraDeConfig = {};
  for (const n of negocios) {
    const p = n.properties;
    if (salida[p.dealstage]) salida[p.dealstage].conteo += 1;
    else fueraDeConfig[p.dealstage] = (fueraDeConfig[p.dealstage] || 0) + 1;
    for (const id of orden) {
      const entro = p['hs_v2_date_entered_' + id];
      const salio = p['hs_v2_date_exited_' + id];
      const dias = (new Date(salio) - new Date(entro)) / DIA_MS;
      if (entro && salio && Number.isFinite(dias)) {
        // Mismo criterio que src/seguimiento.js: una duración negativa no entra a la mediana.
        if (dias >= 0) salida[id].duraciones.push(dias);
        else salida[id].fechas_invertidas += 1;
      }
    }
  }
  // Llegó a una etapa del embudo quien tiene fecha de entrada en ella o en alguna posterior del embudo.
  let anterior = null;
  for (let i = 0; i < enEmbudo.length; i++) {
    const id = enEmbudo[i];
    let cuenta = 0;
    for (const n of negocios) {
      let llego = false;
      for (let j = i; j < enEmbudo.length && !llego; j++) {
        if (n.properties['hs_v2_date_entered_' + enEmbudo[j]] || n.properties.dealstage === enEmbudo[j]) llego = true;
      }
      if (llego) cuenta += 1;
    }
    salida[id].llegaron = cuenta;
    if (anterior !== null) salida[id].conversion = anterior === 0 ? null : Math.round((cuenta / anterior) * 1000) / 1000;
    anterior = cuenta;
  }
  const filas = etapasConfig.etapas.map((e) => {
    const d = salida[e.hubspot_id].duraciones.slice().sort((a, b) => a - b);
    let med = null;
    if (d.length % 2 === 1) med = d[(d.length - 1) / 2];
    else if (d.length) med = (d[d.length / 2 - 1] + d[d.length / 2]) / 2;
    return {
      clave: e.clave,
      conteo: salida[e.hubspot_id].conteo,
      llegaron: salida[e.hubspot_id].llegaron,
      conversion: salida[e.hubspot_id].conversion,
      mediana_dias: med === null ? null : Math.round(med * 10) / 10,
      salieron: d.length,
      fechas_invertidas: salida[e.hubspot_id].fechas_invertidas,
    };
  });
  return { total_negocios: negocios.length, etapas: filas, etapas_fuera_de_config: fueraDeConfig };
}

// Compara cifra por cifra. Devuelve la lista de diferencias (vacía si todo cuadra) y cuántas cifras revisó.
// campos y conTotal: qué se compara. Contra Airtable solo se comparan las cifras que Airtable guarda
// (no el total ni «salieron»): compararlas sería comparar el recálculo consigo mismo.
export const CAMPOS_AIRTABLE = ['conteo', 'llegaron', 'conversion', 'mediana_dias'];
export function compararIndicadores(calculoN8n, recalculo, { campos = ['conteo', 'llegaron', 'conversion', 'mediana_dias', 'salieron'], conTotal = true } = {}) {
  const diferencias = [];
  let cifras = 0;
  // null (no hay cifra) solo es igual a null: Number(null) da 0 y haría pasar un 0 contra un vacío.
  const igual = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(Number(a) - Number(b)) < 1e-9);
  if (conTotal) cifras += 1;
  if (conTotal && calculoN8n.total_negocios !== recalculo.total_negocios) diferencias.push({ cifra: 'total_negocios', n8n: calculoN8n.total_negocios, recalculo: recalculo.total_negocios });
  for (const r of recalculo.etapas) {
    const n = calculoN8n.etapas.find((e) => e.clave === r.clave);
    for (const campo of campos) {
      cifras += 1;
      if (!n || !igual(n[campo], r[campo])) diferencias.push({ etapa: r.clave, cifra: campo, n8n: n ? n[campo] : '(falta)', recalculo: r[campo] });
    }
  }
  for (const [etapa, cuantos] of Object.entries(recalculo.etapas_fuera_de_config || {})) {
    diferencias.push({ etapa, cifra: 'negocios en una etapa que no está en config/etapas.json', n8n: '(no los cuenta)', recalculo: cuantos });
  }
  return { diferencias, cifras };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const etapas = JSON.parse(readFileSync(new URL('../config/etapas.json', import.meta.url), 'utf8'));
  const sim = process.env.SIM_URL || 'http://127.0.0.1:5710';
  const estado = await (await fetch(sim + '/__sim/estado')).json();
  const recalculo = recalcular(estado, etapas, process.env.HUBSPOT_PIPELINE_ID || 'default');
  const indicadores = estado.airtable.tablas.find((t) => t.name === 'Indicadores');
  const fechas = [...new Set(indicadores.registros.map((r) => r.fields.Fecha))].sort();
  const fecha = process.argv[2] || fechas[fechas.length - 1];
  const filas = indicadores.registros.filter((r) => r.fields.Fecha === fecha);
  const { diferencias, cifras } = compararIndicadores(indicadoresDesdeAirtable(filas, etapas), recalculo, { campos: CAMPOS_AIRTABLE, conTotal: false });
  console.log('Corte ' + fecha + ': ' + cifras + ' cifras revisadas, ' + diferencias.length + ' diferencias.');
  for (const d of diferencias) console.log('  ' + JSON.stringify(d));
  process.exitCode = diferencias.length ? 1 : 0;
}
