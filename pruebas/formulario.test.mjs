// El formulario solo manda los datos a su propio sitio o a este computador, aunque el enlace traiga ?webhook=.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const codigo = readFileSync(new URL('../formulario/formulario.js', import.meta.url), 'utf8');
const bloque = codigo.split('/* webhook-inicio */')[1]?.split('/* webhook-fin */')[0];

test('?webhook= no puede mandar los datos a otro servidor', () => {
  assert.ok(bloque, 'falta la función webhookPermitido entre las marcas webhook-inicio y webhook-fin');
  const webhookPermitido = runInNewContext(bloque + '; webhookPermitido', { URL });
  const pagina = 'http://127.0.0.1:5711/formulario/?webhook=x';
  const defecto = 'http://127.0.0.1:5680/webhook/solicitud';
  for (const malo of ['https://otro-servidor.ejemplo.test/robar', 'http://127.0.0.1.otro.ejemplo.test/x', 'http://localhost@otro.ejemplo.test/x', '//otro.ejemplo.test/x', 'javascript:alert(1)', 'ftp://127.0.0.1/x', 'http://[::1:bad/x']) {
    assert.equal(webhookPermitido(malo, defecto, pagina), defecto, malo);
  }
  assert.equal(webhookPermitido(null, defecto, pagina), defecto);
  assert.equal(webhookPermitido('http://127.0.0.1:5799/nada', defecto, pagina), 'http://127.0.0.1:5799/nada');
  assert.equal(webhookPermitido('http://localhost:5680/webhook/solicitud', defecto, pagina), 'http://localhost:5680/webhook/solicitud');
  assert.equal(webhookPermitido('/webhook/solicitud', defecto, 'https://admisiones.ejemplo.test/formulario/'), 'https://admisiones.ejemplo.test/webhook/solicitud');
});

// Corre formulario.js entero con una página de mentira, llena la ficha, la envía y devuelve a qué URL fue el fetch.
// Así se prueba lo que de verdad hace el formulario, no solo la función.
function enviosDelFormulario(direccionPagina, celular = '3001234567') {
  const defecto = 'http://127.0.0.1:5680/webhook/solicitud';
  const llenos = {
    nombres: 'Ana', apellidos: 'Prueba', correo: 'ana@ejemplo.test', celular, ciudad: 'Cali',
    cohorte: 'cohorte-x', situacion: 'empleado', experiencia: 'ninguna', financia: 'no',
  };
  const elementos = {};
  function elemento(extra = {}) {
    const oyentes = {};
    return {
      value: '', type: 'text', checked: false, id: '', textContent: '', innerHTML: '', disabled: false,
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute() {}, removeAttribute() {}, focus() {}, appendChild() {},
      getAttribute: (n) => (n === 'data-webhook' ? defecto : null),
      addEventListener: (tipo, fn) => { oyentes[tipo] = fn; },
      oyentes, parentNode: { classList: { add() {}, remove() {} } },
      ...extra,
    };
  }
  for (const [nombre, valor] of Object.entries(llenos)) elementos[nombre] = elemento({ value: valor });
  elementos.autoriza_datos = elemento({ type: 'checkbox', checked: true });
  const form = elemento({ elements: elementos });
  const porId = { ficha: form };
  const documento = {
    getElementById: (id) => (porId[id] ??= elemento({ id })),
    createElement: () => elemento(),
  };
  const enviados = [];
  const contexto = {
    URL, URLSearchParams, document: documento,
    window: { location: { search: new URL(direccionPagina).search, href: direccionPagina } },
    fetch: (url) => { enviados.push(url); return new Promise(() => {}); },
  };
  runInNewContext(codigo, contexto);
  form.oyentes.submit({ preventDefault() {} });
  return { enviados, defecto };
}

function urlDelEnvio(direccionPagina) {
  const { enviados, defecto } = enviosDelFormulario(direccionPagina);
  assert.equal(enviados.length, 1, 'el formulario no hizo el envío');
  return { url: enviados[0], defecto };
}

test('el formulario real ignora un ?webhook= de otro servidor al enviar', () => {
  const pagina = 'http://127.0.0.1:5711/formulario/';
  for (const malo of ['https://otro-servidor.ejemplo.test/robar', 'http://127.0.0.1.otro.ejemplo.test/x', '//otro.ejemplo.test/x']) {
    const { url, defecto } = urlDelEnvio(pagina + '?webhook=' + encodeURIComponent(malo));
    assert.equal(url, defecto, 'mandó los datos a ' + url);
  }
  assert.equal(urlDelEnvio(pagina).url, 'http://127.0.0.1:5680/webhook/solicitud');
  const local = 'http://127.0.0.1:5799/webhook/solicitud';
  assert.equal(urlDelEnvio(pagina + '?webhook=' + encodeURIComponent(local)).url, local);
});

test('el formulario no deja pasar un celular con dos «+» (el flujo lo rechaza)', () => {
  const pagina = 'http://127.0.0.1:5711/formulario/';
  assert.equal(enviosDelFormulario(pagina, '+57+3000000001').enviados.length, 0);
  assert.equal(enviosDelFormulario(pagina, '+57 300 000 0001').enviados.length, 1);
  assert.equal(enviosDelFormulario(pagina, '300 000 0001').enviados.length, 1);
});
