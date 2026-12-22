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

// Evalúa una expresión «={{ ... }}» de un nodo (la condición de un IF o un parámetro de la URL).
function evaluar(expresion, json, nodos) {
  const $ = (nombre) => ({ first: () => ({ json: nodos[nombre] }) });
  return new Function('$json', '$', 'return (' + expresion.replace(/^=\{\{|\}\}$/g, '') + ')')(json, $);
}
const nodoDe = (nombre) => flujo('01_entrada').nodes.find((n) => n.name === nombre);
const condicion = (nombre) => nodoDe(nombre).parameters.conditions.conditions[0].leftValue;
const salidas = (nombre) => flujo('01_entrada').connections[nombre].main.map((s) => s.map((c) => c.node));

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

test('cupo: quien queda en «No continúa» deja de ocuparlo, sin contarlo dos veces si ya le quitaron la fila', () => {
  const ctx = { 'Revisar cupo': { cohorte_id: 'recC', inscritos: 3, cupos: 2, datos: { cohorte: 'EXP-2027-01' } } };
  const negocio = (clave) => ({ properties: { clave_solicitud: clave, dealstage: 'no_continua' } });
  const deOtra = { results: [negocio('ana@ejemplo.test|INC-2027-01')] };
  const deEsta = { results: [negocio('ana@ejemplo.test|INC-2027-01'), negocio('luis@ejemplo.test|EXP-2027-01'), negocio('eva@ejemplo.test|EXP-2027-01')] };
  assert.equal(evaluar(condicion('¿Alguno es de esta cohorte?'), deOtra, ctx), false);
  assert.equal(evaluar(condicion('¿Alguno es de esta cohorte?'), { results: [] }, ctx), false);
  assert.equal(evaluar(condicion('¿Alguno es de esta cohorte?'), deEsta, ctx), true);
  const formula = nodoDe('Airtable: filas de esos negocios').parameters.queryParameters.parameters[0].value;
  assert.equal(evaluar(formula, deEsta, ctx), "OR({Solicitud}='luis@ejemplo.test|EXP-2027-01',{Solicitud}='eva@ejemplo.test|EXP-2027-01')");
  const fila = (cohorte) => ({ fields: { Cohorte: cohorte } });
  const libera = (records) => evaluar(condicion('¿Se liberó un cupo?'), { records }, ctx);
  assert.equal(libera([fila(['recC']), fila(['recC'])]), true); // 3 inscritos - 2 en «No continúa» = 1 de 2 cupos
  assert.equal(libera([fila(['recC']), fila(undefined)]), false); // a uno ya le quitaron la cohorte: 3 - 1 = 2 de 2
  assert.equal(libera([]), false);
  // Se pregunta por los de «No continúa» antes de mandar a la cola, y solo si la persona no tenía negocio.
  assert.deepEqual(salidas('¿Ya tenía negocio?'), [['HubSpot: buscar contacto por correo'], ['HubSpot: negocios en No continúa']]);
  assert.deepEqual(salidas('¿Se liberó un cupo?'), [['HubSpot: buscar contacto por correo'], ['Preparar revisión']]);
});

test('quien está en «No continúa» y vuelve a inscribirse va a la cola con un motivo cierto para retirados y no admitidos', () => {
  const leido = (etapa) => ({ results: [{ id: '900', properties: { dealstage: etapa } }] });
  assert.equal(evaluar(condicion('¿Estaba en No continúa?'), leido('no_continua'), {}), true);
  assert.equal(evaluar(condicion('¿Estaba en No continúa?'), leido('contactado'), {}), false);
  assert.deepEqual(salidas('¿Ya tiene negocio?')[0], ['¿Estaba en No continúa?']);
  assert.deepEqual(salidas('¿Estaba en No continúa?'), [['Preparar revisión'], ['Negocio listo']]);
  const ctx = { clave_solicitud: 'laura.pena@ejemplo.test|INC-2027-01', datos: { correo: 'laura.pena@ejemplo.test' }, motivos: [], clave_revision: null, recibida: '2027-01-20T15:00:00.000Z' };
  const [volvio] = correrNodo('01_entrada', 'Preparar revisión', { nodos: { 'Revisar cupo': ctx, '¿Estaba en No continúa?': {} } });
  assert.equal(volvio.json.fila.Motivo, 'solicitud_cerrada');
  assert.match(volvio.json.fila.Clave, /^cerrada-[0-9a-f]{16}$/);
  assert.equal(volvio.json.fila.Correo, 'laura.pena@ejemplo.test');
  // El motivo sale en la cola y también en la pantalla de quien envía: no puede decir que se retiró, quizá no fue admitido.
  assert.equal(volvio.json.fila.Detalle, 'Ya había una solicitud cerrada para esta cohorte.');
  assert.doesNotMatch(volvio.json.fila.Motivo + volvio.json.fila.Detalle, /retir/i);
  // Sin pasar por ahí, el motivo y la clave siguen siendo los de la revisión del cupo.
  const [sinCupo] = correrNodo('01_entrada', 'Preparar revisión', { nodos: { 'Revisar cupo': { ...ctx, motivos: ['cohorte_sin_cupo'], clave_revision: 'cupo-1' } } });
  assert.deepEqual([sinCupo.json.fila.Motivo, sinCupo.json.fila.Clave], ['cohorte_sin_cupo', 'cupo-1']);
});
