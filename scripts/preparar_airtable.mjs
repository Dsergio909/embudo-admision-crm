// Prepara la base de Airtable (o el simulador): tablas, campos y cohortes de ejemplo.
// Se puede correr varias veces: lo que ya existe no se vuelve a crear.
// Uso: node scripts/preparar_airtable.mjs   (lee .env)
import { readFileSync } from 'node:fs';
import { cargarEntorno, clienteApi, requerido, pausa } from './lib/api.mjs';
import { TABLAS } from './lib/esquema.mjs';

cargarEntorno();
const llamar = clienteApi();
const base = requerido('AIRTABLE_BASE_ID');
const cohortes = JSON.parse(readFileSync(new URL('../config/cohortes.json', import.meta.url), 'utf8')).cohortes;

async function esquema() {
  const r = await llamar('airtable', 'GET', '/v0/meta/bases/' + base + '/tables');
  if (r.estado !== 200) throw new Error('No pude leer la base ' + base + ': ' + r.estado + ' ' + JSON.stringify(r.datos));
  return r.datos.tables;
}

let tablas = await esquema();
for (const t of TABLAS) {
  if (tablas.some((x) => x.name === t.name)) {
    console.log('  ya existe la tabla ' + t.name);
    continue;
  }
  const r = await llamar('airtable', 'POST', '/v0/meta/bases/' + base + '/tables', { name: t.name, description: t.description, fields: t.fields });
  if (r.estado !== 200) throw new Error('No pude crear la tabla ' + t.name + ': ' + r.estado + ' ' + JSON.stringify(r.datos));
  console.log('  creada la tabla ' + t.name);
  await pausa(250);
}
tablas = await esquema();
// En una base que ya tenía la tabla (de una versión anterior), se agregan los campos que falten.
let confirmacionNueva = false;
for (const t of TABLAS) {
  const tabla = tablas.find((x) => x.name === t.name);
  for (const campo of t.fields) {
    if (tabla.fields.some((f) => f.name === campo.name)) continue;
    const r = await llamar('airtable', 'POST', '/v0/meta/bases/' + base + '/tables/' + tabla.id + '/fields', campo);
    if (r.estado !== 200) throw new Error('No pude crear el campo ' + t.name + '.' + campo.name + ': ' + r.estado + ' ' + JSON.stringify(r.datos));
    console.log('  creado el campo ' + t.name + '.' + campo.name);
    if (t.name === 'Aspirantes' && campo.name === 'Confirmacion_enviada') confirmacionNueva = true;
    await pausa(250);
  }
}

// Los aspirantes que ya estaban recibieron su confirmación con la versión anterior, que no la anotaba.
// Si el campo llega vacío, el flujo 01 se la volvería a mandar cuando reenvíen la ficha: se marcan como enviadas.
if (confirmacionNueva) {
  const ids = [];
  let offset = '';
  do {
    const r = await llamar('airtable', 'GET', '/v0/' + base + '/Aspirantes?pageSize=100&fields%5B%5D=Solicitud' + (offset ? '&offset=' + encodeURIComponent(offset) : ''));
    if (r.estado !== 200) throw new Error('No pude leer Aspirantes: ' + r.estado + ' ' + JSON.stringify(r.datos));
    ids.push(...r.datos.records.map((x) => x.id));
    offset = r.datos.offset || '';
  } while (offset);
  for (let i = 0; i < ids.length; i += 10) {
    const lote = ids.slice(i, i + 10).map((id) => ({ id, fields: { Confirmacion_enviada: true } }));
    const r = await llamar('airtable', 'PATCH', '/v0/' + base + '/Aspirantes', { records: lote });
    if (r.estado !== 200) throw new Error('No pude marcar las confirmaciones anteriores: ' + r.estado + ' ' + JSON.stringify(r.datos));
    await pausa(250);
  }
  console.log('  ' + ids.length + ' aspirantes que ya estaban quedaron con Confirmacion_enviada (los confirmó la versión anterior)');
}
tablas = await esquema();
for (const t of TABLAS) {
  for (const enlace of t.enlaces || []) {
    const tabla = tablas.find((x) => x.name === t.name);
    if (tabla.fields.some((f) => f.name === enlace.name)) continue;
    const destino = tablas.find((x) => x.name === enlace.tabla);
    const r = await llamar('airtable', 'POST', '/v0/meta/bases/' + base + '/tables/' + tabla.id + '/fields', { name: enlace.name, type: 'multipleRecordLinks', options: { linkedTableId: destino.id } });
    if (r.estado !== 200) throw new Error('No pude crear el enlace ' + t.name + '.' + enlace.name + ': ' + r.estado + ' ' + JSON.stringify(r.datos));
    console.log('  creado el enlace ' + t.name + '.' + enlace.name + ' -> ' + enlace.tabla);
    await pausa(250);
  }
}

// El flujo 01 cuenta los inscritos con el campo inverso «Aspirantes» de la tabla Cohortes.
tablas = await esquema();
const inverso = tablas.find((x) => x.name === 'Cohortes').fields.find((f) => f.type === 'multipleRecordLinks');
if (!inverso || inverso.name !== 'Aspirantes') {
  console.log('  OJO: en Cohortes el campo enlazado se llama «' + (inverso && inverso.name) + '». Renómbralo a «Aspirantes» en Airtable.');
  process.exitCode = 1;
}

const filas = cohortes.map((c) => ({ fields: { Codigo: c.codigo, Curso: c.curso, Inicio: c.inicio, Cupos: c.cupos } }));
const r = await llamar('airtable', 'PATCH', '/v0/' + base + '/Cohortes', { performUpsert: { fieldsToMergeOn: ['Codigo'] }, records: filas });
if (r.estado !== 200) throw new Error('No pude cargar las cohortes: ' + r.estado + ' ' + JSON.stringify(r.datos));
console.log('  cohortes cargadas: ' + r.datos.createdRecords.length + ' nuevas, ' + r.datos.updatedRecords.length + ' actualizadas');
