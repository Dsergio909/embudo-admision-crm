import { test } from 'node:test';
import assert from 'node:assert/strict';
import reglas from '../src/reglas.js';

const { procesarSolicitud, normalizarCelular, correoValido, nombrePropio, normalizarCorreo, calificar, huella, textoMotivo } = reglas;
const COHORTES = ['INC-2027-01', 'EXP-2027-01'];
const base = {
  nombres: 'Laura', apellidos: 'Peña Muñoz', correo: 'laura.pena@ejemplo.test', celular: '300 000 0001', ciudad: 'Bogotá',
  cohorte: 'INC-2027-01', situacion: 'empleado', experiencia: 'de_1_a_3', financia: 'no', autoriza_datos: 'si',
};

test('una solicitud completa es válida y sale normalizada', () => {
  const r = procesarSolicitud({ ...base, nombres: '  maría   josé ', apellidos: 'PEÑA DE LA ROSA', correo: '  Laura.Pena@EJEMPLO.test ', ciudad: 'bogotá', cohorte: 'inc-2027-01' }, COHORTES);
  assert.equal(r.valido, true, JSON.stringify(r.motivos));
  assert.equal(r.datos.nombres, 'María José');
  assert.equal(r.datos.apellidos, 'Peña de la Rosa');
  assert.equal(r.datos.correo, 'laura.pena@ejemplo.test');
  assert.equal(r.datos.ciudad, 'Bogotá');
  assert.equal(r.datos.cohorte, 'INC-2027-01');
  assert.equal(r.datos.celular, '+573000000001');
  assert.equal(r.clave_solicitud, 'laura.pena@ejemplo.test|INC-2027-01');
});

test('el mismo correo con mayúsculas o espacios da la misma clave (duplicado)', () => {
  const a = procesarSolicitud(base, COHORTES);
  const b = procesarSolicitud({ ...base, correo: ' LAURA.PENA@ejemplo.TEST ' }, COHORTES);
  assert.equal(a.clave_solicitud, b.clave_solicitud);
});

test('celulares colombianos: acepta formatos comunes y rechaza lo demás', () => {
  for (const v of ['3000000001', '300 000 0001', '+57 300 000 0001', '57 300 000 0001', '(300) 000-0001', '300.000.0001', '+573000000001']) {
    assert.equal(normalizarCelular(v), '+573000000001', v);
  }
  for (const v of ['', '300 000 00', '601 000 0001', '+57 300 000 00AB', '+1 300 000 0001', '3000000001 2', '+57+3000000001', '30000000011', '+39 3123 4567', '+3000000001', '+1 300 000 00 01', '39 300 000 0001']) {
    assert.equal(normalizarCelular(v), null, v);
  }
});

test('las opciones valen igual con tilde o mayúscula, como en el formulario', () => {
  const r = procesarSolicitud({ ...base, financia: 'Sí', situacion: ' EMPLEADO ', experiencia: 'Ninguna' }, COHORTES);
  assert.equal(r.valido, true, JSON.stringify(r.motivos));
  assert.equal(r.datos.financia, 'si');
  assert.equal(r.datos.situacion, 'empleado');
});

test('correos: no se corrige nada, solo se valida', () => {
  assert.equal(correoValido('a.b@ejemplo.test'), true);
  assert.equal(correoValido('a_b+c@sub.ejemplo.co'), true);
  for (const v of ['a.b@ejemplo', 'a.b.ejemplo.test', 'a b@ejemplo.test', 'a..b@ejemplo.test', 'a@ejemplo,test', '@ejemplo.test', 'a@.test', ".a@ejemplo.test"]) {
    assert.equal(correoValido(normalizarCorreo(v)), false, v);
  }
});

test('sin autorización no devuelve ningún dato personal', () => {
  const r = procesarSolicitud({ ...base, autoriza_datos: 'no' }, COHORTES);
  assert.equal(r.valido, false);
  assert.deepEqual(r.motivos, ['sin_autorizacion']);
  assert.equal(r.datos, null);
  assert.ok(!JSON.stringify(r).includes('laura'));
  assert.ok(r.clave_revision.startsWith('sin-autorizacion-'));
});

test('sin autorización la clave de revisión es al azar: no sale de los datos ni se puede recalcular', () => {
  const entrada = { ...base, autoriza_datos: 'no' };
  const a = procesarSolicitud(entrada, COHORTES).clave_revision;
  const b = procesarSolicitud(entrada, COHORTES).clave_revision;
  assert.notEqual(a, b, 'la misma persona reenviando no debe dar la misma clave');
  assert.notEqual(a, 'sin-autorizacion-' + huella(JSON.stringify(entrada)));
  assert.match(a, /^sin-autorizacion-[0-9a-f]{16}$/);
});

test('cada campo obligatorio vacío da su motivo', () => {
  for (const campo of ['nombres', 'apellidos', 'correo', 'celular', 'ciudad', 'cohorte', 'situacion', 'experiencia', 'financia']) {
    const r = procesarSolicitud({ ...base, [campo]: '   ' }, COHORTES);
    assert.equal(r.valido, false);
    assert.ok(r.motivos.includes('falta_' + campo), campo + ': ' + r.motivos);
  }
});

test('valores fuera de lista y texto peligroso no pasan', () => {
  assert.ok(procesarSolicitud({ ...base, cohorte: 'XXX-1' }, COHORTES).motivos.includes('cohorte_desconocida'));
  assert.ok(procesarSolicitud({ ...base, situacion: 'jefe' }, COHORTES).motivos.includes('situacion_no_permitida'));
  assert.ok(procesarSolicitud({ ...base, nombres: '<script>' }, COHORTES).motivos.includes('nombres_no_permitido'));
  assert.ok(procesarSolicitud({ ...base, ciudad: "Cali'; DROP" }, COHORTES).motivos.includes('ciudad_no_permitido'));
});

test('cuerpo vacío o raro no rompe la función', () => {
  for (const c of [undefined, null, 'texto', 42, []]) {
    const r = procesarSolicitud(c, COHORTES);
    assert.equal(r.valido, false);
  }
});

test('calificación con puntos visibles: A desde 5, B 3 o 4, C hasta 2', () => {
  assert.deepEqual(calificar({ situacion: 'empleado', experiencia: 'de_1_a_3', financia: 'no' }), { letra: 'A', puntos: 5 });
  assert.deepEqual(calificar({ situacion: 'empresario', experiencia: 'ninguna', financia: 'no' }), { letra: 'B', puntos: 3 });
  assert.deepEqual(calificar({ situacion: 'estudiante', experiencia: 'de_1_a_3', financia: 'no' }), { letra: 'B', puntos: 3 });
  assert.deepEqual(calificar({ situacion: 'estudiante', experiencia: 'menos_1', financia: 'no' }), { letra: 'C', puntos: 2 });
  assert.deepEqual(calificar({ situacion: 'otro', experiencia: 'ninguna', financia: 'si' }), { letra: 'C', puntos: 2 });
  assert.deepEqual(calificar({ situacion: 'empresario', experiencia: 'mas_3', financia: 'si' }), { letra: 'A', puntos: 8 });
});

test('nombres con tildes, ñ y guion', () => {
  assert.equal(nombrePropio('JOSÉ-MARÍA  ñañez'), 'José-María Ñañez');
  assert.equal(nombrePropio('de la torre'), 'De la Torre');
});

test('la huella es estable y distingue textos', () => {
  assert.equal(huella('abc'), huella('abc'));
  assert.notEqual(huella('abc'), huella('abd'));
  assert.match(huella(''), /^[0-9a-f]{16}$/);
});

test('cada motivo tiene un texto para personas', () => {
  for (const m of ['sin_autorizacion', 'correo_invalido', 'celular_invalido', 'cohorte_desconocida', 'cohorte_sin_cupo', 'se_habia_retirado', 'error_tecnico', 'falta_ciudad', 'nombres_no_permitido']) {
    assert.ok(textoMotivo(m).length > 10, m);
  }
});
