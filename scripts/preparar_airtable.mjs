// Prepara la base de Airtable (o el simulador): tablas, campos y cohortes de ejemplo.
// Se puede correr varias veces: lo que ya existe no se vuelve a crear.
// Uso: node scripts/preparar_airtable.mjs   (lee .env)
import { readFileSync } from 'node:fs';
import { cargarEntorno, clienteApi, requerido, pausa } from './lib/api.mjs';

cargarEntorno();
const llamar = clienteApi();
const base = requerido('AIRTABLE_BASE_ID');
const cohortes = JSON.parse(readFileSync(new URL('../config/cohortes.json', import.meta.url), 'utf8')).cohortes;

const texto = (name) => ({ name, type: 'singleLineText' });
const largo = (name) => ({ name, type: 'multilineText' });
const numero = (name, precision = 0) => ({ name, type: 'number', options: { precision } });
const fecha = (name) => ({ name, type: 'date', options: { dateFormat: { name: 'iso' } } });
const fechaHora = (name) => ({ name, type: 'dateTime', options: { timeZone: 'America/Bogota', dateFormat: { name: 'iso' }, timeFormat: { name: '24hour' } } });
const casilla = (name) => ({ name, type: 'checkbox', options: { color: 'greenBright', icon: 'check' } });
const opciones = (name, lista) => ({ name, type: 'singleSelect', options: { choices: lista.map((n) => ({ name: n })) } });

// El primer campo de cada tabla es su campo principal.
const TABLAS = [
  { name: 'Cohortes', description: 'Cohortes ficticias con sus cupos.', fields: [texto('Codigo'), texto('Curso'), fecha('Inicio'), numero('Cupos')] },
  {
    name: 'Aspirantes',
    description: 'Una fila por solicitud (correo + cohorte) que entró a HubSpot, como el negocio.',
    fields: [texto('Solicitud'), texto('Correo'), texto('Nombre'), { name: 'Celular', type: 'phoneNumber' }, texto('Ciudad'), opciones('Calificacion', ['A', 'B', 'C']), numero('Puntos'), texto('HubSpot_contacto'), texto('HubSpot_negocio'), fecha('Recibida'), casilla('Confirmacion_enviada')],
    enlaces: [{ name: 'Cohorte', tabla: 'Cohortes' }],
  },
  {
    name: 'Revision_manual',
    description: 'Solicitudes que no entraron al CRM y por qué. Las revisa una persona.',
    fields: [texto('Clave'), texto('Motivo'), largo('Detalle'), texto('Correo'), largo('Datos'), fechaHora('Recibida'), opciones('Estado', ['Pendiente', 'Resuelta'])],
  },
  {
    name: 'Indicadores',
    description: 'Cifras del embudo por fecha de corte (flujo 03_reporte).',
    fields: [texto('Clave'), fecha('Fecha'), numero('Orden'), texto('Etapa'), numero('Hoy_en_etapa'), numero('Llegaron'), numero('Conversion', 3), numero('Mediana_dias', 1)],
  },
  {
    name: 'Resumenes',
    description: 'Un registro por día con resumen enviado al equipo (evita mandarlo dos veces).',
    fields: [texto('Fecha'), numero('Quietos'), numero('Recordatorios'), casilla('Enviado')],
  },
];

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
