// Corre el código de algunos nodos Code de workflows/ fuera de n8n, con $input y $() de mentira.
// Así se prueba el código que de verdad va en los flujos, no solo las funciones de src/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const flujo = (archivo) => JSON.parse(readFileSync(new URL('../workflows/' + archivo + '.json', import.meta.url), 'utf8'));

// nodos: { nombre: json } para los que ya corrieron con item; { nombre: 'sin_item' } para los que
// corrieron pero fallaron por su salida de error (n8n los da por ejecutados y first(0) da undefined).
function correrNodo(archivo, nombreNodo, { entrada = {}, nodos = {}, env = {} } = {}) {
  const nodo = flujo(archivo).nodes.find((n) => n.name === nombreNodo);
  assert.ok(nodo, nombreNodo + ' no está en ' + archivo);
  const $ = (nombre) => {
    const ejecutado = Object.prototype.hasOwnProperty.call(nodos, nombre);
    const item = ejecutado && nodos[nombre] !== 'sin_item' ? { json: nodos[nombre] } : undefined;
    return { isExecuted: ejecutado, first: () => item, all: () => (item ? [item] : []) };
  };
  const $input = { first: () => ({ json: entrada }), all: () => [{ json: entrada }] };
  const ejecutar = new Function('$input', '$', '$env', '$prevNode', nodo.parameters.jsCode);
  return ejecutar($input, $, env, { name: 'Negocio listo' });
}

const SOLICITUD = {
  nombres: 'Laura', apellidos: 'Peña Muñoz', correo: 'laura.pena@ejemplo.test', celular: '300 000 0001', ciudad: 'Bogotá',
  cohorte: 'INC-2027-01', situacion: 'empleado', experiencia: 'de_1_a_3', financia: 'no', autoriza_datos: 'si',
};

test('Fecha de corte rechaza un hoy que no es una fecha real (31 de febrero, mes 99)', () => {
  for (const archivo of ['02_seguimiento', '03_reporte']) {
    for (const malo of ['2027-02-31', '2027-99-99']) {
      assert.throws(() => correrNodo(archivo, 'Fecha de corte', { entrada: { body: { hoy: malo } } }), /fecha real/, archivo + ' ' + malo);
    }
    const [salida] = correrNodo(archivo, 'Fecha de corte', { entrada: { body: { hoy: '2027-02-28' } } });
    assert.equal(salida.json.hoy, '2027-02-28', archivo);
  }
});

test('Fallo técnico no se rompe si falló «Negocio listo» o «Contacto listo»: usa el último nodo con datos', () => {
  const ctx = { clave_solicitud: 'laura.pena@ejemplo.test|INC-2027-01', datos: { correo: 'laura.pena@ejemplo.test' }, recibida: '2027-01-20T15:00:00.000Z' };
  const [salida] = correrNodo('01_entrada', 'Fallo técnico', {
    entrada: { error: { message: 'No se pudo crear el negocio' } },
    nodos: { 'Negocio listo': 'sin_item', 'Contacto listo': 'sin_item', 'Revisar cupo': ctx, 'Validar y normalizar': {} },
  });
  assert.equal(salida.json.fila.Motivo, 'error_tecnico');
  assert.equal(salida.json.fila.Correo, 'laura.pena@ejemplo.test');
  assert.equal(salida.json.fila.Recibida, ctx.recibida);
});

test('el flujo 01 guarda la fecha de autorización y la de recibida en día de Bogotá, no en UTC', () => {
  // 21-ene a las 2:30 a. m. UTC = 20-ene a las 9:30 p. m. en Bogotá.
  const [validada] = correrNodo('01_entrada', 'Validar y normalizar', { entrada: { body: SOLICITUD } });
  const v = { ...validada.json, recibida: '2027-01-21T02:30:00.000Z' };
  const cohorte = { id: 'recCohorte1', fields: { Codigo: 'INC-2027-01', Cupos: 25, Aspirantes: [], Curso: 'X', Inicio: '2027-02-08' } };
  const [cupo] = correrNodo('01_entrada', 'Revisar cupo', {
    entrada: { records: [] },
    nodos: { 'Validar y normalizar': v, 'Airtable: buscar cohorte': { records: [cohorte] } },
  });
  assert.equal(cupo.json.contacto.properties.fecha_autorizacion_datos, '2027-01-20');
  const [listo] = correrNodo('01_entrada', 'Negocio listo', {
    nodos: { 'Contacto listo': { ...cupo.json, contacto_id: '501' }, 'HubSpot: crear negocio': { id: '901' } },
  });
  assert.equal(listo.json.aspirante.Recibida, '2027-01-20');
});
