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
