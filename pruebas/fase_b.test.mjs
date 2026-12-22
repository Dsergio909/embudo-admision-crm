// Fase B (scripts/fase_b.mjs y scripts/cuadre_real.mjs): las guardas que impiden tocar las cuentas reales por error
// y el cuadre por la API. Nada de esto sale de esta máquina: lo que habla con una API habla con el simulador.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crearSimulador, BASE_SIMULADA } from '../simulador/servidor.mjs';
import { leerCsv } from '../scripts/lib/csv.mjs';
import { PROPIEDADES, TABLAS } from '../scripts/lib/esquema.mjs';
import { crearIntermediario, resumirError } from '../scripts/lib/intermediario.mjs';
import { leerArgumentos, elegirSolicitudes, validarPlan, validarEntorno, serializarSeguro, revisarPreparacion, TOPE_REAL, correoParaEnviar, cuerpoSolicitud, caminosEsperados, caminoDe, ESTIMADO_POR_CAMINO, esCorreoDePrueba, esDominioReservado } from '../scripts/fase_b.mjs';
import { crearPedidor, cuadrePorApi } from '../scripts/cuadre_real.mjs';
import { recalcular } from '../scripts/cuadre.mjs';

const ruta = (r) => fileURLToPath(new URL('../' + r, import.meta.url));
const FILAS = leerCsv(readFileSync(ruta('datos/solicitudes_ficticias.csv'), 'utf8'));
const ETAPAS = JSON.parse(readFileSync(ruta('config/etapas.json'), 'utf8'));
const COHORTES = JSON.parse(readFileSync(ruta('config/cohortes.json'), 'utf8')).cohortes;

// Corre un script en una carpeta temporal (sin .env) y con las cuentas apuntando a esta máquina.
function correr(script, argumentos, envExtra = {}, { maximoMs = 20000 } = {}) {
  return new Promise((ok) => {
    const env = { ...process.env, HUBSPOT_BASE_URL: 'http://127.0.0.1:9/hubspot', AIRTABLE_BASE_URL: 'http://127.0.0.1:9/airtable', ...envExtra };
    const hijo = spawn(process.execPath, [ruta(script), ...argumentos], { env, cwd: tmpdir(), windowsHide: true });
    let salida = '';
    const reloj = setTimeout(() => hijo.kill(), maximoMs);
    hijo.stdout.on('data', (d) => (salida += d));
    hijo.stderr.on('data', (d) => (salida += d));
    hijo.on('close', (codigo) => { clearTimeout(reloj); ok({ codigo, salida }); });
  });
}

let sim;
let url;
before(async () => {
  sim = crearSimulador({ retrasoBusquedaMs: 0 });
  url = 'http://127.0.0.1:' + (await sim.escuchar(0));
});
after(() => sim.cerrar());

test('fase_b sin --cuentas-reales ni --simulador no arranca', async () => {
  const o = leerArgumentos(['--solicitudes', 'S004']);
  assert.equal(o.modo, null);
  assert.ok(o.errores.some((e) => /--cuentas-reales/.test(e)));
  const r = await correr('scripts/fase_b.mjs', ['--solicitudes', 'S004']);
  assert.equal(r.codigo, 2, r.salida);
  assert.match(r.salida, /No hago nada sin decir contra qué corro/);
  assert.doesNotMatch(r.salida, /Modo:/);
});

test('con cuentas reales se niega a mandar más de 15 solicitudes', () => {
  const real = leerArgumentos(['--cuentas-reales', '--tanda', 'S001-S016']);
  const { elegidas } = elegirSolicitudes(real, FILAS);
  assert.equal(elegidas.length, 16);
  const errores = validarPlan(real, elegidas);
  assert.ok(errores.some((e) => e.includes('tope con cuentas reales es ' + TOPE_REAL) && /Airtable/.test(e)), JSON.stringify(errores));
  const quince = elegirSolicitudes(leerArgumentos(['--cuentas-reales', '--tanda', 'S001-S015']), FILAS).elegidas;
  assert.deepEqual(validarPlan({ modo: 'cuentas_reales' }, quince), []);
});

test('se niega si una solicitud elegida no trae un correo @ejemplo.test', () => {
  const real = { modo: 'cuentas_reales' };
  const ajena = { ...FILAS[3], id: 'X001', correo: 'alguien@ficticio.noreservado' };
  assert.ok(validarPlan(real, [FILAS[3], ajena]).some((e) => e.includes('X001')));
  const s023 = FILAS.find((f) => f.id === 'S023');
  assert.ok(validarPlan({ modo: 'simulador' }, [s023]).some((e) => e.includes('S023')));
  assert.deepEqual(validarPlan(real, [FILAS[3]]), []);
});

test('con cuentas reales el correo sale como @example.com; con el simulador sale igual que en el CSV', () => {
  // HubSpot real rechaza .test (400 INVALID_EMAIL, piloto del 14-dic-2026); example.com es reservado (RFC 2606).
  const s004 = FILAS.find((f) => f.id === 'S004');
  const real = cuerpoSolicitud(s004, 'cuentas_reales');
  assert.equal(real.correo, s004.correo.replace('@ejemplo.test', '@example.com'));
  assert.match(real.correo, /@example\.com$/);
  assert.ok(esDominioReservado(real.correo));
  assert.deepEqual({ ...real, correo: s004.correo }, cuerpoSolicitud(s004, 'simulador'));
  assert.equal(cuerpoSolicitud(s004, 'simulador').correo, s004.correo);
  // Solo cambia el dominio: las mayúsculas y espacios que prueban la normalización del flujo se quedan.
  assert.equal(correoParaEnviar(' Sara.Pena.21@EJEMPLO.TEST ', 'cuentas_reales'), ' Sara.Pena.21@example.com ');
  for (const f of FILAS.filter((x) => esCorreoDePrueba(x.correo))) assert.ok(!/ejemplo\.test/i.test(correoParaEnviar(f.correo, 'cuentas_reales')), f.id);
});

test('con el cambio de dominio, la guarda sigue rechazando un correo de un dominio no reservado', () => {
  const s004 = FILAS.find((f) => f.id === 'S004');
  const gmail = { ...s004, id: 'X002', correo: 'fulano.inventado.99@gmail.com' };
  assert.equal(correoParaEnviar(gmail.correo, 'cuentas_reales'), gmail.correo);
  assert.ok(validarPlan({ modo: 'cuentas_reales' }, [s004, gmail]).some((e) => e.includes('X002') && !e.includes('S004')));
  assert.ok(!esDominioReservado(gmail.correo));
  assert.deepEqual(validarPlan({ modo: 'cuentas_reales' }, [s004]), []);
});

test('con el cambio de dominio, la solicitud repetida de la tanda sigue siendo repetida', () => {
  const s009 = FILAS.find((f) => f.id === 'S009');
  assert.equal(s009.esperado, 'duplicado');
  const tanda = elegirSolicitudes({ tanda: 'S001-S012' }, FILAS).elegidas;
  const primera = tanda.find((f) => f.id !== 'S009' && f.correo.trim().toLowerCase() === s009.correo.trim().toLowerCase() && f.cohorte === s009.cohorte);
  assert.ok(primera, 'S009 repite el correo y la cohorte de otra solicitud de la tanda');
  for (const modo of ['cuentas_reales', 'simulador']) {
    const caminos = caminosEsperados(tanda, modo);
    assert.equal(caminos[tanda.indexOf(s009)], 'repetida', modo);
    assert.equal(caminos[tanda.indexOf(primera)], 'nueva', modo);
    assert.deepEqual(caminos, caminosEsperados(tanda, 'simulador'));
  }
  // El flujo normaliza el correo (minúsculas, sin espacios): las dos llegan con la misma clave_solicitud.
  const norm = (f) => cuerpoSolicitud(f, 'cuentas_reales').correo.trim().toLowerCase();
  assert.equal(norm(s009), norm(primera));
  assert.match(norm(s009), /@example\.com$/);
  // Quien estaba en «No continúa» y vuelve llega a la cola más tarde que un dato inválido: gasta más llamadas.
  assert.equal(caminoDe({ estado: 'en_revision', motivos: ['solicitud_cerrada'] }), 'solicitud_cerrada');
  assert.deepEqual(ESTIMADO_POR_CAMINO.solicitud_cerrada, { airtable: 3, hubspot: 3 });
});

test('se niega con un SMTP que no es local o un remitente que no es de dominio reservado', () => {
  const bien = { SMTP_HOST: '127.0.0.1', CORREO_REMITENTE: 'admisiones@alcaravan.ejemplo.test', CORREO_EQUIPO: 'equipo@alcaravan.ejemplo.test', HUBSPOT_BASE_URL: 'x', HUBSPOT_TOKEN: 'x', AIRTABLE_BASE_URL: 'x', AIRTABLE_TOKEN: 'x', AIRTABLE_BASE_ID: 'x' };
  assert.deepEqual(validarEntorno(bien, 'cuentas_reales'), []);
  assert.ok(validarEntorno({ ...bien, SMTP_HOST: 'smtp.ficticio.noreservado' }, 'cuentas_reales').some((e) => /SMTP_HOST/.test(e)));
  assert.ok(validarEntorno({ ...bien, CORREO_EQUIPO: 'equipo@ficticio.noreservado' }, 'cuentas_reales').some((e) => /CORREO_EQUIPO/.test(e)));
  assert.ok(validarEntorno({ ...bien, AIRTABLE_TOKEN: '' }, 'cuentas_reales').some((e) => /AIRTABLE_TOKEN/.test(e)));
});

test('el resumen de resultados no lleva claves, la base de Airtable ni el portal de HubSpot', () => {
  // Valores de mentira con la forma de los de verdad.
  const tokenHubspot = 'pat-na1-0a1b2c3d-1111-2222-3333-444455556666';
  const tokenAirtable = 'patFALSO00000000.0123456789abcdef0123456789abcdef';
  const base = 'appFALSA00000000';
  const portal = '98765432';
  const resumen = {
    corridas: [{
      error: 'HubSpot 401 con Bearer ' + tokenHubspot + ' en el portal ' + portal,
      ruta: '/v0/' + base + '/Aspirantes',
      nota: 'Airtable rechazó ' + tokenAirtable,
      cabeceras: 'authorization: Bearer ' + tokenAirtable,
      llamadas: { hubspot: 7, airtable: 6 },
    }],
  };
  const texto = serializarSeguro(resumen, [tokenHubspot, tokenAirtable, base, portal]);
  for (const secreto of [tokenHubspot, tokenAirtable, base, portal, 'pat-na1', 'patFALSO']) assert.ok(!texto.includes(secreto), 'Quedó en el resumen: ' + secreto);
  assert.doesNotMatch(texto, /authorization/i);
  assert.equal(JSON.parse(texto).corridas[0].llamadas.airtable, 6);
});

test('el intermediario rechaza todo DELETE, cuenta las llamadas y en modo simulador solo sale a esta máquina', async () => {
  assert.throws(() => crearIntermediario({ destinos: { hubspot: 'https://crm.ejemplo.test', airtable: url + '/airtable' }, soloLocal: true }), /no es esta máquina/);
  await fetch(url + '/__sim/reiniciar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const inter = crearIntermediario({ destinos: { hubspot: url + '/hubspot', airtable: url + '/airtable' }, soloLocal: true });
  const puerto = await inter.escuchar(0);
  try {
    const base = 'http://127.0.0.1:' + puerto;
    const borrar = await fetch(base + '/airtable/v0/' + BASE_SIMULADA + '/Aspirantes?records%5B%5D=rec00000000000001', { method: 'DELETE', headers: { Authorization: 'Bearer simulador-airtable' } });
    assert.equal(borrar.status, 405);
    const leer = await fetch(base + '/hubspot/crm/properties/2026-09/deals', { headers: { Authorization: 'Bearer simulador-hubspot' } });
    assert.equal(leer.status, 200);
    const registroSim = await (await fetch(url + '/__sim/registro')).json();
    assert.equal(registroSim.filter((r) => r.metodo === 'DELETE').length, 0, 'El DELETE llegó al simulador');
    assert.deepEqual(inter.contarDesde(0), { hubspot: 1, airtable: 0, no_2xx: 1, delete_rechazados: 1 });
    assert.ok(inter.registro.every((r) => !r.ruta.includes(BASE_SIMULADA)), 'La ruta anotada trae la base');
    assert.deepEqual(inter.hosts(), ['127.0.0.1']);
  } finally {
    await inter.cerrar();
  }
});

test('el intermediario guarda el detalle de las respuestas no 2xx sin correos, claves ni cuerpos enviados', async () => {
  // Forma de la respuesta real de HubSpot (14-dic-2026) al crear un contacto con un correo .test.
  const real = JSON.stringify({
    status: 'error',
    message: 'Property values were not valid: [{"isValid":false,"message":"La dirección de correo ana.prueba.01@ejemplo.test no es válida","error":"INVALID_EMAIL","name":"email","details":[]}]',
    correlationId: '00000000-0000-0000-0000-000000000000',
    category: 'VALIDATION_ERROR',
  });
  const d = resumirError(real);
  assert.equal(d.category, 'VALIDATION_ERROR');
  assert.deepEqual(d.propiedades, ['email']);
  assert.match(d.message, /INVALID_EMAIL/);
  assert.ok(!d.message.includes('ana.prueba.01'), d.message);
  assert.deepEqual(resumirError('no es json'), { category: null, message: null, propiedades: [] });

  await fetch(url + '/__sim/reiniciar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const inter = crearIntermediario({ destinos: { hubspot: url + '/hubspot', airtable: url + '/airtable' }, soloLocal: true });
  const base = 'http://127.0.0.1:' + (await inter.escuchar(0));
  try {
    const marca = inter.marca();
    const cuerpo = { filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: 'ana.prueba.01@ejemplo.test' }] }], limit: 500 };
    const r = await fetch(base + '/hubspot/crm/objects/2026-09/contacts/search', { method: 'POST', headers: { Authorization: 'Bearer simulador-hubspot', 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
    assert.equal(r.status, 400);
    const rechazos = inter.rechazosDesde(marca);
    assert.equal(rechazos.length, 1);
    assert.deepEqual({ ...rechazos[0], message: undefined }, { servicio: 'hubspot', metodo: 'POST', ruta: '/crm/objects/2026-09/contacts/search', estado: 400, category: 'VALIDATION_ERROR', message: undefined, propiedades: [] });
    assert.match(rechazos[0].message, /limit/);
    const texto = JSON.stringify(inter.registro);
    assert.ok(!texto.includes('ana.prueba.01') && !/simulador-hubspot|authorization/i.test(texto), texto);
  } finally {
    await inter.cerrar();
  }
});

test('la revisión de la cuenta dice qué falta y con qué comando, y pasa con todo en su sitio', () => {
  const vacia = revisarPreparacion({ pipeline: { stages: [{ id: 'appointmentscheduled' }] }, propiedades: { contacts: [], deals: [] }, tablas: [] }, ETAPAS, COHORTES);
  assert.ok(vacia.some((f) => /etapas del pipeline/.test(f.que) && /preparar:hubspot/.test(f.comando)));
  assert.ok(vacia.some((f) => /propiedades de negocios: clave_solicitud/.test(f.que)));
  assert.ok(vacia.some((f) => /tabla Indicadores/.test(f.que) && /preparar:airtable/.test(f.comando)));
  const completa = {
    pipeline: { stages: ETAPAS.etapas.map((e) => ({ id: e.hubspot_id })) },
    propiedades: { contacts: PROPIEDADES.contacts.map((p) => p.name), deals: PROPIEDADES.deals.map((p) => p.name) },
    tablas: TABLAS.map((t) => ({
      name: t.name,
      fields: [...t.fields, ...(t.enlaces || []).map((e) => ({ name: e.name, type: 'multipleRecordLinks' })), ...(t.name === 'Cohortes' ? [{ name: 'Aspirantes', type: 'multipleRecordLinks' }] : [])],
    })),
    cohortes: COHORTES.map((c) => c.codigo),
  };
  assert.deepEqual(revisarPreparacion(completa, ETAPAS, COHORTES), []);
  const sinCohorte = revisarPreparacion({ ...completa, cohortes: completa.cohortes.slice(1) }, ETAPAS, COHORTES);
  assert.ok(sinCohorte.some((f) => f.que.includes(COHORTES[0].codigo)));
});

test('el cuadre por la API da lo mismo que cuadre.mjs sobre el simulador', async () => {
  const envSim = { HUBSPOT_BASE_URL: url + '/hubspot', HUBSPOT_TOKEN: 'simulador-hubspot', HUBSPOT_PIPELINE_ID: 'default', AIRTABLE_BASE_URL: url + '/airtable', AIRTABLE_TOKEN: 'simulador-airtable', AIRTABLE_BASE_ID: BASE_SIMULADA };
  const json = { 'content-type': 'application/json' };
  await fetch(url + '/__sim/reiniciar', { method: 'POST', headers: json, body: '{}' });
  for (const [script, args] of [['scripts/preparar_hubspot.mjs', ['--reemplazar-etapas-de-default']], ['scripts/preparar_airtable.mjs', []]]) {
    const r = await correr(script, args, envSim);
    assert.equal(r.codigo, 0, r.salida);
  }
  // 6 negocios ficticios que pasan por etapas en fechas fijas.
  const hs = (metodo, r, cuerpo) => fetch(url + '/hubspot' + r, { method: metodo, headers: { Authorization: 'Bearer simulador-hubspot', ...json }, body: JSON.stringify(cuerpo) }).then((x) => x.json());
  const movimientos = [[], ['contactado'], ['contactado', 'pago_pendiente'], ['contactado', 'pago_pendiente', 'matriculado'], ['contactado', 'no_continua'], ['contactado', 'pago_pendiente']];
  for (let i = 0; i < movimientos.length; i++) {
    await fetch(url + '/__sim/reloj', { method: 'POST', headers: json, body: JSON.stringify({ ahora: '2027-01-0' + (i + 1) + 'T15:00:00.000Z' }) });
    const n = await hs('POST', '/crm/objects/2026-09/deals', { properties: { dealname: 'Aspirante ficticio ' + i, pipeline: 'default', dealstage: 'solicitud_recibida', clave_solicitud: 'ficticio' + i + '@ejemplo.test|INC-2027-01' } });
    let dia = 2 + i;
    for (const etapa of movimientos[i]) {
      dia += 1 + (i % 3);
      await fetch(url + '/__sim/hubspot/negocios/' + n.id + '/etapa', { method: 'POST', headers: json, body: JSON.stringify({ etapa, fecha: '2027-01-' + String(dia).padStart(2, '0') + 'T16:00:00.000Z' }) });
    }
  }
  // Indicadores con las cifras del recálculo, y una cambiada a propósito: los dos cuadres deben ver esa misma diferencia.
  const estado = await (await fetch(url + '/__sim/estado')).json();
  const re = recalcular(estado, ETAPAS);
  const registros = ETAPAS.etapas.map((e, i) => {
    const f = re.etapas.find((x) => x.clave === e.clave);
    return { fields: { Clave: '2027-01-20|' + e.clave, Fecha: '2027-01-20', Orden: i + 1, Etapa: e.nombre, Hoy_en_etapa: e.clave === 'contactado' ? f.conteo + 1 : f.conteo, Llegaron: f.llegaron, Conversion: f.conversion, Mediana_dias: f.mediana_dias } };
  });
  const at = await fetch(url + '/airtable/v0/' + BASE_SIMULADA + '/Indicadores', { method: 'POST', headers: { Authorization: 'Bearer simulador-airtable', ...json }, body: JSON.stringify({ records: registros }) });
  assert.equal(at.status, 200);

  const viejo = await correr('scripts/cuadre.mjs', [], { SIM_URL: url });
  const nuevo = await correr('scripts/cuadre_real.mjs', ['--simulador', '--sim-url', url]);
  assert.match(viejo.salida, /Corte 2027-01-20: 20 cifras revisadas, 1 diferencias\./);
  assert.match(nuevo.salida, /Corte 2027-01-20: 20 cifras revisadas, 1 diferencias\./);
  const diferencias = (s) => s.split(/\r?\n/).filter((l) => l.startsWith('  {'));
  assert.deepEqual(diferencias(nuevo.salida), diferencias(viejo.salida));
  assert.match(nuevo.salida, /Llamadas: HubSpot 1, Airtable 1 \(solo lecturas\)/);

  // Y por dentro: el recálculo con los datos traídos por la API es idéntico al que usa el estado completo del simulador.
  const { pedir, llamadas } = crearPedidor({ hubspot: { base: url + '/hubspot', token: 'simulador-hubspot' }, airtable: { base: url + '/airtable', token: 'simulador-airtable' } });
  const c = await cuadrePorApi({ pedir, etapas: ETAPAS, baseId: BASE_SIMULADA });
  assert.deepEqual(c.recalculo, re);
  assert.deepEqual(llamadas, { hubspot: 1, airtable: 1 });
  await assert.rejects(pedir('airtable', 'PATCH', '/v0/' + BASE_SIMULADA + '/Indicadores', {}), /solo lee/);
});
