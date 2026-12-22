// Prueba de punta a punta: simulador + receptor de correo + n8n de verdad.
// 1) 60 solicitudes ficticias por el webhook, fila por fila contra la columna «esperado».
// 2) Idempotencia: el mismo lote otra vez no crea contactos, negocios ni correos de más.
// 3) Envío simultáneo: la misma solicitud dos veces a la vez deja un solo contacto y un solo negocio.
// 4) Fallos: con 429, 500 y tiempo de espera inyectados no se pierde nada.
// 5) Seguimiento: con fechas simuladas, cada recordatorio sale una sola vez y máximo 2.
// 6) Cuadre: cada cifra del informe se recalcula aparte desde el estado del simulador.
// 7) Casos borde: otra cohorte, el último cupo a la vez, Airtable que falla tras crear el negocio, un duplicado que actualiza
//    y quien se retira (libera su cupo y, si vuelve, va a revisión).
// 8) Privacidad en disco: con n8n apagado y su base compactada, no queda ningún byte de quien no autorizó.
// Uso: npm run e2e
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { leerCsv, fechaEspanolAIso } from './lib/csv.mjs';
import { VERSION_N8N } from './lib/n8n.mjs';
import { levantarDemo, sim, webhook, RAIZ, BANDEJA, ENTORNO_DEMO } from './lib/demo.mjs';
import { recalcular, compararIndicadores, indicadoresDesdeAirtable, CAMPOS_AIRTABLE } from './cuadre.mjs';

const RETRASO_BUSQUEDA_MS = 1000; // la búsqueda de HubSpot ve los cambios con retraso
const etapas = JSON.parse(readFileSync(join(RAIZ, 'config/etapas.json'), 'utf8'));
const inicio = Date.now();
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[' + ((Date.now() - inicio) / 1000).toFixed(0).padStart(4) + ' s]', ...a);

const CAMPOS = ['nombres', 'apellidos', 'correo', 'celular', 'ciudad', 'cohorte', 'situacion', 'experiencia', 'financia', 'autoriza_datos'];
const cuerpoDe = (fila) => Object.fromEntries(CAMPOS.map((c) => [c, fila[c]]));
const correoNormal = (c) => String(c || '').trim().toLowerCase();

async function enviarFila(fila) {
  await sim('POST', '/__sim/reloj', { ahora: fechaEspanolAIso(fila.fecha) });
  return webhook('solicitud', cuerpoDe(fila));
}

function leerBandeja(carpeta) {
  const archivo = join(carpeta, 'bandeja.jsonl');
  if (!existsSync(archivo)) return [];
  return readFileSync(archivo, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// Airtable simulado, con el mismo token que usan los flujos en la demo.
async function airtable(metodo, ruta, cuerpo) {
  const r = await fetch(ENTORNO_DEMO.AIRTABLE_BASE_URL + '/v0/' + ENTORNO_DEMO.AIRTABLE_BASE_ID + ruta, { method: metodo, headers: { authorization: 'Bearer ' + ENTORNO_DEMO.AIRTABLE_TOKEN, 'content-type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  return r.json();
}

const esConfirmacion = (m) => m.asunto.startsWith('Recibimos tu solicitud');
const esRecordatorio = (m) => / sigue abierta /.test(m.asunto);
const esResumen = (m) => m.asunto.startsWith('Resumen de admisiones');

// Revisa una fila contra lo esperado mirando la respuesta, HubSpot, Airtable y la bandeja.
function revisarFila(fila, respuesta, estado, correos) {
  const fallas = [];
  const correo = correoNormal(fila.correo);
  const [tipo, detalle] = fila.esperado.split(':');
  const contactos = estado.hubspot.contactos.filter((c) => c.properties.email === correo);
  const negocios = estado.hubspot.negocios.filter((n) => String(n.properties.clave_solicitud || '').startsWith(correo + '|'));
  const aspirantes = estado.airtable.tablas.find((t) => t.name === 'Aspirantes').registros.filter((r) => r.fields.Correo === correo);
  const revision = estado.airtable.tablas.find((t) => t.name === 'Revision_manual').registros;
  const confirmaciones = correos.filter((m) => esConfirmacion(m) && m.para.includes(correo));
  if (tipo === 'nuevo' || tipo === 'duplicado') {
    if (respuesta.estado !== 'recibida') fallas.push('respuesta ' + respuesta.estado + ' ' + JSON.stringify(respuesta.motivos || respuesta.crudo || ''));
    if (tipo === 'nuevo' && respuesta.duplicado !== false) fallas.push('se marcó como duplicado');
    if (tipo === 'duplicado' && respuesta.duplicado !== true) fallas.push('no se reconoció como duplicado');
    if (tipo === 'nuevo' && respuesta.calificacion !== detalle) fallas.push('calificación ' + respuesta.calificacion + ' y se esperaba ' + detalle);
    if (contactos.length !== 1) fallas.push(contactos.length + ' contactos en HubSpot');
    if (negocios.length !== 1) fallas.push(negocios.length + ' negocios en HubSpot');
    if (negocios[0] && contactos[0] && !(negocios[0].asociaciones || []).includes(contactos[0].id)) fallas.push('negocio sin asociar al contacto');
    if (tipo === 'nuevo' && contactos[0] && contactos[0].properties.calificacion !== detalle) fallas.push('HubSpot tiene calificación ' + contactos[0].properties.calificacion);
    if (aspirantes.length !== 1) fallas.push(aspirantes.length + ' filas en Airtable/Aspirantes');
    if (confirmaciones.length !== 1) fallas.push(confirmaciones.length + ' correos de confirmación');
  } else if (tipo === 'revision') {
    if (respuesta.estado !== 'en_revision') fallas.push('respuesta ' + respuesta.estado);
    if (!(respuesta.motivos || []).includes(detalle)) fallas.push('motivos ' + JSON.stringify(respuesta.motivos));
    if (contactos.length) fallas.push('entró a HubSpot y no debía');
    if (negocios.length) fallas.push('tiene negocio y no debía');
    if (confirmaciones.length) fallas.push('recibió confirmación y no debía');
    const filaRevision = revision.filter((r) => String(r.fields.Motivo || '').split(', ').includes(detalle));
    if (!filaRevision.length) fallas.push('no está en Revision_manual');
    if (detalle === 'sin_autorizacion' && filaRevision.some((r) => r.fields.Correo || /@/.test(r.fields.Datos || ''))) fallas.push('guardó datos personales sin autorización');
  } else fallas.push('esperado desconocido: ' + fila.esperado);
  return fallas;
}

function contar(estado, correos) {
  return {
    contactos: estado.hubspot.contactos.length,
    negocios: estado.hubspot.negocios.length,
    aspirantes: estado.airtable.tablas.find((t) => t.name === 'Aspirantes').registros.length,
    revision: estado.airtable.tablas.find((t) => t.name === 'Revision_manual').registros.length,
    confirmaciones: correos.filter(esConfirmacion).length,
  };
}

// Mueve negocios por el embudo con fechas fijas (lo que haría el equipo en el tablero de HubSpot).
function planDeMovimientos(negocios) {
  const ids = Object.fromEntries(etapas.etapas.map((e) => [e.clave, e.hubspot_id]));
  const plan = [];
  negocios
    .slice()
    .sort((a, b) => Number(a.id) - Number(b.id))
    .forEach((n, i) => {
      const creado = Date.parse(n.properties.createdate);
      let t = creado;
      const mover = (clave, dias) => {
        t += dias * 86400000 + 3 * 3600000;
        plan.push({ id: n.id, etapa: ids[clave], fecha: new Date(t).toISOString() });
      };
      if (i % 5 === 0) return; // se queda en «Solicitud recibida»
      mover('contactado', 1 + (i % 4));
      if (i % 7 === 0) return mover('no_continua', 2 + (i % 3));
      if (i % 3 === 0) return; // se queda en «Contactado»
      mover('pago_pendiente', 2 + (i % 5));
      if (i % 2 === 0) mover('matriculado', 1 + (i % 6));
    });
  // Solo lo que ya pasó antes del primer día de seguimiento.
  return plan.filter((m) => m.fecha < '2027-01-11T00:00:00.000Z');
}

// Oráculo del seguimiento, escrito aparte de src/seguimiento.js.
function recordatoriosEsperados(estado, hoy, registroPrevio) {
  const abiertas = new Set(etapas.etapas.filter((e) => e.abierta).map((e) => e.hubspot_id));
  const dia = (iso) => new Date(Date.parse(iso) - 5 * 3600000).toISOString().slice(0, 10);
  const dias = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  const salen = [];
  for (const n of estado.hubspot.negocios) {
    const p = n.properties;
    if (!abiertas.has(p.dealstage)) continue;
    const previos = registroPrevio[n.id] || [];
    if (previos.length >= etapas.maximo_recordatorios) continue;
    const entrada = dia(p['hs_v2_date_entered_' + p.dealstage]);
    const ultimo = previos.length ? previos[previos.length - 1] : null;
    const base = ultimo && ultimo > entrada ? ultimo : entrada;
    if (ultimo === hoy) continue;
    if (dias(base, hoy) > etapas.dias_quieto_para_recordar) salen.push(n.id);
  }
  return salen;
}

// Lee la base de datos de n8n (SQLite) sin tocarla: cuántas ejecuciones del flujo 01 quedaron guardadas
// y cuántas guardan alguno de estos correos.
function historialN8n(carpeta, correos) {
  try {
    const db = new DatabaseSync(join(carpeta, '.n8n', 'database.sqlite'), { readOnly: true });
    try {
      const ejecuciones = db.prepare('SELECT count(*) AS n FROM execution_entity WHERE "workflowId" = ?').get('EmbudoEntrada001').n;
      let filas = 0;
      for (const c of correos) filas += db.prepare('SELECT count(*) AS n FROM execution_data WHERE data LIKE ?').get('%' + c + '%').n;
      return { ejecuciones_entrada_guardadas: Number(ejecuciones), filas_con_esos_correos: filas };
    } finally {
      db.close();
    }
  } catch (e) {
    return { error: e.message };
  }
}

// Busca los datos de quien no autorizó byte por byte en todos los archivos de la carpeta de n8n (base, -wal,
// bitácoras), también en las páginas libres que SQLite no borra. Devuelve en qué archivos aparece cada dato.
function buscarEnBruto(carpeta, terminos) {
  const recorrer = (d) => readdirSync(d).flatMap((f) => { const r = join(d, f); return statSync(r).isDirectory() ? recorrer(r) : [r]; });
  const hallazgos = [];
  for (const archivo of recorrer(carpeta)) {
    const bytes = readFileSync(archivo);
    for (const t of terminos) {
      if (bytes.includes(Buffer.from(t, 'utf8')) || bytes.includes(Buffer.from(t, 'utf16le'))) hallazgos.push({ archivo: archivo.slice(carpeta.length + 1), dato: t });
    }
  }
  return {
    textos_encontrados: new Set(hallazgos.map((h) => h.dato)).size,
    archivos: [...new Set(hallazgos.map((h) => h.archivo.replace(/\\/g, '/')))].sort(),
  };
}

// Con n8n apagado: pasa el -wal a la base, deja el modo de diario normal (borra el -wal) y compacta (VACUUM),
// que reescribe el archivo sin las páginas libres. n8n vuelve a poner el modo WAL cuando arranca.
async function compactarBaseN8n(carpeta) {
  const ruta = join(carpeta, '.n8n', 'database.sqlite');
  for (let intento = 1; ; intento++) {
    try {
      const db = new DatabaseSync(ruta);
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE; VACUUM;');
      } finally {
        db.close();
      }
      return;
    } catch (e) {
      if (intento >= 10) throw e; // Windows puede tardar en soltar el archivo después de cerrar n8n
      await esperar(1000);
    }
  }
}

async function main() {
  const resultado = { version_n8n: VERSION_N8N, fecha: new Date().toISOString(), pasos: {} };
  const demo = await levantarDemo({ nombre: 'e2e', retrasoBusquedaMs: RETRASO_BUSQUEDA_MS, log });
  const bandeja = BANDEJA;
  let exito = false;
  let apagado = false;
  try {

    // ---------- 1) las 60 filas ----------
    const filas = leerCsv(readFileSync(join(RAIZ, 'datos/solicitudes_ficticias.csv'), 'utf8'));
    const respuestas = [];
    for (const fila of filas) respuestas.push(await enviarFila(fila));
    await esperar(300);
    let estado = await sim('GET', '/__sim/estado');
    let correos = leerBandeja(bandeja);
    const detalle = filas.map((f, i) => ({ id: f.id, caso: f.caso, esperado: f.esperado, respuesta: respuestas[i].estado, fallas: revisarFila(f, respuestas[i], estado, correos) }));
    const filasOk = detalle.filter((d) => !d.fallas.length).length;
    const esperadoTotales = {
      contactos: filas.filter((f) => f.esperado.startsWith('nuevo')).length,
      negocios: filas.filter((f) => f.esperado.startsWith('nuevo')).length,
      aspirantes: filas.filter((f) => f.esperado.startsWith('nuevo')).length,
      revision: filas.filter((f) => f.esperado.startsWith('revision')).length,
      confirmaciones: filas.filter((f) => f.esperado.startsWith('nuevo')).length,
    };
    const totales1 = contar(estado, correos);
    const totalesOk = JSON.stringify(totales1) === JSON.stringify(esperadoTotales);
    resultado.pasos.filas = { total: filas.length, como_se_esperaba: filasOk, totales: totales1, totales_esperados: esperadoTotales, totales_ok: totalesOk, detalle };
    log('Filas: ' + filasOk + '/' + filas.length + ' como se esperaba · totales ' + JSON.stringify(totales1) + (totalesOk ? ' OK' : ' NO CUADRAN'));

    // ---------- 2) idempotencia ----------
    await sim('POST', '/__sim/reloj', { ahora: '2027-01-06T14:00:00.000Z' });
    const segundas = [];
    for (const fila of filas) segundas.push(await webhook('solicitud', cuerpoDe(fila)));
    await esperar(300);
    estado = await sim('GET', '/__sim/estado');
    correos = leerBandeja(bandeja);
    const totales2 = contar(estado, correos);
    const respuestasCoherentes = filas.every((f, i) => (f.esperado.startsWith('revision') ? segundas[i].estado === 'en_revision' : segundas[i].estado === 'recibida' && segundas[i].duplicado === true));
    // Sin autorización no se guarda nada que identifique a la persona (la clave es al azar): cada reenvío deja
    // otra fila en la cola, sin datos. Todo lo demás tiene que quedar igual.
    const sinAutorizacion = filas.filter((f) => f.esperado === 'revision:sin_autorizacion').length;
    const esperado2 = { ...totales1, revision: totales1.revision + sinAutorizacion };
    const filasSinDatos = estado.airtable.tablas.find((t) => t.name === 'Revision_manual').registros.filter((r) => String(r.fields.Clave || '').startsWith('sin-autorizacion-'));
    const colaSinDatos = filasSinDatos.length === 2 * sinAutorizacion && filasSinDatos.every((r) => !r.fields.Correo && !/@/.test(r.fields.Datos || ''));
    const idempotenciaOk = JSON.stringify(totales2) === JSON.stringify(esperado2) && respuestasCoherentes && colaSinDatos;
    resultado.pasos.idempotencia = { ok: idempotenciaOk, antes: totales1, despues: totales2, esperado: esperado2, filas_nuevas_sin_autorizacion: sinAutorizacion, cola_sin_datos: colaSinDatos, respuestas_coherentes: respuestasCoherentes };
    log('Idempotencia: ' + (idempotenciaOk ? 'OK' : 'FALLA') + ' · después del segundo envío ' + JSON.stringify(totales2));

    // ---------- 2b) privacidad: n8n no guarda en su historial lo que mandó quien no autorizó ----------
    const correosSinAutorizacion = filas.filter((f) => f.esperado === 'revision:sin_autorizacion').map((f) => correoNormal(f.correo)).filter(Boolean);
    await esperar(1000);
    const historial = historialN8n(demo.carpetaN8n, correosSinAutorizacion);
    // En bruto: SQLite no borra los bytes de una fila borrada, quedan en páginas libres y en el -wal hasta que se
    // compacta la base. Se mide aquí (con n8n andando) y otra vez al final, con n8n apagado y la base compactada.
    // Cada dato como llegó, en minúsculas, con escapes \u de JSON y, el celular, también solo con sus 10 dígitos.
    const conEscapes = (t) => t.replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    const terminosSinAutorizacion = [...new Set(filas.filter((f) => f.esperado === 'revision:sin_autorizacion')
      .flatMap((f) => [f.correo, f.celular, f.celular.replace(/\D/g, '').slice(-10), f.apellidos, f.apellidos.toLowerCase(), conEscapes(f.apellidos)])
      .filter(Boolean))];
    const enBrutoAndando = buscarEnBruto(demo.carpetaN8n, terminosSinAutorizacion);
    const privacidadOk = !historial.error && historial.ejecuciones_entrada_guardadas === 0 && historial.filas_con_esos_correos === 0 && correosSinAutorizacion.length > 0;
    resultado.pasos.privacidad = { ok: privacidadOk, correos_buscados: correosSinAutorizacion.length, ...historial, textos_buscados_en_bruto: terminosSinAutorizacion.length, en_bruto_con_n8n_andando: enBrutoAndando };
    log('Privacidad: ' + (privacidadOk ? 'OK' : 'FALLA') + ' · historial de n8n ' + JSON.stringify(historial) + ' · en bruto, con n8n andando: ' + enBrutoAndando.textos_encontrados + ' de ' + terminosSinAutorizacion.length + ' textos buscados, en ' + JSON.stringify(enBrutoAndando.archivos));

    // ---------- 3) envío simultáneo ----------
    const extra = leerCsv(readFileSync(join(RAIZ, 'datos/solicitudes_fallos.csv'), 'utf8'));
    const simultanea = extra.find((f) => f.caso === 'envio_simultaneo');
    await sim('POST', '/__sim/reloj', { ahora: fechaEspanolAIso(simultanea.fecha) });
    const dobles = await Promise.all([webhook('solicitud', cuerpoDe(simultanea)), webhook('solicitud', cuerpoDe(simultanea))]);
    await esperar(300);
    estado = await sim('GET', '/__sim/estado');
    correos = leerBandeja(bandeja);
    const fallasSimultaneo = revisarFila({ ...simultanea, esperado: 'duplicado' }, dobles.find((d) => d.duplicado) || dobles[1], estado, correos);
    const unoNuevo = dobles.filter((d) => d.estado === 'recibida' && d.duplicado === false).length === 1;
    const simultaneoOk = !fallasSimultaneo.length && unoNuevo;
    resultado.pasos.envio_simultaneo = { ok: simultaneoOk, respuestas: dobles, fallas: fallasSimultaneo };
    log('Envío simultáneo: ' + (simultaneoOk ? 'OK' : 'FALLA ' + JSON.stringify(fallasSimultaneo) + JSON.stringify(dobles)));

    // ---------- 4) fallos ----------
    const reglas = [
      { servicio: 'hubspot', metodo: 'POST', ruta: '/contacts/search', tipo: '429', veces: 2 },
      { servicio: 'airtable', metodo: 'GET', ruta: '/Cohortes', tipo: '500', veces: 1 },
      { servicio: 'hubspot', metodo: 'POST', ruta: '/deals/batch/read', tipo: '500', veces: 2 },
      { servicio: 'airtable', metodo: 'PATCH', ruta: '/Aspirantes', tipo: '429', veces: 2 },
      { servicio: 'hubspot', metodo: 'POST', ruta: '/objects/2026-09/deals', tipo: 'timeout', veces: 1 },
    ];
    const inyectados = reglas.reduce((s, r) => s + r.veces, 0);
    await sim('POST', '/__sim/fallos', { reglas });
    const pasajeras = extra.filter((f) => f.caso === 'fallo_pasajero');
    const respPasajeras = [];
    for (const fila of pasajeras) respPasajeras.push(await enviarFila(fila));
    const estadoFallos = await sim('GET', '/__sim/fallos');
    const aplicados = Object.values(estadoFallos.aplicados).reduce((a, b) => a + b, 0);
    await sim('DELETE', '/__sim/fallos');
    // Un fallo que no se arregla solo: HubSpot devuelve 500 en todos los intentos.
    const persistente = extra.find((f) => f.caso === 'fallo_persistente');
    await sim('POST', '/__sim/fallos', { reglas: [{ servicio: 'hubspot', metodo: 'POST', ruta: '/contacts/search', tipo: '500', veces: 10 }] });
    const [esperadoPrimero, esperadoDespues] = persistente.esperado.split('>');
    const respPersistente = await enviarFila(persistente);
    await sim('DELETE', '/__sim/fallos');
    estado = await sim('GET', '/__sim/estado');
    correos = leerBandeja(bandeja);
    const fallasPasajeras = pasajeras.map((f, i) => revisarFila(f, respPasajeras[i], estado, correos)).flat();
    const enCola = estado.airtable.tablas.find((t) => t.name === 'Revision_manual').registros.filter((r) => r.fields.Motivo === 'error_tecnico' && r.fields.Correo === correoNormal(persistente.correo));
    const persistenteVisible = esperadoPrimero === 'revision:error_tecnico' && respPersistente.estado === 'en_revision' && enCola.length === 1;
    // Cuando HubSpot vuelve, la misma solicitud entra normal.
    const reintento = await enviarFila(persistente);
    estado = await sim('GET', '/__sim/estado');
    correos = leerBandeja(bandeja);
    const fallasReintento = revisarFila({ ...persistente, esperado: esperadoDespues }, reintento, estado, correos);
    const fallosOk = !fallasPasajeras.length && aplicados === inyectados && persistenteVisible && !fallasReintento.length;
    resultado.pasos.fallos = {
      ok: fallosOk, fallos_inyectados: inyectados, fallos_aplicados: aplicados, detalle_aplicados: estadoFallos.aplicados,
      pasajeras: { total: pasajeras.length, fallas: fallasPasajeras },
      persistente: { respuesta: respPersistente.estado, en_cola_visible: enCola.length, al_volver_hubspot: reintento.estado, fallas: fallasReintento },
    };
    log('Fallos: ' + (fallosOk ? 'OK' : 'FALLA') + ' · ' + aplicados + '/' + inyectados + ' fallos aplicados, ' + pasajeras.length + ' solicitudes completas; el fallo persistente quedó en Revision_manual y entró al reintentar');

    // ---------- 5) seguimiento ----------
    const plan = planDeMovimientos(estado.hubspot.negocios);
    for (const m of plan) await sim('POST', '/__sim/hubspot/negocios/' + m.id + '/etapa', { etapa: m.etapa, fecha: m.fecha });
    await esperar(RETRASO_BUSQUEDA_MS + 200);
    const dias = ['2027-01-12', '2027-01-12', '2027-01-13', '2027-01-16', '2027-01-17', '2027-01-21', '2027-01-25', '2027-01-25'];
    const registro = {}; // id -> fechas de recordatorio
    const corridas = [];
    let seguimientoOk = true;
    for (const hoy of dias) {
      estado = await sim('GET', '/__sim/estado');
      const esperados = recordatoriosEsperados(estado, hoy, registro).sort();
      const antes = leerBandeja(bandeja).length;
      await sim('POST', '/__sim/reloj', { ahora: hoy + 'T13:00:00.000Z' });
      const r = await webhook('seguimiento', { hoy });
      await esperar(200); // sin esperar el retraso de la búsqueda: la siguiente corrida la ve atrasada a propósito
      const nuevos = leerBandeja(bandeja).slice(antes);
      const recordatorios = nuevos.filter(esRecordatorio);
      const negociosRecordados = recordatorios.map((m) => m.asunto.match(/solicitud (\d+) sigue/)[1]).sort();
      for (const id of negociosRecordados) (registro[id] ||= []).push(hoy);
      const resumenes = nuevos.filter(esResumen).length;
      const yaHuboResumen = corridas.some((c) => c.hoy === hoy && c.resumenes === 1);
      const ok = JSON.stringify(negociosRecordados) === JSON.stringify(esperados) && resumenes === (yaHuboResumen ? 0 : 1) && r.recordatorios_enviados === esperados.length;
      if (!ok) seguimientoOk = false;
      corridas.push({ hoy, esperados: esperados.length, enviados: negociosRecordados.length, resumenes, ok, respuesta: r });
      log('Seguimiento ' + hoy + ': ' + negociosRecordados.length + ' recordatorios (esperados ' + esperados.length + '), ' + resumenes + ' resumen' + (ok ? '' : '  <- NO CUADRA'));
    }
    estado = await sim('GET', '/__sim/estado');
    const porNegocio = Object.values(registro);
    const maximo = Math.max(0, ...porNegocio.map((f) => f.length));
    const repetidoMismoDia = porNegocio.some((f) => new Set(f).size !== f.length);
    const hubspotCuadra = estado.hubspot.negocios.every((n) => Number(n.properties.recordatorios_enviados || 0) === (registro[n.id] || []).length);
    seguimientoOk = seguimientoOk && maximo <= etapas.maximo_recordatorios && !repetidoMismoDia && hubspotCuadra && porNegocio.length > 0;
    resultado.pasos.seguimiento = {
      ok: seguimientoOk, movimientos_de_etapa: plan.length, corridas, negocios_con_recordatorio: porNegocio.length,
      recordatorios_totales: porNegocio.reduce((s, f) => s + f.length, 0), maximo_por_negocio: maximo, repetido_el_mismo_dia: repetidoMismoDia, contador_en_hubspot_cuadra: hubspotCuadra,
    };
    log('Seguimiento: ' + (seguimientoOk ? 'OK' : 'FALLA') + ' · ' + porNegocio.length + ' negocios recordados, máximo ' + maximo + ' por negocio');

    // ---------- 6) reporte y cuadre ----------
    const corte = '2027-01-25';
    const reporte = await webhook('reporte', { hoy: corte });
    mkdirSync(join(RAIZ, 'informe'), { recursive: true });
    writeFileSync(join(RAIZ, 'informe', 'index.html'), reporte.html, 'utf8');
    estado = await sim('GET', '/__sim/estado');
    const recalculo = recalcular(estado, etapas);
    const contraN8n = compararIndicadores(reporte.indicadores, recalculo);
    const filasAirtable = estado.airtable.tablas.find((t) => t.name === 'Indicadores').registros.filter((r) => r.fields.Fecha === corte);
    // Contra Airtable solo se comparan las cifras que Airtable guarda; una etapa sin fila es una diferencia.
    const contraAirtable = compararIndicadores(indicadoresDesdeAirtable(filasAirtable, etapas), recalculo, { campos: CAMPOS_AIRTABLE, conTotal: false });
    const cuadreOk = !contraN8n.diferencias.length && !contraAirtable.diferencias.length && filasAirtable.length === etapas.etapas.length;
    resultado.pasos.cuadre = { ok: cuadreOk, corte, cifras_revisadas: contraN8n.cifras + contraAirtable.cifras, diferencias: [...contraN8n.diferencias, ...contraAirtable.diferencias], indicadores: reporte.indicadores };
    log('Cuadre: ' + (cuadreOk ? 'OK' : 'FALLA') + ' · ' + (contraN8n.cifras + contraAirtable.cifras) + ' cifras comparadas (informe y Airtable contra el recálculo)');

    // Totales finales para el README (salen de aquí, no a mano).
    const final = await sim('GET', '/__sim/estado');
    const bandejaFinal = leerBandeja(bandeja);
    resultado.totales_finales = {
      ...contar(final, bandejaFinal),
      recordatorios: bandejaFinal.filter(esRecordatorio).length,
      resumenes_equipo: bandejaFinal.filter(esResumen).length,
    };

    // ---------- 7) casos borde (después del informe, para no mover sus cifras) ----------
    await sim('POST', '/__sim/reloj', { ahora: '2027-01-26T14:00:00.000Z' });
    const tabla = (est, nombre) => est.airtable.tablas.find((t) => t.name === nombre).registros;
    const cohorteDe = (est, codigo) => tabla(est, 'Cohortes').find((r) => r.fields.Codigo === codigo);
    const inscritosEn = (est, codigo) => cohorteDe(est, codigo).fields.Aspirantes || [];
    const confirmacionesDe = (correo) => leerBandeja(bandeja).filter((m) => esConfirmacion(m) && m.para.includes(correo)).length;
    // Los que ocupan cupo: inscritos en Airtable menos los que en HubSpot están en «No continúa».
    const etapaRetirado = etapas.etapas.find((e) => e.clave === 'no_continua').hubspot_id;
    const ocupanEn = (est, codigo) => {
      const retirados = new Set(est.hubspot.negocios.filter((n) => n.properties.dealstage === etapaRetirado).map((n) => n.properties.clave_solicitud));
      return inscritosEn(est, codigo).filter((id) => !retirados.has(tabla(est, 'Aspirantes').find((r) => r.id === id).fields.Solicitud)).length;
    };
    // Lo que haría el equipo en Airtable: dejar a una cohorte con un número fijo de cupos libres.
    const dejarLibres = async (codigo, libres) => {
      const est = await sim('GET', '/__sim/estado');
      await airtable('PATCH', '/Cohortes', { records: [{ id: cohorteDe(est, codigo).id, fields: { Cupos: ocupanEn(est, codigo) + libres } }] });
    };
    const yaNuevo = filas.find((f) => f.esperado.startsWith('nuevo'));
    const correoA = correoNormal(yaNuevo.correo);
    const codigoA = String(yaNuevo.cohorte).trim().toUpperCase();
    const codigos = tabla(estado, 'Cohortes').map((r) => r.fields.Codigo);
    const codigoB = codigos.find((c) => c !== codigoA);
    const codigoC = codigos.find((c) => c !== codigoA && c !== codigoB);
    const persona = (n, cohorte) => ({ ...cuerpoDe(yaNuevo), nombres: 'Caso', apellidos: 'Borde ' + n, correo: 'caso.borde.' + n + '@ejemplo.test', celular: '+57 300 000 00' + (90 + n), cohorte });
    const bordes = {};

    // a) La misma persona en otra cohorte: un negocio y una fila de Airtable por cohorte; la primera no pierde su cupo.
    await dejarLibres(codigoB, 3);
    estado = await sim('GET', '/__sim/estado');
    const inscritosA = inscritosEn(estado, codigoA).length;
    const confAntesA = confirmacionesDe(correoA);
    const rA = await webhook('solicitud', { ...cuerpoDe(yaNuevo), cohorte: codigoB });
    estado = await sim('GET', '/__sim/estado');
    const filasA = tabla(estado, 'Aspirantes').filter((r) => r.fields.Correo === correoA);
    const negociosA = estado.hubspot.negocios.filter((n) => String(n.properties.clave_solicitud || '').startsWith(correoA + '|'));
    const enCadaCohorte = [codigoA, codigoB].every((c) => filasA.some((f) => inscritosEn(estado, c).includes(f.id)));
    bordes.otra_cohorte = {
      ok: rA.estado === 'recibida' && rA.duplicado === false && negociosA.length === 2 && filasA.length === 2 && enCadaCohorte && inscritosEn(estado, codigoA).length === inscritosA && confirmacionesDe(correoA) - confAntesA === 1,
      respuesta: rA.estado, negocios: negociosA.length, filas_airtable: filasA.length, una_en_cada_cohorte: enCadaCohorte, inscritos_primera_antes: inscritosA, inscritos_primera_despues: inscritosEn(estado, codigoA).length,
    };

    // b) Dos personas distintas piden el último cupo al mismo tiempo: entra una y la otra va a revisión.
    await dejarLibres(codigoC, 1);
    const ultimo = await Promise.all([webhook('solicitud', persona(1, codigoC)), webhook('solicitud', persona(2, codigoC))]);
    estado = await sim('GET', '/__sim/estado');
    const cohorteC = cohorteDe(estado, codigoC);
    const estadosUltimo = ultimo.map((r) => r.estado).sort();
    bordes.ultimo_cupo = {
      ok: JSON.stringify(estadosUltimo) === JSON.stringify(['en_revision', 'recibida']) && ultimo.some((r) => (r.motivos || []).includes('cohorte_sin_cupo')) && ocupanEn(estado, codigoC) === Number(cohorteC.fields.Cupos),
      respuestas: estadosUltimo, ocupan_cupo: ocupanEn(estado, codigoC), cupos: Number(cohorteC.fields.Cupos),
    };

    // c) Airtable falla después de crear el negocio: queda en revisión y, al reenviar, entra y le llega la confirmación.
    const p3 = persona(3, codigoB);
    await sim('POST', '/__sim/fallos', { reglas: [{ servicio: 'airtable', metodo: 'PATCH', ruta: '/Aspirantes', tipo: '500', veces: 3 }] });
    const rC1 = await webhook('solicitud', p3);
    await sim('DELETE', '/__sim/fallos');
    const rC2 = await webhook('solicitud', p3);
    estado = await sim('GET', '/__sim/estado');
    const negociosC = estado.hubspot.negocios.filter((n) => String(n.properties.clave_solicitud || '').startsWith(p3.correo + '|')).length;
    const filasC = tabla(estado, 'Aspirantes').filter((r) => r.fields.Correo === p3.correo).length;
    bordes.airtable_falla_tras_crear_negocio = {
      ok: rC1.estado === 'en_revision' && (rC1.motivos || []).includes('error_tecnico') && rC2.estado === 'recibida' && negociosC === 1 && filasC === 1 && confirmacionesDe(p3.correo) === 1,
      primera: rC1.estado, al_reenviar: rC2.estado, negocios: negociosC, filas_airtable: filasC, confirmaciones: confirmacionesDe(p3.correo),
    };

    // d) Un duplicado sí actualiza los datos en HubSpot y en Airtable.
    const rD = await webhook('solicitud', { ...cuerpoDe(yaNuevo), ciudad: 'Puerto Carreño' });
    estado = await sim('GET', '/__sim/estado');
    const ciudadHubspot = (estado.hubspot.contactos.find((c) => c.properties.email === correoA) || { properties: {} }).properties.city;
    const ciudadAirtable = (tabla(estado, 'Aspirantes').find((r) => r.fields.Solicitud === correoA + '|' + codigoA) || { fields: {} }).fields.Ciudad;
    bordes.duplicado_actualiza = {
      ok: rD.estado === 'recibida' && rD.duplicado === true && ciudadHubspot === 'Puerto Carreño' && ciudadAirtable === 'Puerto Carreño',
      respuesta: rD.estado, ciudad_hubspot: ciudadHubspot, ciudad_airtable: ciudadAirtable,
    };
    // e) Airtable falla tras crear el negocio y, antes de que la persona reenvíe, otra toma el último cupo.
    //    Al reenviar, ya tiene negocio en HubSpot: se repara su fila en vez de mandarla a revisión por «sin cupo».
    await dejarLibres(codigoC, 1);
    const p4 = persona(4, codigoC);
    const p5 = persona(5, codigoC);
    await sim('POST', '/__sim/fallos', { reglas: [{ servicio: 'airtable', metodo: 'PATCH', ruta: '/Aspirantes', tipo: '500', veces: 3 }] });
    const rE1 = await webhook('solicitud', p4);
    await sim('DELETE', '/__sim/fallos');
    const rE2 = await webhook('solicitud', p5);
    const rE3 = await webhook('solicitud', p4);
    estado = await sim('GET', '/__sim/estado');
    const negociosE = estado.hubspot.negocios.filter((n) => String(n.properties.clave_solicitud || '').startsWith(p4.correo + '|')).length;
    const filasE = tabla(estado, 'Aspirantes').filter((r) => r.fields.Correo === p4.correo).length;
    bordes.reparar_sin_cupo = {
      ok: rE1.estado === 'en_revision' && rE2.estado === 'recibida' && rE3.estado === 'recibida' && negociosE === 1 && filasE === 1 && confirmacionesDe(p4.correo) === 1,
      primera: rE1.estado, otra_persona: rE2.estado, al_reenviar: rE3.estado, motivos_al_reenviar: rE3.motivos || [], negocios: negociosE, filas_airtable: filasE, confirmaciones: confirmacionesDe(p4.correo),
      ocupan_cupo: ocupanEn(estado, codigoC), cupos: Number(cohorteDe(estado, codigoC).fields.Cupos),
    };

    // f) El correo de confirmación falla: queda pendiente y, al reenviar, sí sale (una sola vez).
    await dejarLibres(codigoA, 2);
    const p6 = persona(6, codigoA);
    demo.receptor.rechazar([p6.correo]);
    const rF1 = await webhook('solicitud', p6);
    demo.receptor.rechazar([]);
    const rF2 = await webhook('solicitud', p6);
    const rF3 = await webhook('solicitud', p6);
    estado = await sim('GET', '/__sim/estado');
    const filaF = tabla(estado, 'Aspirantes').filter((r) => r.fields.Correo === p6.correo);
    bordes.confirmacion_falla = {
      ok: rF1.estado === 'en_revision' && (rF1.motivos || []).includes('error_tecnico') && rF2.estado === 'recibida' && rF2.duplicado === false && rF3.estado === 'recibida' && rF3.duplicado === true && filaF.length === 1 && confirmacionesDe(p6.correo) === 1,
      primera: rF1.estado, al_reenviar: rF2.estado + (rF2.duplicado ? ' (duplicado)' : ''), tercera: rF3.estado + (rF3.duplicado ? ' (duplicado)' : ''), filas_airtable: filaF.length, confirmaciones: confirmacionesDe(p6.correo),
    };

    // g) El correo falla en el seguimiento: el recordatorio no se cuenta y el resumen no se da por enviado.
    //    Al correr otra vez el mismo día salen los dos, y los demás negocios no reciben otro.
    const hoyG = '2027-02-15';
    const negocioG = estado.hubspot.negocios.find((n) => String(n.properties.clave_solicitud || '').startsWith(p3.correo + '|'));
    const asuntosG = (desde) => leerBandeja(bandeja).slice(desde);
    await sim('POST', '/__sim/reloj', { ahora: hoyG + 'T13:00:00.000Z' });
    let antesG = leerBandeja(bandeja).length;
    demo.receptor.rechazar([p3.correo, ENTORNO_DEMO.CORREO_EQUIPO]);
    await webhook('seguimiento', { hoy: hoyG });
    demo.receptor.rechazar([]);
    const correos1 = asuntosG(antesG);
    estado = await sim('GET', '/__sim/estado');
    const tras1 = estado.hubspot.negocios.find((n) => n.id === negocioG.id).properties;
    antesG = leerBandeja(bandeja).length;
    const rG2 = await webhook('seguimiento', { hoy: hoyG });
    const correos2 = asuntosG(antesG);
    estado = await sim('GET', '/__sim/estado');
    const tras2 = estado.hubspot.negocios.find((n) => n.id === negocioG.id).properties;
    const recordatoriosG2 = correos2.filter(esRecordatorio);
    bordes.correo_falla_en_seguimiento = {
      ok: Number(tras1.recordatorios_enviados || 0) === 0 && !correos1.some(esResumen) && Number(tras2.recordatorios_enviados || 0) === 1 && tras2.ultimo_recordatorio === hoyG
        && recordatoriosG2.length === 1 && recordatoriosG2[0].asunto.includes('solicitud ' + negocioG.id + ' ') && correos2.filter(esResumen).length === 1,
      contador_tras_fallo: tras1.recordatorios_enviados, ultimo_tras_fallo: tras1.ultimo_recordatorio || null, resumen_en_la_corrida_con_fallo: correos1.filter(esResumen).length,
      recordatorios_segunda_corrida: recordatoriosG2.length, resumen_segunda_corrida: correos2.filter(esResumen).length, contador_final: tras2.recordatorios_enviados, respuesta: rG2,
    };

    // h) Con la cohorte llena, alguien se retira (el equipo mueve su negocio a «No continúa»): entra una persona más, y solo una.
    await sim('POST', '/__sim/reloj', { ahora: '2027-02-16T14:00:00.000Z' });
    await dejarLibres(codigoC, 0);
    const p8 = persona(8, codigoC);
    const rR1 = await webhook('solicitud', p8);
    estado = await sim('GET', '/__sim/estado');
    const negociosDe = (est, correo) => est.hubspot.negocios.filter((n) => String(n.properties.clave_solicitud || '').startsWith(correo + '|'));
    const inscritosAntesR = inscritosEn(estado, codigoC).length;
    await sim('POST', '/__sim/hubspot/negocios/' + negociosDe(estado, p5.correo)[0].id + '/etapa', { etapa: etapaRetirado, fecha: '2027-02-16T15:00:00.000Z' });
    await esperar(RETRASO_BUSQUEDA_MS + 200);
    const rR2 = await webhook('solicitud', p8);
    const rR3 = await webhook('solicitud', persona(9, codigoC));
    estado = await sim('GET', '/__sim/estado');
    bordes.retirado_libera_cupo = {
      ok: rR1.estado === 'en_revision' && (rR1.motivos || []).includes('cohorte_sin_cupo') && rR2.estado === 'recibida' && rR2.duplicado === false
        && rR3.estado === 'en_revision' && (rR3.motivos || []).includes('cohorte_sin_cupo') && ocupanEn(estado, codigoC) === Number(cohorteDe(estado, codigoC).fields.Cupos)
        && inscritosEn(estado, codigoC).length === inscritosAntesR + 1 && negociosDe(estado, p8.correo).length === 1 && confirmacionesDe(p8.correo) === 1,
      con_la_cohorte_llena: rR1.estado, tras_el_retiro: rR2.estado, la_siguiente: rR3.estado,
      filas_en_airtable: inscritosEn(estado, codigoC).length, ocupan_cupo: ocupanEn(estado, codigoC), cupos: Number(cohorteDe(estado, codigoC).fields.Cupos),
    };

    // i) Quien se retiró se inscribe otra vez: va a revisión con su motivo. No se le abre el negocio solo ni recibe otro correo.
    const confAntesI = confirmacionesDe(p5.correo);
    const rI = await webhook('solicitud', p5);
    estado = await sim('GET', '/__sim/estado');
    const enColaI = tabla(estado, 'Revision_manual').filter((r) => r.fields.Correo === p5.correo && r.fields.Motivo === 'solicitud_cerrada').length;
    const negociosI = negociosDe(estado, p5.correo);
    bordes.retirado_vuelve = {
      ok: rI.estado === 'en_revision' && JSON.stringify(rI.motivos) === JSON.stringify(['solicitud_cerrada']) && enColaI === 1 && negociosI.length === 1 && negociosI[0].properties.dealstage === etapaRetirado && confirmacionesDe(p5.correo) === confAntesI,
      respuesta: rI.estado, motivos: rI.motivos || [], en_revision_manual: enColaI, negocios: negociosI.length, etapa: negociosI[0].properties.dealstage, correos_nuevos: confirmacionesDe(p5.correo) - confAntesI,
    };

    const bordesOk = Object.values(bordes).every((b) => b.ok);
    resultado.pasos.casos_borde = { ok: bordesOk, casos: Object.keys(bordes).length, bien: Object.values(bordes).filter((b) => b.ok).length, ...bordes };
    log('Casos borde: ' + (bordesOk ? 'OK' : 'FALLA ' + JSON.stringify(bordes)));

    // Límite conocido (no cuenta para el resultado): Airtable bloqueado por un 429 sostenido. La cola de revisión está
    // en la misma base, así que la solicitud no queda en ningún lado y la persona ve el error. Se mide para contarlo bien.
    const p7 = persona(7, codigoA);
    await sim('POST', '/__sim/fallos', { reglas: [{ servicio: 'airtable', tipo: '429', veces: 50 }] });
    const rH = await webhook('solicitud', p7);
    await sim('DELETE', '/__sim/fallos');
    estado = await sim('GET', '/__sim/estado');
    resultado.limite_airtable_429 = {
      respuesta: rH.estado, codigo_http: rH.http,
      en_revision_manual: tabla(estado, 'Revision_manual').filter((r) => r.fields.Correo === p7.correo).length,
      negocios: estado.hubspot.negocios.filter((n) => String(n.properties.clave_solicitud || '').startsWith(p7.correo + '|')).length,
    };
    log('Límite conocido, Airtable con 429 sostenido: ' + JSON.stringify(resultado.limite_airtable_429));

    // ---------- 8) privacidad en disco: con n8n apagado y la base compactada no queda ningún byte ----------
    await demo.apagar({ borrarCarpeta: false });
    apagado = true;
    let compactada = null;
    try {
      await compactarBaseN8n(demo.carpetaN8n);
      compactada = buscarEnBruto(demo.carpetaN8n, terminosSinAutorizacion);
    } catch (e) {
      compactada = { error: e.message };
    }
    const enDiscoOk = !compactada.error && compactada.textos_encontrados === 0;
    resultado.pasos.privacidad.en_bruto_tras_compactar = compactada;
    resultado.pasos.privacidad.en_disco_ok = enDiscoOk;
    log('Privacidad en disco: ' + (enDiscoOk ? 'OK' : 'FALLA') + ' · con n8n apagado y la base compactada ' + JSON.stringify(compactada));

    const todo = filasOk === filas.length && totalesOk && idempotenciaOk && privacidadOk && enDiscoOk && simultaneoOk && fallosOk && seguimientoOk && cuadreOk && bordesOk;
    resultado.ok = todo;
    exito = todo;
    resultado.duracion_segundos = Math.round((Date.now() - inicio) / 1000);
    resultado.linea = 'E2E: ' + filasOk + '/' + filas.length + ' filas como se esperaba · idempotencia ' + (idempotenciaOk ? 'OK' : 'FALLA') + ' · privacidad ' + (privacidadOk && enDiscoOk ? 'OK' : 'FALLA') + ' · simultáneo ' + (simultaneoOk ? 'OK' : 'FALLA') + ' · fallos ' + (fallosOk ? 'OK' : 'FALLA') + ' · seguimiento ' + (seguimientoOk ? 'OK' : 'FALLA') + ' · cuadre ' + (cuadreOk ? 'OK' : 'FALLA') + ' · casos borde ' + (bordesOk ? 'OK' : 'FALLA');
    mkdirSync(join(RAIZ, 'resultados'), { recursive: true });
    // Solo una corrida completa reemplaza el resultado que cita el README; una con fallas queda aparte (no se sube).
    writeFileSync(join(RAIZ, 'resultados', todo ? 'e2e_ultimo.json' : 'e2e_fallido.json'), JSON.stringify(resultado, null, 2) + '\n', 'utf8');
    if (!todo) console.log('Detalle de la corrida con fallas: resultados/e2e_fallido.json');
    console.log(resultado.linea);
    process.exitCode = todo ? 0 : 1;
  } finally {
    if (!apagado) await demo.apagar({ borrarCarpeta: exito });
    else if (exito && existsSync(join(demo.carpetaN8n, '.creado-por-embudo'))) {
      try { rmSync(demo.carpetaN8n, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* la borra la siguiente corrida */ }
    }
  }
}

main().catch((e) => {
  console.error('E2E: error: ' + e.message);
  process.exitCode = 1;
});
