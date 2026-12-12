// Las cifras del README tienen que salir de resultados/. Si alguien cambia un número a mano, esto falla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const leer = (r) => readFileSync(new URL('../' + r, import.meta.url), 'utf8');
const readme = leer('README.md');
const e2e = JSON.parse(leer('resultados/e2e_ultimo.json'));
const formulario = JSON.parse(leer('resultados/formulario_a_mano.json'));
const p = e2e.pasos;

function contiene(texto) {
  assert.ok(readme.includes(texto), 'El README debería decir: «' + texto + '»');
}

test('la última prueba de punta a punta pasó completa', () => {
  assert.equal(e2e.ok, true, e2e.linea);
  assert.equal(formulario.como_se_esperaba, formulario.controles_revisados);
});

test('cifras de las 60 solicitudes', () => {
  const t = p.filas.totales;
  contiene('mandé ' + p.filas.total + ' solicitudes');
  contiene('las ' + p.filas.total + ' terminaron donde debían');
  contiene(t.contactos + ' entraron al CRM');
  contiene(t.revision + ' quedaron en revisión');
  contiene(t.contactos + ' contactos, ' + t.negocios + ' negocios asociados, ' + t.aspirantes + ' filas en Airtable y ' + t.confirmaciones + ' correos');
  contiene(p.filas.como_se_esperaba + ' de ' + p.filas.total + ' como se esperaba');
  const duplicadas = p.filas.detalle.filter((d) => d.esperado === 'duplicado').length;
  contiene(duplicadas + ' duplicadas');
  const motivo = (m) => p.filas.detalle.filter((d) => d.esperado === 'revision:' + m).length;
  contiene(motivo('cohorte_sin_cupo') + ' sin cupo, ' + motivo('correo_invalido') + ' con correo malo, ' + motivo('celular_invalido') + ' con celular malo, ' + motivo('sin_autorizacion') + ' sin autorización, ' + motivo('falta_ciudad') + ' sin ciudad y ' + motivo('falta_nombres') + ' sin nombres');
});

test('cifras de idempotencia, fallos, seguimiento y cuadre', () => {
  const d = p.idempotencia.despues;
  contiene('siguen ' + d.contactos + ' contactos, ' + d.negocios + ' negocios y ' + d.confirmaciones + ' correos');
  contiene('En revisión quedan ' + d.revision + ': las ' + p.idempotencia.filas_nuevas_sin_autorizacion + ' sin autorización');
  assert.equal(p.idempotencia.cola_sin_datos, true);
  assert.equal(p.privacidad.ok, true);
  // El README dice que, con n8n andando, los datos sí aparecen en bruto y que tras compactar no queda ninguno.
  const pr = p.privacidad;
  contiene('ningún correo de las ' + pr.correos_buscados + ' solicitudes sin autorización');
  contiene('sí aparecen en el archivo de la base');
  assert.ok(pr.en_bruto_con_n8n_andando.textos_encontrados > 0, 'El README dice que con n8n andando aparecen restos, y la corrida no encontró ninguno');
  contiene('compacta la base (`VACUUM`) y vuelve a buscar: no queda ninguno');
  assert.equal(pr.en_disco_ok, true);
  assert.equal(pr.en_bruto_tras_compactar.textos_encontrados, 0);
  const f = p.fallos;
  contiene('Metí ' + f.fallos_inyectados + ' fallos: ' + f.detalle_aplicados['429'] + ' por límite de velocidad (429), ' + f.detalle_aplicados['500'] + ' errores del servidor (500) y ' + f.detalle_aplicados.timeout + ' que no responde');
  contiene('Con ' + f.fallos_inyectados + ' fallos de las API');
  contiene('Las ' + f.pasajeras.total + ' solicitudes de esa prueba');
  const s = p.seguimiento;
  contiene('Moví ' + s.movimientos_de_etapa + ' veces');
  contiene('corrí el seguimiento ' + s.corridas.length + ' veces en ' + new Set(s.corridas.map((c) => c.hoy)).size + ' días distintos');
  contiene('Salieron ' + s.recordatorios_totales + ' recordatorios para ' + s.negocios_con_recordatorio + ' negocios: máximo ' + s.maximo_por_negocio);
  contiene('Llegaron ' + e2e.totales_finales.resumenes_equipo + ' resúmenes');
  const c = p.cuadre;
  contiene('Comparé ' + c.cifras_revisadas + ' cifras');
  contiene(c.cifras_revisadas - c.diferencias.length + ' de ' + c.cifras_revisadas + ' dan igual');
  const contactado = c.indicadores.etapas.find((e) => e.clave === 'contactado');
  contiene((contactado.conversion * 100).toFixed(1).replace('.', ',') + ' % de conversión a «Contactado»');
  contiene(formulario.como_se_esperaba + ' de ' + formulario.controles_revisados + ' controles');
  contiene('n8n ' + e2e.version_n8n);
  // La duración cambia en cada corrida (198 y 245 s en dos seguidas): el README da un tope, no un número exacto.
  contiene('tarda menos de 5 minutos');
  assert.ok(e2e.duracion_segundos < 300, 'La última prueba completa tardó ' + e2e.duracion_segundos + ' s y el README dice menos de 5 minutos');
  const b = p.casos_borde;
  contiene(b.bien + ' de ' + b.casos + ' casos borde');
});

test('el README dice cuántas pruebas unitarias hay', () => {
  const carpeta = new URL('./', import.meta.url);
  const total = readdirSync(carpeta)
    .filter((n) => n.endsWith('.test.mjs'))
    .reduce((s, n) => s + (readFileSync(new URL(n, carpeta), 'utf8').match(/^test\(/gm) || []).length, 0);
  contiene('npm test          # ' + total + ' pruebas');
  contiene('`npm test` corre ' + total + ' pruebas');
});
