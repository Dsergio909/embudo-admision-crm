import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import seguimiento from '../src/seguimiento.js';
import plantillas from '../src/plantillas.js';
import { recalcular, compararIndicadores, indicadoresDesdeAirtable, CAMPOS_AIRTABLE } from '../scripts/cuadre.mjs';

const { evaluarNegocio, diaBogota, diasEntre, correoDeClave, calcularIndicadores, mediana } = seguimiento;
const etapas = JSON.parse(readFileSync(new URL('../config/etapas.json', import.meta.url), 'utf8'));
const CONFIG = { etapas: etapas.etapas, dias_quieto_para_recordar: 3, maximo_recordatorios: 2 };

const negocio = (props) => ({ id: '81001', properties: { dealstage: 'contactado', hs_v2_date_entered_contactado: '2027-01-05T15:00:00.000Z', ...props } });

test('día en Bogotá: las 2 a. m. UTC todavía son el día anterior', () => {
  assert.equal(diaBogota('2027-01-06T02:00:00.000Z'), '2027-01-05');
  assert.equal(diaBogota('2027-01-06T05:00:00.000Z'), '2027-01-06');
  assert.equal(diaBogota('2027-01-06'), '2027-01-06');
  assert.equal(diasEntre('2026-12-30', '2027-01-02'), 3);
});

test('recordar solo si lleva MÁS de N días quieto', () => {
  assert.equal(evaluarNegocio(negocio({}), '2027-01-08', CONFIG).recordar, false); // 3 días
  const r = evaluarNegocio(negocio({}), '2027-01-09', CONFIG); // 4 días
  assert.equal(r.recordar, true);
  assert.equal(r.numero, 1);
});

test('nunca dos veces el mismo día y espera N días desde el último', () => {
  assert.equal(evaluarNegocio(negocio({ recordatorios_enviados: '1', ultimo_recordatorio: '2027-01-09' }), '2027-01-09', CONFIG).motivo, 'ya_se_envio_hoy');
  assert.equal(evaluarNegocio(negocio({ recordatorios_enviados: '1', ultimo_recordatorio: '2027-01-09' }), '2027-01-12', CONFIG).recordar, false);
  const r = evaluarNegocio(negocio({ recordatorios_enviados: '1', ultimo_recordatorio: '2027-01-09' }), '2027-01-13', CONFIG);
  assert.equal(r.recordar, true);
  assert.equal(r.numero, 2);
});

test('máximo 2 recordatorios', () => {
  assert.equal(evaluarNegocio(negocio({ recordatorios_enviados: '2', ultimo_recordatorio: '2027-01-01' }), '2027-03-01', CONFIG).motivo, 'maximo_alcanzado');
});

test('etapas cerradas no se recuerdan', () => {
  assert.equal(evaluarNegocio(negocio({ dealstage: 'matriculado' }), '2027-03-01', CONFIG).recordar, false);
  assert.equal(evaluarNegocio(negocio({ dealstage: 'no_continua' }), '2027-03-01', CONFIG).recordar, false);
  assert.equal(evaluarNegocio(negocio({ dealstage: 'etapa_rara' }), '2027-03-01', CONFIG).recordar, false);
});

test('si cambió de etapa después del último recordatorio, cuenta desde la entrada', () => {
  const n = negocio({ hs_v2_date_entered_contactado: '2027-01-20T15:00:00.000Z', recordatorios_enviados: '1', ultimo_recordatorio: '2027-01-10' });
  assert.equal(evaluarNegocio(n, '2027-01-23', CONFIG).recordar, false);
  assert.equal(evaluarNegocio(n, '2027-01-24', CONFIG).recordar, true);
});

test('correo desde la clave de la solicitud', () => {
  assert.equal(correoDeClave('ana.peña@ejemplo.test|INC-2027-01'), 'ana.peña@ejemplo.test');
  assert.equal(correoDeClave(''), null);
  assert.equal(correoDeClave(undefined), null);
});

test('mediana con número par e impar de datos', () => {
  assert.equal(mediana([3, 1, 2]), 2);
  assert.equal(mediana([4, 1, 2, 3]), 2.5);
  assert.equal(mediana([]), null);
});

test('indicadores de n8n y recálculo del cuadre dan igual en un caso armado a mano', () => {
  const d = (s) => '2027-01-' + s + 'T15:00:00.000Z';
  const negocios = [
    { id: '1', properties: { pipeline: 'default', dealstage: 'solicitud_recibida', hs_v2_date_entered_solicitud_recibida: d('01') } },
    { id: '2', properties: { pipeline: 'default', dealstage: 'contactado', hs_v2_date_entered_solicitud_recibida: d('01'), hs_v2_date_exited_solicitud_recibida: d('03'), hs_v2_date_entered_contactado: d('03') } },
    { id: '3', properties: { pipeline: 'default', dealstage: 'matriculado', hs_v2_date_entered_solicitud_recibida: d('02'), hs_v2_date_exited_solicitud_recibida: d('06'), hs_v2_date_entered_contactado: d('06'), hs_v2_date_exited_contactado: d('07'), hs_v2_date_entered_pago_pendiente: d('07'), hs_v2_date_exited_pago_pendiente: d('10'), hs_v2_date_entered_matriculado: d('10') } },
    { id: '4', properties: { pipeline: 'default', dealstage: 'no_continua', hs_v2_date_entered_solicitud_recibida: d('02'), hs_v2_date_exited_solicitud_recibida: d('03'), hs_v2_date_entered_contactado: d('03'), hs_v2_date_exited_contactado: d('09'), hs_v2_date_entered_no_continua: d('09') } },
  ];
  const n8n = calcularIndicadores(negocios, etapas.etapas, '2027-01-20');
  const fila = (c) => n8n.etapas.find((e) => e.clave === c);
  assert.equal(fila('solicitud_recibida').llegaron, 4);
  assert.equal(fila('contactado').llegaron, 3);
  assert.equal(fila('contactado').conversion, 0.75);
  assert.equal(fila('pago_pendiente').llegaron, 1);
  assert.equal(fila('matriculado').conversion, 1);
  assert.equal(fila('solicitud_recibida').mediana_dias, 2); // 2, 4, 1 días
  assert.equal(fila('contactado').mediana_dias, 3.5); // 1 y 6 días
  const recalculo = recalcular({ hubspot: { negocios } }, etapas);
  const { diferencias, cifras } = compararIndicadores(n8n, recalculo);
  assert.deepEqual(diferencias, []);
  assert.equal(cifras, 1 + etapas.etapas.length * 5);
});

test('el cuadre detecta una cifra cambiada', () => {
  const negocios = [{ id: '1', properties: { pipeline: 'default', dealstage: 'contactado', hs_v2_date_entered_solicitud_recibida: '2027-01-01T00:00:00Z', hs_v2_date_entered_contactado: '2027-01-02T00:00:00Z' } }];
  const n8n = calcularIndicadores(negocios, etapas.etapas, '2027-01-20');
  n8n.etapas[1].conteo = 7;
  const { diferencias } = compararIndicadores(n8n, recalcular({ hubspot: { negocios } }, etapas));
  assert.equal(diferencias.length, 1);
});

test('las plantillas escapan lo que escribió la persona', () => {
  const c = plantillas.correoConfirmacion({ nombres: '<b>Ana</b>', negocio_id: '1', curso: 'X', cohorte: 'INC-2027-01', inicio: '2027-02-08' });
  assert.ok(!c.html.includes('<b>Ana</b>'));
  assert.ok(c.html.includes('&lt;b&gt;Ana&lt;/b&gt;'));
  assert.ok(c.texto.includes('Hola, <b>Ana</b>:'));
  const i = plantillas.informeHtml({ fecha: '2027-01-20', total_negocios: 0, etapas: [{ nombre: '<x>', embudo: true, conteo: 0, llegaron: 0, conversion: null, mediana_dias: null, salieron: 0 }] });
  assert.ok(i.includes('&lt;x&gt;'));
});

test('contra Airtable, una etapa sin fila cuenta como diferencia (no como cero)', () => {
  const negocios = [{ id: '1', properties: { pipeline: 'default', dealstage: 'solicitud_recibida', hs_v2_date_entered_solicitud_recibida: '2027-01-01T00:00:00Z' } }];
  const recalculo = recalcular({ hubspot: { negocios } }, etapas);
  const filas = recalculo.etapas.map((r) => ({ fields: { Etapa: etapas.etapas.find((e) => e.clave === r.clave).nombre, Hoy_en_etapa: r.conteo, Llegaron: r.llegaron, Conversion: r.conversion, Mediana_dias: r.mediana_dias } }));
  const opciones = { campos: CAMPOS_AIRTABLE, conTotal: false };
  const completo = compararIndicadores(indicadoresDesdeAirtable(filas, etapas), recalculo, opciones);
  assert.deepEqual(completo.diferencias, []);
  assert.equal(completo.cifras, etapas.etapas.length * CAMPOS_AIRTABLE.length);
  const falta = compararIndicadores(indicadoresDesdeAirtable(filas.slice(0, -1), etapas), recalculo, opciones);
  assert.equal(falta.diferencias.length, CAMPOS_AIRTABLE.length);
});

test('un contador de recordatorios que no es número no se salta el máximo', () => {
  for (const malo of ['abc', '1.5', '-1']) {
    const r = evaluarNegocio(negocio({ recordatorios_enviados: malo }), '2027-03-01', CONFIG);
    assert.equal(r.recordar, false, malo);
    assert.equal(r.motivo, 'contador_no_valido', malo);
  }
});

test('una fecha que no se puede leer no daña la mediana (ni en n8n ni en el cuadre)', () => {
  const d = (s) => '2027-01-' + s + 'T15:00:00.000Z';
  const negocios = [
    { id: '1', properties: { pipeline: 'default', dealstage: 'contactado', hs_v2_date_entered_solicitud_recibida: d('01'), hs_v2_date_exited_solicitud_recibida: d('03'), hs_v2_date_entered_contactado: d('03') } },
    { id: '2', properties: { pipeline: 'default', dealstage: 'contactado', hs_v2_date_entered_solicitud_recibida: 'no es fecha', hs_v2_date_exited_solicitud_recibida: d('05'), hs_v2_date_entered_contactado: d('05') } },
  ];
  const n8n = calcularIndicadores(negocios, etapas.etapas, '2027-01-20');
  assert.equal(n8n.etapas.find((e) => e.clave === 'solicitud_recibida').mediana_dias, 2);
  const recalculo = recalcular({ hubspot: { negocios } }, etapas);
  assert.equal(recalculo.etapas.find((e) => e.clave === 'solicitud_recibida').mediana_dias, 2);
  assert.deepEqual(compararIndicadores(n8n, recalculo).diferencias, []);
});

test('el cuadre no se cae con un negocio en una etapa que no está en la configuración: lo cuenta como diferencia', () => {
  const negocios = [
    { id: '1', properties: { pipeline: 'default', dealstage: 'solicitud_recibida', hs_v2_date_entered_solicitud_recibida: '2027-01-01T00:00:00Z' } },
    { id: '2', properties: { pipeline: 'default', dealstage: 'etapa_rara', hs_v2_date_entered_solicitud_recibida: '2027-01-01T00:00:00Z' } },
  ];
  const recalculo = recalcular({ hubspot: { negocios } }, etapas);
  const { diferencias } = compararIndicadores(calcularIndicadores(negocios, etapas.etapas, '2027-01-20'), recalculo);
  assert.equal(diferencias.length, 1);
  assert.equal(diferencias[0].etapa, 'etapa_rara');
  assert.equal(diferencias[0].recalculo, 1);
});

test('la búsqueda paginada falla a la vista si n8n cortó antes de la última página', () => {
  const { negociosDePaginas } = seguimiento;
  assert.equal(typeof negociosDePaginas, 'function');
  const paginas = [{ results: [{ id: '1' }], paging: { next: { after: '1' } } }, { results: [{ id: '2' }] }];
  assert.deepEqual(negociosDePaginas(paginas).map((n) => n.id), ['1', '2']);
  assert.deepEqual(negociosDePaginas([{ total: 0, results: [] }]), []);
  assert.throws(() => negociosDePaginas([{ results: [{ id: '1' }], paging: { next: { after: '1' } } }]), /Quedaron negocios sin leer/);
});

test('las fechas visibles salen en dd/mm/aaaa', () => {
  assert.equal(plantillas.formatoFecha('2027-01-25'), '25/01/2027');
  const c = plantillas.correoConfirmacion({ nombres: 'Ana', negocio_id: '1', curso: 'X', cohorte: 'INC-2027-01', inicio: '2027-02-08' });
  assert.ok(c.texto.includes('Inicio: 08/02/2027'));
  const r = plantillas.correoRecordatorio({ nombres: 'Ana', negocio_id: '1', cohorte: 'INC-2027-01', etapa: 'Contactado', dias: 4, numero: 1, maximo: 2 });
  assert.ok(r.texto.includes('desde hace 4 días'));
});
test('una duración negativa (salida antes que entrada) no entra a la mediana y se cuenta como fecha invertida', () => {
  const negocios = [
    { id: '1', properties: { pipeline: 'default', dealstage: 'contactado', hs_v2_date_entered_solicitud_recibida: '2027-03-10T00:00:00Z', hs_v2_date_exited_solicitud_recibida: '2027-03-05T00:00:00Z' } },
    { id: '2', properties: { pipeline: 'default', dealstage: 'contactado', hs_v2_date_entered_solicitud_recibida: '2027-03-01T00:00:00Z', hs_v2_date_exited_solicitud_recibida: '2027-03-04T00:00:00Z' } },
  ];
  const fila = (r) => r.etapas.find((e) => e.clave === 'solicitud_recibida');
  const n8n = calcularIndicadores(negocios, etapas.etapas, '2027-03-20');
  assert.equal(fila(n8n).mediana_dias, 3);
  assert.equal(fila(n8n).salieron, 1);
  assert.equal(fila(n8n).fechas_invertidas, 1);
  const recalculo = recalcular({ hubspot: { negocios } }, etapas);
  assert.equal(fila(recalculo).mediana_dias, 3);
  assert.equal(fila(recalculo).fechas_invertidas, 1);
  assert.deepEqual(compararIndicadores(n8n, recalculo).diferencias, []);
});

test('evaluarNegocio sin una fecha de corte real no recuerda nada (nula, vacía, mes 99 o 31 de febrero)', () => {
  for (const hoy of [null, '', '2027-99-99', '2027-02-31']) {
    for (const props of [{}, { recordatorios_enviados: '1' }, { recordatorios_enviados: '1', ultimo_recordatorio: '2027-01-09' }]) {
      const r = evaluarNegocio(negocio(props), hoy, CONFIG);
      assert.equal(r.recordar, false, JSON.stringify(hoy));
      assert.equal(r.motivo, 'fecha_hoy_invalida', JSON.stringify(hoy));
    }
  }
  assert.equal(evaluarNegocio(negocio({}), '2027-02-28', CONFIG).recordar, true);
});

test('el cuadre no da por iguales un 0 y un vacío, en ninguno de los dos sentidos', () => {
  const fila = (valor) => ({ total_negocios: 1, etapas: [{ clave: 'contactado', conteo: 1, llegaron: 1, conversion: valor, mediana_dias: valor, salieron: 0 }] });
  for (const [a, b] of [[0, null], [null, 0], [0, undefined]]) {
    const { diferencias } = compararIndicadores(fila(a), fila(b));
    assert.deepEqual(diferencias.map((d) => d.cifra), ['conversion', 'mediana_dias'], JSON.stringify([a, b]));
  }
  assert.deepEqual(compararIndicadores(fila(null), fila(undefined)).diferencias, []);
  assert.deepEqual(compararIndicadores(fila(0), fila(0)).diferencias, []);
});

test('el recálculo del cuadre no se rompe con un negocio sin properties', () => {
  const r = recalcular({ hubspot: { negocios: [{ id: '9' }] } }, etapas);
  assert.equal(r.total_negocios, 0);
});

test('calcularIndicadores no se rompe con un negocio sin properties', () => {
  const r = calcularIndicadores([{ id: '9' }], etapas.etapas, '2027-01-20');
  assert.equal(r.total_negocios, 1);
  assert.ok(r.etapas.every((e) => e.conteo === 0));
});
