// Contrato del simulador: rutas, cuerpos y códigos de error que usan los flujos (ver simulador/CONTRATO.md).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crearSimulador, BASE_SIMULADA } from '../simulador/servidor.mjs';

let sim;
let url;
const HS = { authorization: 'Bearer simulador-hubspot', 'content-type': 'application/json' };
const AT = { authorization: 'Bearer simulador-airtable', 'content-type': 'application/json' };

async function pedir(metodo, ruta, cuerpo, encabezados) {
  const r = await fetch(url + ruta, { method: metodo, headers: encabezados || { 'content-type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  const texto = await r.text();
  return { estado: r.status, datos: texto ? JSON.parse(texto) : null };
}
const hs = (m, r, c) => pedir(m, '/hubspot' + r, c, HS);
const at = (m, r, c) => pedir(m, '/airtable' + r, c, AT);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  sim = crearSimulador({ retrasoBusquedaMs: 0, esperaTimeoutMs: 300 });
  const puerto = await sim.escuchar(0);
  url = 'http://127.0.0.1:' + puerto;
});
after(() => sim.cerrar());

async function prepararHubspot() {
  await pedir('POST', '/__sim/reiniciar', {});
  await hs('POST', '/crm/properties/2026-09/deals', { name: 'clave_solicitud', label: 'Clave', type: 'string', fieldType: 'text', groupName: 'dealinformation', hasUniqueValue: true });
  await hs('POST', '/crm/properties/2026-09/contacts', { name: 'calificacion', label: 'Calificación', type: 'enumeration', fieldType: 'select', groupName: 'contactinformation', options: [{ label: 'A', value: 'A' }, { label: 'B', value: 'B' }] });
}

test('HubSpot: sin token responde 401', async () => {
  const r = await pedir('POST', '/hubspot/crm/objects/2026-09/contacts', { properties: {} });
  assert.equal(r.estado, 401);
  assert.equal(r.datos.status, 'error');
});

test('HubSpot: crear contacto, 409 si el correo ya existe y actualizar por correo', async () => {
  await prepararHubspot();
  const a = await hs('POST', '/crm/objects/2026-09/contacts', { properties: { email: 'Ana@Ejemplo.test', firstname: 'Ana' } });
  assert.equal(a.estado, 201);
  assert.equal(a.datos.properties.email, 'ana@ejemplo.test');
  const b = await hs('POST', '/crm/objects/2026-09/contacts', { properties: { email: 'ana@ejemplo.test' } });
  assert.equal(b.estado, 409);
  assert.equal(b.datos.category, 'CONFLICT');
  assert.match(b.datos.message, new RegExp('Existing ID: ' + a.datos.id));
  const c = await hs('PATCH', '/crm/objects/2026-09/contacts/ana%40ejemplo.test?idProperty=email', { properties: { firstname: 'Ana María' } });
  assert.equal(c.estado, 200);
  assert.equal(c.datos.id, a.datos.id);
  const d = await hs('PATCH', '/crm/objects/2026-09/contacts/999', { properties: { firstname: 'x' } });
  assert.equal(d.estado, 404);
});

test('HubSpot: propiedades que no existen, de solo lectura u opciones inválidas dan 400', async () => {
  await prepararHubspot();
  const a = await hs('POST', '/crm/objects/2026-09/contacts', { properties: { email: 'b@ejemplo.test', inventada: 'x' } });
  assert.equal(a.estado, 400);
  assert.equal(a.datos.category, 'VALIDATION_ERROR');
  const b = await hs('POST', '/crm/objects/2026-09/contacts', { properties: { email: 'b@ejemplo.test', calificacion: 'Z' } });
  assert.equal(b.estado, 400);
  const c = await hs('POST', '/crm/objects/2026-09/contacts', { properties: { email: 'b@ejemplo.test', createdate: '2020-01-01' } });
  assert.equal(c.estado, 400);
});

test('HubSpot: la búsqueda ve los cambios con retraso (como la real)', async () => {
  await prepararHubspot();
  await pedir('POST', '/__sim/retraso', { ms: 200 });
  await hs('POST', '/crm/objects/2026-09/contacts', { properties: { email: 'c@ejemplo.test' } });
  const cuerpo = { filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: 'C@EJEMPLO.TEST' }] }], limit: 1 };
  assert.equal((await hs('POST', '/crm/objects/2026-09/contacts/search', cuerpo)).datos.total, 0);
  await esperar(260);
  assert.equal((await hs('POST', '/crm/objects/2026-09/contacts/search', cuerpo)).datos.total, 1);
  await pedir('POST', '/__sim/retraso', { ms: 0 });
});

test('HubSpot: negocio con asociación, clave única, etapa válida y lectura por lote', async () => {
  await prepararHubspot();
  const pl = await hs('PUT', '/crm/pipelines/2026-09/deals/default', { label: 'Admisiones', displayOrder: 0, stages: [{ label: 'Uno', displayOrder: 0, stageId: 'uno', metadata: { probability: '0.1' } }, { label: 'Dos', displayOrder: 1, stageId: 'dos', metadata: { probability: '1.0' } }] });
  assert.equal(pl.estado, 200);
  const c = await hs('POST', '/crm/objects/2026-09/contacts', { properties: { email: 'd@ejemplo.test' } });
  const asoc = [{ to: { id: c.datos.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }];
  const n = await hs('POST', '/crm/objects/2026-09/deals', { properties: { dealname: 'D', dealstage: 'uno', pipeline: 'default', clave_solicitud: 'd@ejemplo.test|X' }, associations: asoc });
  assert.equal(n.estado, 201);
  const repetido = await hs('POST', '/crm/objects/2026-09/deals', { properties: { dealname: 'D2', dealstage: 'uno', pipeline: 'default', clave_solicitud: 'd@ejemplo.test|X' }, associations: asoc });
  assert.equal(repetido.estado, 409);
  const malaEtapa = await hs('POST', '/crm/objects/2026-09/deals', { properties: { dealname: 'D3', dealstage: 'nada', pipeline: 'default' } });
  assert.equal(malaEtapa.estado, 400);
  const lote = await hs('POST', '/crm/objects/2026-09/deals/batch/read', { idProperty: 'clave_solicitud', inputs: [{ id: 'd@ejemplo.test|X' }], properties: ['dealname'] });
  assert.equal(lote.estado, 200);
  assert.equal(lote.datos.results[0].id, n.datos.id);
  const falta = await hs('POST', '/crm/objects/2026-09/deals/batch/read', { idProperty: 'clave_solicitud', inputs: [{ id: 'nadie|X' }] });
  assert.equal(falta.estado, 207);
  assert.equal(falta.datos.results.length, 0);
  const estado = await pedir('GET', '/__sim/estado');
  assert.deepEqual(estado.datos.hubspot.negocios[0].asociaciones, [c.datos.id]);
  // Como HubSpot: no deja quitar una etapa que todavía tiene negocios.
  const quitar = await hs('PUT', '/crm/pipelines/2026-09/deals/default', { label: 'Admisiones', displayOrder: 0, stages: [{ label: 'Dos', displayOrder: 0, stageId: 'dos', metadata: { probability: '1.0' } }] });
  assert.equal(quitar.estado, 400);
});

test('HubSpot: mover de etapa deja fecha de entrada y de salida, y la búsqueda pagina', async () => {
  await prepararHubspot();
  await hs('PUT', '/crm/pipelines/2026-09/deals/default', { label: 'A', displayOrder: 0, stages: [{ label: 'Uno', displayOrder: 0, stageId: 'uno', metadata: { probability: '0.1' } }, { label: 'Dos', displayOrder: 1, stageId: 'dos', metadata: { probability: '0.5' } }] });
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await hs('POST', '/crm/objects/2026-09/deals', { properties: { dealname: 'N' + i, dealstage: 'uno' } })).datos.id);
  await hs('PATCH', '/crm/objects/2026-09/deals/' + ids[0], { properties: { dealstage: 'dos' } });
  const leido = await hs('GET', '/crm/objects/2026-09/deals/' + ids[0] + '?properties=hs_v2_date_entered_dos,hs_v2_date_exited_uno,dealstage');
  assert.equal(leido.datos.properties.dealstage, 'dos');
  assert.ok(leido.datos.properties.hs_v2_date_entered_dos);
  assert.ok(leido.datos.properties.hs_v2_date_exited_uno);
  const p1 = await hs('POST', '/crm/objects/2026-09/deals/search', { filterGroups: [{ filters: [{ propertyName: 'dealstage', operator: 'IN', values: ['uno', 'dos'] }] }], limit: 2 });
  assert.equal(p1.datos.total, 5);
  assert.equal(p1.datos.results.length, 2);
  const p3 = await hs('POST', '/crm/objects/2026-09/deals/search', { filterGroups: [{ filters: [{ propertyName: 'dealstage', operator: 'IN', values: ['uno', 'dos'] }] }], limit: 2, after: '4' });
  assert.equal(p3.datos.results.length, 1);
  assert.equal(p3.datos.paging, undefined);
  const grande = await hs('POST', '/crm/objects/2026-09/deals/search', { limit: 500 });
  assert.equal(grande.estado, 400);
});

test('Inyección de fallos: 429 y 500 con el cuerpo de cada servicio, y tiempo de espera', async () => {
  await prepararHubspot();
  await pedir('POST', '/__sim/fallos', { reglas: [
    { servicio: 'hubspot', metodo: 'POST', ruta: '/contacts/search', tipo: '429', veces: 1 },
    { servicio: 'airtable', ruta: '/tables', tipo: '500', veces: 1 },
    { servicio: 'hubspot', metodo: 'GET', ruta: '/deals/1', tipo: 'timeout', veces: 1 },
  ] });
  const a = await hs('POST', '/crm/objects/2026-09/contacts/search', {});
  assert.equal(a.estado, 429);
  assert.equal(a.datos.errorType, 'RATE_LIMIT');
  assert.equal((await hs('POST', '/crm/objects/2026-09/contacts/search', {})).estado, 200);
  const b = await at('GET', '/v0/meta/bases/' + BASE_SIMULADA + '/tables');
  assert.equal(b.estado, 500);
  assert.equal(b.datos.error.type, 'SERVER_ERROR');
  await assert.rejects(fetch(url + '/hubspot/crm/objects/2026-09/deals/1', { headers: HS, signal: AbortSignal.timeout(1000) }).then((r) => r.text()));
  const estado = await pedir('GET', '/__sim/fallos');
  assert.deepEqual(estado.datos.aplicados, { 429: 1, 500: 1, timeout: 1 });
  await pedir('DELETE', '/__sim/fallos');
});

async function prepararAirtable() {
  await pedir('POST', '/__sim/reiniciar', {});
  const meta = '/v0/meta/bases/' + BASE_SIMULADA + '/tables';
  const coh = await at('POST', meta, { name: 'Cohortes', fields: [{ name: 'Codigo', type: 'singleLineText' }, { name: 'Cupos', type: 'number', options: { precision: 0 } }] });
  const asp = await at('POST', meta, { name: 'Aspirantes', fields: [{ name: 'Correo', type: 'singleLineText' }, { name: 'Calificacion', type: 'singleSelect', options: { choices: [{ name: 'A' }] } }] });
  await at('POST', meta + '/' + asp.datos.id + '/fields', { name: 'Cohorte', type: 'multipleRecordLinks', options: { linkedTableId: coh.datos.id } });
  return { coh, asp };
}

test('Airtable: tablas, enlace con campo inverso y fórmula de filtro', async () => {
  await prepararAirtable();
  const base = '/v0/' + BASE_SIMULADA;
  const c = await at('POST', base + '/Cohortes', { records: [{ fields: { Codigo: 'INC-1', Cupos: 2 } }] });
  assert.equal(c.estado, 200);
  const idCohorte = c.datos.records[0].id;
  assert.match(idCohorte, /^rec[A-Za-z0-9]{14}$/);
  await at('POST', base + '/Aspirantes', { records: [{ fields: { Correo: 'a@ejemplo.test', Cohorte: [idCohorte] } }] });
  const f = await at('GET', base + '/Cohortes?filterByFormula=' + encodeURIComponent("{Codigo}='INC-1'") + '&maxRecords=1');
  assert.equal(f.datos.records.length, 1);
  assert.equal(f.datos.records[0].fields.Aspirantes.length, 1);
  const g = await at('GET', base + '/Aspirantes?filterByFormula=' + encodeURIComponent("LOWER({Correo})='A@EJEMPLO.TEST'"));
  assert.equal(g.datos.records.length, 0);
  const h = await at('GET', base + '/Aspirantes?filterByFormula=' + encodeURIComponent("AND(LOWER({Correo})='a@ejemplo.test', {Cohorte}='INC-1')"));
  assert.equal(h.datos.records.length, 1);
  const mala = await at('GET', base + '/Aspirantes?filterByFormula=' + encodeURIComponent('REGEX_MATCH({Correo}, "x")'));
  assert.equal(mala.estado, 422);
  assert.equal(mala.datos.error.type, 'INVALID_FILTER_BY_FORMULA');
});

test('Airtable: upsert por campo crea una vez y luego actualiza; valida campos y tipos', async () => {
  await prepararAirtable();
  const base = '/v0/' + BASE_SIMULADA;
  const cuerpo = { performUpsert: { fieldsToMergeOn: ['Correo'] }, records: [{ fields: { Correo: 'b@ejemplo.test', Calificacion: 'A' } }] };
  const a = await at('PATCH', base + '/Aspirantes', cuerpo);
  assert.equal(a.datos.createdRecords.length, 1);
  const b = await at('PATCH', base + '/Aspirantes', cuerpo);
  assert.equal(b.datos.createdRecords.length, 0);
  assert.equal(b.datos.updatedRecords.length, 1);
  const malCampo = await at('PATCH', base + '/Aspirantes', { performUpsert: { fieldsToMergeOn: ['Correo'] }, records: [{ fields: { Correo: 'x', Nada: 1 } }] });
  assert.equal(malCampo.datos.error.type, 'UNKNOWN_FIELD_NAME');
  const malaOpcion = await at('PATCH', base + '/Aspirantes', { performUpsert: { fieldsToMergeOn: ['Correo'] }, records: [{ fields: { Correo: 'x', Calificacion: 'Z' } }] });
  assert.equal(malaOpcion.estado, 422);
  const conTypecast = await at('PATCH', base + '/Aspirantes', { typecast: true, performUpsert: { fieldsToMergeOn: ['Correo'] }, records: [{ fields: { Correo: 'x', Calificacion: 'Z' } }] });
  assert.equal(conTypecast.estado, 200);
  const once = Array.from({ length: 11 }, (_, i) => ({ fields: { Correo: 'n' + i } }));
  assert.equal((await at('POST', base + '/Aspirantes', { records: once })).estado, 422);
  const sinTabla = await at('GET', base + '/NoExiste');
  assert.equal(sinTabla.estado, 404);
  const sinToken = await pedir('GET', '/airtable' + base + '/Aspirantes');
  assert.equal(sinToken.estado, 401);
});
