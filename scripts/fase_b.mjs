// Fase B: correr el embudo con una tanda corta de solicitudes ficticias, contra las cuentas reales o contra el simulador.
// Por defecto no hace nada: hay que decir --cuentas-reales o --simulador.
//
// Uso:
//   node scripts/fase_b.mjs --simulador --solicitudes S004
//   node scripts/fase_b.mjs --simulador --tanda S001-S012 --seguimiento --reporte --cuadre
//   node scripts/fase_b.mjs --cuentas-reales --solicitudes S004            (piloto de 1; lee .env)
//   node scripts/fase_b.mjs --cuentas-reales --tanda S001-S012 --excepto S004 --seguimiento --reporte --cuadre
//   node scripts/fase_b.mjs --cuentas-reales --seguimiento --reporte --cuadre   (sin mandar solicitudes)
// Opciones: --excepto S004 quita solicitudes de la tanda (por ejemplo, la del piloto, que ya está en la cuenta).
//           --pausa-repetida <segundos> antes de una solicitud con un correo ya enviado en esta corrida
//           (60 por defecto con cuentas reales: la búsqueda de HubSpot ve lo nuevo con retraso).
//
// Qué cuida:
// - Con cuentas reales, como mucho 15 solicitudes por corrida (plan gratis de Airtable).
// - Solo correos @ejemplo.test en las solicitudes; remitente y equipo de dominio reservado; el correo sale solo
//   al receptor local (127.0.0.1:5725), nunca a un servidor de internet. Con cuentas reales, @ejemplo.test se
//   manda como @example.com, porque HubSpot no acepta .test (ver correoParaEnviar).
// - Antes de mandar nada, revisa leyendo (sin escribir) que la cuenta tenga etapas, propiedades y tablas.
//   No prepara nada: si falta algo, dice qué comando correr.
// - Todas las llamadas de n8n pasan por un intermediario local que las cuenta y rechaza cualquier DELETE.
// - Una ejecución de n8n a la vez (N8N_CONCURRENCY_PRODUCTION_LIMIT=1) y una solicitud a la vez.
// - Apaga n8n, el receptor y el intermediario al terminar, también si algo falla.
// - No imprime variables de entorno; el resumen enmascara claves, la base de Airtable y números largos.
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { leerCsv } from './lib/csv.mjs';
import { cargarEntorno } from './lib/api.mjs';
import { PROPIEDADES, TABLAS } from './lib/esquema.mjs';
import { crearIntermediario, esLocal } from './lib/intermediario.mjs';
import { recalcular, compararIndicadores, indicadoresDesdeAirtable, CAMPOS_AIRTABLE } from './cuadre.mjs';
import { crearPedidor, cuadrePorApi } from './cuadre_real.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
export const TOPE_REAL = 15;
export const PUERTO_INTERMEDIARIO = 5712;
const V = '2026-09';

// Llamadas por camino sin reintentos, contadas en los nodos de workflows/01_entrada.json.
// «sin_cupo» es con nadie de esa cohorte en «No continúa»; si hay alguno, va una más a Airtable.
// «nueva» es con cupo libre; si toma el que dejó alguien en «No continúa», son 5 de Airtable y 6 de HubSpot.
// «solicitud_cerrada» es quien estaba en «No continúa» y volvió a mandar la ficha.
export const ESTIMADO_POR_CAMINO = {
  nueva: { airtable: 4, hubspot: 4 },
  repetida: { airtable: 3, hubspot: 3 },
  sin_cupo: { airtable: 3, hubspot: 2 },
  solicitud_cerrada: { airtable: 3, hubspot: 3 },
  revision_manual: { airtable: 1, hubspot: 0 },
};

// ---------- argumentos ----------
export function leerArgumentos(argv) {
  const errores = [];
  const tiene = (b) => argv.includes(b);
  const valor = (b) => { const i = argv.indexOf(b); return i >= 0 ? argv[i + 1] : undefined; };
  const real = tiene('--cuentas-reales');
  const simulado = tiene('--simulador');
  if (real && simulado) errores.push('Elija una sola: --cuentas-reales o --simulador.');
  if (!real && !simulado) errores.push('No hago nada sin decir contra qué corro. Para las cuentas reales: --cuentas-reales (lee .env). Para probar este programa: --simulador.');
  const solicitudes = valor('--solicitudes');
  const tanda = valor('--tanda');
  if (solicitudes && tanda) errores.push('Use --solicitudes o --tanda, no las dos.');
  const soloDiarios = tiene('--seguimiento') || tiene('--reporte') || tiene('--cuadre');
  if (!solicitudes && !tanda && !soloDiarios) errores.push('Diga qué solicitudes mandar: --solicitudes S004 (lista separada por comas) o --tanda S001-S012. Sin solicitudes, solo con --seguimiento, --reporte o --cuadre.');
  if (tanda && !/^S\d{3}-S\d{3}$/.test(tanda)) errores.push('--tanda va así: S001-S012.');
  const pausa = valor('--pausa-repetida');
  if (pausa !== undefined && !(Number(pausa) >= 0)) errores.push('--pausa-repetida lleva un número de segundos.');
  return {
    modo: real && !simulado ? 'cuentas_reales' : simulado && !real ? 'simulador' : null,
    solicitudes: solicitudes ? solicitudes.split(',').map((s) => s.trim()).filter(Boolean) : null,
    tanda: tanda || null,
    seguimiento: tiene('--seguimiento'),
    reporte: tiene('--reporte'),
    cuadre: tiene('--cuadre'),
    excepto: valor('--excepto') ? valor('--excepto').split(',').map((s) => s.trim()).filter(Boolean) : [],
    pausaRepetidaS: pausa !== undefined ? Number(pausa) : real ? 60 : 2,
    errores,
  };
}

export function elegirSolicitudes(opciones, filas) {
  const errores = [];
  let ids;
  if (opciones.tanda) {
    const [a, b] = opciones.tanda.split('-').map((x) => Number(x.slice(1)));
    if (a > b) return { elegidas: [], errores: ['La tanda va de menor a mayor: ' + opciones.tanda] };
    ids = filas.map((f) => f.id).filter((id) => /^S\d{3}$/.test(id) && Number(id.slice(1)) >= a && Number(id.slice(1)) <= b);
  } else ids = opciones.solicitudes || [];
  ids = ids.filter((id) => !(opciones.excepto || []).includes(id));
  const elegidas = [];
  for (const id of ids) {
    const fila = filas.find((f) => f.id === id);
    if (!fila) errores.push('No existe la solicitud ' + id + ' en datos/solicitudes_ficticias.csv.');
    else elegidas.push(fila);
  }
  if ((opciones.solicitudes || opciones.tanda) && !elegidas.length && !errores.length) errores.push('La selección no trae ninguna solicitud.');
  return { elegidas, errores };
}

const correoNormal = (c) => String(c || '').trim().toLowerCase();
export const esCorreoDePrueba = (c) => /^[^@\s]+@ejemplo\.test$/.test(correoNormal(c));

const DOMINIO_RESERVADO = /(\.test|\.example|\.invalid|\.localhost|(^|\.)example\.(com|net|org))$/i;
export const esDominioReservado = (correo) => {
  const m = String(correo || '').trim().match(/^[^@\s]+@([^@\s]+)$/);
  return Boolean(m && DOMINIO_RESERVADO.test(m[1]));
};

// HubSpot real no acepta el dominio .test (400 VALIDATION_ERROR / INVALID_EMAIL, piloto del 14-dic-2026); el simulador sí.
// Solo con cuentas reales, el correo @ejemplo.test de los datos se manda como @example.com: reservado por IANA para
// ejemplos y pruebas (RFC 2606), no recibe correo. Con el simulador no cambia nada. Cualquier otro correo queda igual
// (y la guarda de validarPlan no lo deja pasar). Solo cambia el dominio: mayúsculas y espacios de la parte de antes
// de la @ se quedan, porque algunas solicitudes los traen a propósito para probar la normalización del flujo.
export function correoParaEnviar(correo, modo) {
  if (modo !== 'cuentas_reales' || !esCorreoDePrueba(correo)) return correo;
  return String(correo).replace(/@ejemplo\.test(\s*)$/i, '@example.com$1');
}

export function validarPlan(opciones, elegidas) {
  const errores = [];
  if (opciones.modo === 'cuentas_reales' && elegidas.length > TOPE_REAL) {
    errores.push('Son ' + elegidas.length + ' solicitudes y el tope con cuentas reales es ' + TOPE_REAL + ' por corrida. ' +
      'El plan gratis de Airtable da un número fijo de llamadas al mes (1.000, sin confirmar en su página) y cada solicitud nueva gasta 4, más los reintentos. Parta la tanda.');
  }
  const ajenos = elegidas.filter((f) => !esCorreoDePrueba(f.correo) || !esDominioReservado(correoParaEnviar(f.correo, opciones.modo))).map((f) => f.id);
  if (ajenos.length) errores.push('Estas solicitudes no traen un correo @ejemplo.test y no las mando: ' + ajenos.join(', ') + '.');
  return errores;
}

// env: las variables con las que van a correr los flujos (en modo real, las de .env).
export function validarEntorno(env, modo) {
  const errores = [];
  if (env.SMTP_HOST !== undefined && env.SMTP_HOST !== '' && !esLocal(env.SMTP_HOST)) {
    errores.push('SMTP_HOST no es de esta máquina. La fase B solo manda correo al receptor local: cambie SMTP_HOST a 127.0.0.1.');
  }
  for (const nombre of ['CORREO_REMITENTE', 'CORREO_EQUIPO']) {
    if (!esDominioReservado(env[nombre])) errores.push(nombre + ' tiene que ser de un dominio reservado para pruebas (por ejemplo, terminar en .test).');
  }
  if (modo === 'cuentas_reales') {
    const faltan = ['HUBSPOT_BASE_URL', 'HUBSPOT_TOKEN', 'AIRTABLE_BASE_URL', 'AIRTABLE_TOKEN', 'AIRTABLE_BASE_ID'].filter((n) => !env[n]);
    if (faltan.length) errores.push('Faltan en .env: ' + faltan.join(', ') + '.');
  }
  return errores;
}

// Ningún nodo de los flujos usa DELETE. Si un día alguno lo usa, la fase B no corre.
export function flujosSinDelete(flujos) {
  const conDelete = [];
  for (const f of flujos) for (const n of f.nodes || []) if (String(n.parameters?.method || '').toUpperCase() === 'DELETE') conDelete.push(f.name + ' / ' + n.name);
  return conDelete;
}

// ---------- revisión de la cuenta (solo lecturas) ----------
export function revisarPreparacion(leido, etapas, cohortesConfig) {
  const faltan = [];
  const hubspot = 'npm run preparar:hubspot (lea antes en el README lo de --reemplazar-etapas-de-default)';
  const airtable = 'npm run preparar:airtable';
  const ids = new Set((leido.pipeline?.stages || []).map((s) => s.id));
  const sinEtapa = etapas.etapas.filter((e) => !ids.has(e.hubspot_id)).map((e) => e.hubspot_id);
  if (!leido.pipeline) faltan.push({ que: 'el pipeline de negocios no se pudo leer', comando: hubspot });
  else if (sinEtapa.length) faltan.push({ que: 'etapas del pipeline: ' + sinEtapa.join(', '), comando: hubspot });
  for (const tipo of ['contacts', 'deals']) {
    const hay = new Set(leido.propiedades?.[tipo] || []);
    const sin = PROPIEDADES[tipo].map((p) => p.name).filter((n) => !hay.has(n));
    if (sin.length) faltan.push({ que: 'propiedades de ' + (tipo === 'contacts' ? 'contactos' : 'negocios') + ': ' + sin.join(', '), comando: hubspot });
  }
  const tablas = leido.tablas || [];
  for (const t of TABLAS) {
    const tabla = tablas.find((x) => x.name === t.name);
    if (!tabla) { faltan.push({ que: 'tabla ' + t.name + ' en Airtable', comando: airtable }); continue; }
    const campos = new Set((tabla.fields || []).map((f) => f.name));
    const sin = [...t.fields.map((f) => f.name), ...(t.enlaces || []).map((e) => e.name)].filter((n) => !campos.has(n));
    if (sin.length) faltan.push({ que: 'campos de ' + t.name + ': ' + sin.join(', '), comando: airtable });
  }
  const cohortesTabla = tablas.find((x) => x.name === 'Cohortes');
  if (cohortesTabla && !(cohortesTabla.fields || []).some((f) => f.name === 'Aspirantes' && f.type === 'multipleRecordLinks')) {
    faltan.push({ que: 'el enlace inverso «Aspirantes» en la tabla Cohortes', comando: airtable });
  }
  if (cohortesTabla) {
    const hay = new Set(leido.cohortes || []);
    const sin = cohortesConfig.map((c) => c.codigo).filter((c) => !hay.has(c));
    if (sin.length) faltan.push({ que: 'cohortes en Airtable: ' + sin.join(', '), comando: airtable });
  }
  return faltan;
}

async function leerCuenta(pedir, pipelineId, baseId) {
  const leido = {};
  const p = await pedir('hubspot', 'GET', '/crm/pipelines/' + V + '/deals/' + pipelineId);
  leido.pipeline = p.estado === 200 ? p.datos : null;
  leido.propiedades = {};
  for (const tipo of ['contacts', 'deals']) {
    const r = await pedir('hubspot', 'GET', '/crm/properties/' + V + '/' + tipo);
    if (r.estado !== 200) throw new Error('HubSpot respondió ' + r.estado + ' al leer las propiedades de ' + tipo + '.');
    leido.propiedades[tipo] = (r.datos.results || []).map((x) => x.name);
  }
  const t = await pedir('airtable', 'GET', '/v0/meta/bases/' + baseId + '/tables');
  if (t.estado !== 200) throw new Error('Airtable respondió ' + t.estado + ' al leer las tablas de la base.');
  leido.tablas = t.datos.tables || [];
  if (leido.tablas.some((x) => x.name === 'Cohortes')) {
    const c = await pedir('airtable', 'GET', '/v0/' + baseId + '/Cohortes?pageSize=100&fields%5B%5D=Codigo');
    if (c.estado !== 200) throw new Error('Airtable respondió ' + c.estado + ' al leer Cohortes.');
    leido.cohortes = (c.datos.records || []).map((r) => r.fields.Codigo);
  }
  return leido;
}

// ---------- caminos ----------
export function caminoDe(respuesta) {
  if (respuesta.estado === 'recibida') return respuesta.duplicado ? 'repetida' : 'nueva';
  if (respuesta.estado === 'en_revision') {
    const m = respuesta.motivos || [];
    if (m.includes('solicitud_cerrada')) return 'solicitud_cerrada';
    return m.includes('cohorte_sin_cupo') || m.includes('cohorte_desconocida') ? 'sin_cupo' : 'revision_manual';
  }
  return 'error';
}

// Lo que dice la columna «esperado» del CSV, ajustado a esta corrida: una «duplicado» cuya primera vez no va en la
// selección entra como nueva. No sabe qué hay ya en la cuenta (por ejemplo, el piloto de una corrida anterior).
// Compara el correo tal como sale (correoParaEnviar), que es el que ven los flujos.
export function caminosEsperados(elegidas, modo) {
  const vistos = new Set();
  return elegidas.map((f) => {
    const clave = correoNormal(correoParaEnviar(f.correo, modo)) + '|' + f.cohorte;
    let camino;
    if (f.esperado.startsWith('nuevo')) camino = 'nueva';
    else if (f.esperado === 'duplicado') camino = vistos.has(clave) ? 'repetida' : 'nueva';
    else if (f.esperado === 'revision:cohorte_sin_cupo') camino = 'sin_cupo';
    else camino = 'revision_manual';
    if (camino === 'nueva') vistos.add(clave);
    return camino;
  });
}

export function estimar(caminos) {
  const total = { airtable: 0, hubspot: 0 };
  for (const c of caminos) {
    const e = ESTIMADO_POR_CAMINO[c] || { airtable: 0, hubspot: 0 };
    total.airtable += e.airtable;
    total.hubspot += e.hubspot;
  }
  return total;
}

// ---------- enmascarar ----------
export function enmascarar(texto, secretos = []) {
  let t = String(texto);
  for (const s of secretos) if (s && String(s).length >= 4) t = t.split(String(s)).join('***');
  return t
    .replace(/authorization["']?\s*[:=]\s*["']?[^"',}\n]*/gi, '(cabecera de autorización quitada)')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer ***')
    .replace(/\bpat-[A-Za-z0-9]+-[A-Za-z0-9-]{8,}/g, 'pat-***')
    .replace(/\bapp[A-Za-z0-9]{14,}\b/g, 'app***')
    .replace(/\b(tbl|fld|rec)[A-Za-z0-9]{14}\b/g, '$1***')
    .replace(/\b\d{6,}\b/g, '######');
}

// El resumen va a resultados/ y se puede subir al repo: se enmascara y, si algo de las claves quedara, no se escribe.
export function serializarSeguro(objeto, secretos = []) {
  const texto = enmascarar(JSON.stringify(objeto, null, 2), secretos);
  for (const s of secretos) if (s && String(s).length >= 4 && texto.includes(String(s))) throw new Error('El resumen todavía trae una clave: no lo escribo.');
  if (/authorization\s*["']?\s*[:=]/i.test(texto)) throw new Error('El resumen trae una cabecera de autorización: no lo escribo.');
  return texto + '\n';
}

// ---------- corrida ----------
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const hoyBogota = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Bogota' });
const CAMPOS_ENVIO = ['nombres', 'apellidos', 'correo', 'celular', 'ciudad', 'cohorte', 'situacion', 'experiencia', 'financia', 'autoriza_datos'];

// Lo que se manda al webhook por cada fila del CSV.
export function cuerpoSolicitud(fila, modo) {
  const cuerpo = Object.fromEntries(CAMPOS_ENVIO.map((c) => [c, fila[c]]));
  cuerpo.correo = correoParaEnviar(fila.correo, modo);
  return cuerpo;
}

function correrNode(script, env, argumentos, cwd) {
  return new Promise((ok) => {
    const hijo = spawn(process.execPath, [script, ...argumentos], { env, cwd, windowsHide: true });
    let salida = '';
    hijo.stdout.on('data', (d) => (salida += d));
    hijo.stderr.on('data', (d) => (salida += d));
    hijo.on('close', (codigo) => ok({ codigo, salida }));
  });
}

function leerBandeja(carpeta) {
  const archivo = join(carpeta, 'bandeja.jsonl');
  if (!existsSync(archivo)) return [];
  return readFileSync(archivo, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

async function main(argv) {
  const inicio = Date.now();
  const opciones = leerArgumentos(argv);
  if (opciones.errores.length) {
    for (const e of opciones.errores) console.log(e);
    return 2;
  }
  const filas = leerCsv(readFileSync(join(RAIZ, 'datos/solicitudes_ficticias.csv'), 'utf8'));
  const { elegidas, errores: erroresSeleccion } = elegirSolicitudes(opciones, filas);
  const erroresPlan = [...erroresSeleccion, ...validarPlan(opciones, elegidas)];
  if (erroresPlan.length) {
    for (const e of erroresPlan) console.log(e);
    return 2;
  }

  // Importación tardía: lib/demo.mjs trae el simulador y el receptor, y nada de eso corre si los argumentos no sirven.
  const { ENTORNO_DEMO, SIM, PUERTOS, puertoLibre, webhook } = await import('./lib/demo.mjs');
  const { crearSimulador } = await import('../simulador/servidor.mjs');
  const { crearReceptor } = await import('../correo/receptor_smtp.mjs');
  const { VERSION_N8N, entornoN8n, prepararN8n, iniciarN8n, detenerProceso, esperarN8n, listarFlujos } = await import('./lib/n8n.mjs');

  const real = opciones.modo === 'cuentas_reales';
  let cuentas; // destinos de verdad y valores que verán los flujos
  if (real) {
    cargarEntorno(); // .env de la carpeta donde se corre (la raíz del repo con npm run)
    cuentas = { ...process.env };
  } else {
    cuentas = { ...ENTORNO_DEMO, SMTP_HOST: process.env.SMTP_HOST };
  }
  const secretos = [cuentas.HUBSPOT_TOKEN, cuentas.AIRTABLE_TOKEN, cuentas.AIRTABLE_BASE_ID, cuentas.SMTP_CLAVE, cuentas.SMTP_USUARIO, cuentas.HUBSPOT_PORTAL_ID].filter(Boolean);
  const decir = (...a) => console.log(enmascarar(a.join(' '), secretos));

  const erroresEntorno = validarEntorno(cuentas, opciones.modo);
  const conDelete = flujosSinDelete(listarFlujos(RAIZ));
  if (conDelete.length) erroresEntorno.push('Estos nodos usan DELETE y la fase B no borra nada: ' + conDelete.join(', ') + '.');
  if (erroresEntorno.length) {
    for (const e of erroresEntorno) decir(e);
    return 2;
  }

  const puertos = { n8n: PUERTOS.n8n, broker: PUERTOS.broker, smtp: PUERTOS.smtp, intermediario: PUERTO_INTERMEDIARIO, ...(real ? {} : { simulador: PUERTOS.simulador }) };
  const ocupados = [];
  for (const [k, p] of Object.entries(puertos)) if (!(await puertoLibre(p))) ocupados.push(k + ' ' + p);
  if (ocupados.length) {
    decir('Puertos ocupados: ' + ocupados.join(', ') + '. Cierre lo que los usa y vuelva a correr.');
    return 2;
  }

  const caminosPrevistos = caminosEsperados(elegidas, opciones.modo);
  const previsto = estimar(caminosPrevistos);
  decir('Modo: ' + (real ? 'CUENTAS REALES' : 'simulador local') + '. Solicitudes: ' + (elegidas.map((f) => f.id).join(', ') || 'ninguna') + '.');
  decir('Estimado para la tanda, sin reintentos: Airtable ' + previsto.airtable + ' y HubSpot ' + previsto.hubspot + ' llamadas' +
    (opciones.seguimiento ? ', más el seguimiento' : '') + (opciones.reporte ? ', más el reporte' : '') + (opciones.cuadre ? ', más el cuadre' : '') + '.');

  const resultado = {
    fecha: new Date().toISOString(),
    modo: opciones.modo,
    version_n8n: VERSION_N8N,
    comando: 'fase_b ' + argv.filter((a) => /^--|^S\d{3}/.test(a) || /^\d+$/.test(a)).join(' '),
    medicion_llamadas: 'exacta: cada llamada de n8n y de este script pasa por un intermediario local que la cuenta, reintentos incluidos',
    estimado_sin_reintentos: { ...previsto, por_camino: ESTIMADO_POR_CAMINO },
    ok: false,
  };

  const sello = new Date().toISOString().replace(/[:.]/g, '-');
  const bandeja = join(RAIZ, 'correo', 'bandeja', 'fase_b_' + opciones.modo + '_' + sello);
  const carpetaN8n = join(process.env.N8N_USER_FOLDER || join(tmpdir(), 'embudo-admision-n8n'), 'fase_b_' + opciones.modo);
  let simulador = null;
  let intermediario = null;
  let receptor = null;
  let n8n = null;
  let exito = false;
  let apagado = false;
  const apagar = async () => {
    if (apagado) return;
    apagado = true;
    detenerProceso(n8n && n8n.hijo);
    if (receptor) await receptor.cerrar();
    if (intermediario) await intermediario.cerrar();
    if (simulador) await simulador.cerrar();
    if (exito && existsSync(join(carpetaN8n, '.creado-por-embudo'))) {
      try { rmSync(carpetaN8n, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* la borra la siguiente corrida */ }
    }
  };
  const alInterrumpir = async () => { decir('Interrumpido: apagando todo.'); await apagar(); process.exit(130); };
  process.once('SIGINT', alInterrumpir);

  try {
    let destinos;
    if (real) {
      destinos = { hubspot: cuentas.HUBSPOT_BASE_URL, airtable: cuentas.AIRTABLE_BASE_URL };
    } else {
      simulador = crearSimulador({ retrasoBusquedaMs: 1000, esperaTimeoutMs: 15000 });
      await simulador.escuchar(PUERTOS.simulador);
      // El simulador arranca vacío: se prepara con los mismos scripts, desde una carpeta sin .env.
      const envSim = { ...process.env, ...ENTORNO_DEMO };
      for (const [script, args] of [['scripts/preparar_hubspot.mjs', ['--reemplazar-etapas-de-default']], ['scripts/preparar_airtable.mjs', []]]) {
        const r = await correrNode(join(RAIZ, script), envSim, args, tmpdir());
        if (r.codigo !== 0) throw new Error(script + ' falló contra el simulador:\n' + r.salida);
      }
      destinos = { hubspot: SIM + '/hubspot', airtable: SIM + '/airtable' };
      decir('Simulador en ' + SIM + ', preparado con preparar:hubspot y preparar:airtable.');
    }
    intermediario = crearIntermediario({ destinos, soloLocal: !real });
    await intermediario.escuchar(PUERTO_INTERMEDIARIO);
    const local = 'http://127.0.0.1:' + PUERTO_INTERMEDIARIO;
    const { pedir } = crearPedidor({ hubspot: { base: local + '/hubspot', token: cuentas.HUBSPOT_TOKEN }, airtable: { base: local + '/airtable', token: cuentas.AIRTABLE_TOKEN } });

    // 1) La cuenta está preparada (solo lecturas).
    const marcaLectura = intermediario.marca();
    const leido = await leerCuenta(pedir, cuentas.HUBSPOT_PIPELINE_ID || 'default', cuentas.AIRTABLE_BASE_ID);
    const cohortesConfig = JSON.parse(readFileSync(join(RAIZ, 'config/cohortes.json'), 'utf8')).cohortes;
    const etapas = JSON.parse(readFileSync(join(RAIZ, 'config/etapas.json'), 'utf8'));
    const faltan = revisarPreparacion(leido, etapas, cohortesConfig);
    resultado.lecturas_previas = { llamadas: intermediario.contarDesde(marcaLectura), faltan: faltan.map((f) => f.que) };
    if (faltan.length) {
      decir('La cuenta no está preparada. No mandé ninguna solicitud. Falta:');
      for (const f of faltan) decir('  - ' + f.que + '  ->  ' + f.comando);
      resultado.detenido = 'cuenta sin preparar';
      return 1;
    }
    decir('Cuenta preparada: etapas, propiedades, tablas y cohortes en su sitio (' + JSON.stringify(resultado.lecturas_previas.llamadas) + ').');

    // 2) Receptor de correo local y n8n con los flujos, apuntando al intermediario.
    mkdirSync(bandeja, { recursive: true });
    receptor = crearReceptor({ carpeta: bandeja });
    await receptor.escuchar(PUERTOS.smtp);
    if (existsSync(join(carpetaN8n, '.creado-por-embudo'))) rmSync(carpetaN8n, { recursive: true, force: true });
    mkdirSync(carpetaN8n, { recursive: true });
    writeFileSync(join(carpetaN8n, '.creado-por-embudo'), 'Carpeta temporal de n8n de la fase B. Se borra al terminar bien o en la siguiente corrida.\n');
    const extra = {
      ...(real ? {} : ENTORNO_DEMO),
      HUBSPOT_BASE_URL: local + '/hubspot',
      AIRTABLE_BASE_URL: local + '/airtable',
      EMBUDO_HORARIO_APAGADO: 'true',
      N8N_CONCURRENCY_PRODUCTION_LIMIT: '1',
    };
    const entorno = entornoN8n({ carpeta: carpetaN8n, puerto: PUERTOS.n8n, broker: PUERTOS.broker, extra });
    if (entorno.N8N_CONCURRENCY_PRODUCTION_LIMIT !== '1' || !entorno.HUBSPOT_BASE_URL.startsWith(local) || !entorno.AIRTABLE_BASE_URL.startsWith(local)) {
      throw new Error('El entorno de n8n no quedó apuntando al intermediario con una ejecución a la vez.');
    }
    decir('Importando credencial (correo al receptor local 127.0.0.1:' + PUERTOS.smtp + ') y flujos en n8n ' + VERSION_N8N + '.');
    prepararN8n({ carpeta: carpetaN8n, entorno, raiz: RAIZ, smtp: { host: '127.0.0.1', port: PUERTOS.smtp, secure: false } });
    n8n = iniciarN8n({ entorno, bitacora: join(carpetaN8n, 'n8n.log') });
    for (const ruta of ['solicitud', 'seguimiento', 'reporte']) {
      if (!(await esperarN8n(PUERTOS.n8n, ruta))) throw new Error('n8n no registró el webhook ' + ruta + '. Bitácora: ' + join(carpetaN8n, 'n8n.log'));
    }
    decir('n8n arriba con los 3 flujos.');

    // 3) Las solicitudes, de una en una.
    resultado.solicitudes = [];
    const enviados = new Set();
    for (let i = 0; i < elegidas.length; i++) {
      const fila = elegidas[i];
      const cuerpo = cuerpoSolicitud(fila, opciones.modo);
      const correo = correoNormal(cuerpo.correo);
      if (enviados.has(correo) && opciones.pausaRepetidaS > 0) {
        decir('  pausa de ' + opciones.pausaRepetidaS + ' s antes de ' + fila.id + ' (correo ya enviado en esta corrida)');
        await esperar(opciones.pausaRepetidaS * 1000);
      }
      enviados.add(correo);
      const marca = intermediario.marca();
      const correosAntes = leerBandeja(bandeja).length;
      const r = await webhook('solicitud', cuerpo);
      const quieto = await intermediario.esperarQuietud();
      const camino = caminoDe(r);
      const llamadas = intermediario.contarDesde(marca);
      const registro = {
        id: fila.id,
        caso: fila.caso,
        esperado_csv: fila.esperado,
        camino_esperado: caminosPrevistos[i],
        http: r.http,
        estado: r.estado || null,
        camino,
        coincide: camino === caminosPrevistos[i],
        calificacion: r.calificacion || null,
        motivos: r.motivos || [],
        llamadas: { hubspot: llamadas.hubspot, airtable: llamadas.airtable, no_2xx: llamadas.no_2xx, delete_rechazados: llamadas.delete_rechazados },
        estimado_sin_reintentos: ESTIMADO_POR_CAMINO[camino] || null,
        correos: leerBandeja(bandeja).length - correosAntes,
        termino_quieto: quieto,
        rechazos: intermediario.rechazosDesde(marca),
      };
      resultado.solicitudes.push(registro);
      decir('  ' + fila.id + ': HTTP ' + r.http + ', ' + camino + (registro.coincide ? '' : ' (se esperaba ' + caminosPrevistos[i] + ')') +
        ' · llamadas HubSpot ' + llamadas.hubspot + ', Airtable ' + llamadas.airtable + (llamadas.no_2xx ? ', ' + llamadas.no_2xx + ' sin 2xx' : '') + ' · correos ' + registro.correos);
      for (const x of registro.rechazos) decir('    rechazo: ' + x.servicio + ' ' + x.metodo + ' ' + x.ruta + ' -> ' + x.estado + (x.category ? ' ' + x.category : '') + (x.message ? ': ' + x.message.slice(0, 160) : ''));
    }

    // 4) Seguimiento y reporte, una vez cada uno (con la fecha real de hoy).
    if (opciones.seguimiento) {
      const marca = intermediario.marca();
      const r = await webhook('seguimiento', {});
      await intermediario.esperarQuietud();
      const llamadas = intermediario.contarDesde(marca);
      resultado.seguimiento = { http: r.http, hoy: r.hoy || null, negocios_abiertos: r.negocios_abiertos ?? null, quietos: r.quietos ?? null, recordatorios_enviados: r.recordatorios_enviados ?? null, resumen_enviado: r.resumen_enviado ?? null, llamadas };
      decir('Seguimiento: HTTP ' + r.http + ', ' + r.negocios_abiertos + ' negocios abiertos, ' + r.recordatorios_enviados + ' recordatorios, resumen ' + (r.resumen_enviado ? 'enviado' : 'no enviado') + ' · llamadas HubSpot ' + llamadas.hubspot + ', Airtable ' + llamadas.airtable);
    }
    if (opciones.reporte) {
      const marca = intermediario.marca();
      const r = await webhook('reporte', {});
      await intermediario.esperarQuietud();
      const llamadas = intermediario.contarDesde(marca);
      const ind = r.indicadores || {};
      resultado.reporte = {
        http: r.http,
        fecha: ind.fecha || null,
        total_negocios: ind.total_negocios ?? null,
        etapas: (ind.etapas || []).map((e) => ({ clave: e.clave, conteo: e.conteo, llegaron: e.llegaron, conversion: e.conversion, mediana_dias: e.mediana_dias })),
        airtable: r.airtable || null,
        llamadas,
      };
      decir('Reporte: HTTP ' + r.http + ', ' + ind.total_negocios + ' negocios en el pipeline · llamadas HubSpot ' + llamadas.hubspot + ', Airtable ' + llamadas.airtable);
    }
    if (opciones.cuadre) {
      const marca = intermediario.marca();
      const c = await cuadrePorApi({ pedir, etapas, pipelineId: cuentas.HUBSPOT_PIPELINE_ID || 'default', baseId: cuentas.AIRTABLE_BASE_ID });
      const llamadas = intermediario.contarDesde(marca);
      resultado.cuadre = { fecha: c.fecha, cifras: c.cifras, diferencias: c.diferencias, sin_indicadores: Boolean(c.sin_indicadores), llamadas };
      if (!real) {
        // Contra el simulador, además, el mismo cálculo de scripts/cuadre.mjs con su estado completo.
        const estado = await (await fetch(SIM + '/__sim/estado')).json();
        const recalculoSim = recalcular(estado, etapas, 'default');
        const filasInd = estado.airtable.tablas.find((t) => t.name === 'Indicadores').registros.filter((x) => x.fields.Fecha === c.fecha);
        const viejo = compararIndicadores(indicadoresDesdeAirtable(filasInd, etapas), recalculoSim, { campos: CAMPOS_AIRTABLE, conTotal: false });
        resultado.cuadre.igual_a_cuadre_mjs = JSON.stringify(viejo) === JSON.stringify({ diferencias: c.diferencias, cifras: c.cifras }) && JSON.stringify(recalculoSim) === JSON.stringify(c.recalculo);
      }
      decir('Cuadre por la API: ' + c.cifras + ' cifras, ' + c.diferencias.length + ' diferencias · llamadas HubSpot ' + llamadas.hubspot + ', Airtable ' + llamadas.airtable +
        (resultado.cuadre.igual_a_cuadre_mjs === undefined ? '' : ' · igual a cuadre.mjs: ' + (resultado.cuadre.igual_a_cuadre_mjs ? 'sí' : 'NO')));
    }

    // 5) Totales.
    const correos = leerBandeja(bandeja);
    const porCamino = {};
    for (const s of resultado.solicitudes) porCamino[s.camino] = (porCamino[s.camino] || 0) + 1;
    resultado.totales = {
      solicitudes: resultado.solicitudes.length,
      por_camino: porCamino,
      coinciden_con_lo_esperado: resultado.solicitudes.filter((s) => s.coincide).length,
      llamadas: intermediario.contarDesde(0),
      destinos_contactados: intermediario.hosts(),
      correos: {
        total: correos.length,
        confirmaciones: correos.filter((m) => String(m.asunto).startsWith('Recibimos tu solicitud')).length,
        resumenes: correos.filter((m) => String(m.asunto).startsWith('Resumen de admisiones')).length,
        todos_a_dominio_reservado: correos.every((m) => (m.para || []).every(esDominioReservado)),
      },
    };
    resultado.ok = resultado.totales.coinciden_con_lo_esperado === resultado.solicitudes.length && resultado.totales.llamadas.delete_rechazados === 0 &&
      resultado.totales.correos.todos_a_dominio_reservado && (!resultado.cuadre || resultado.cuadre.diferencias.length === 0);
    exito = true;
    return resultado.ok ? 0 : 1;
  } catch (e) {
    resultado.error = e.message;
    decir('Se detuvo: ' + e.message);
    if (existsSync(join(carpetaN8n, 'n8n.log'))) decir('Bitácora de n8n: ' + join(carpetaN8n, 'n8n.log'));
    return 1;
  } finally {
    await apagar();
    process.removeListener('SIGINT', alInterrumpir);
    resultado.duracion_segundos = Math.round((Date.now() - inicio) / 1000);
    if (intermediario) resultado.llamadas_en_total = intermediario.contarDesde(0);
    const archivo = join(RAIZ, 'resultados', (real ? 'fase_b_' : 'fase_b_simulador_') + hoyBogota() + '.json');
    let previo = { corridas: [] };
    try { if (existsSync(archivo)) previo = JSON.parse(readFileSync(archivo, 'utf8')); } catch { /* se reemplaza */ }
    previo.corridas = [...(previo.corridas || []), resultado];
    writeFileSync(archivo, serializarSeguro(previo, secretos), 'utf8');
    decir('Resumen en resultados/' + archivo.split(/[\\/]/).pop() + ' (corrida ' + previo.corridas.length + ' de hoy). Todo apagado.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
