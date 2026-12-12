// Plantillas de los correos y del informe. Texto plano + HTML sobrio.
// Se copian dentro de los nodos Code de n8n igual que reglas.js.

const INSTITUTO = 'Instituto Alcaraván';
const PIE = 'Instituto ficticio creado para una demostración. Todos los datos son inventados.';
const TINTA = '#1b1b1b';
const ACENTO = '#0b5a6b';
const BORDE = '#c9c9c9';

function escaparHtml(valor) {
  return String(valor === undefined || valor === null ? '' : valor)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 2027-01-25 -> 25/01/2027 (como se escriben las fechas en Colombia). Si no es una fecha, la deja igual.
function formatoFecha(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(valor || '');
}

function marcoCorreo(titulo, filasHtml) {
  return (
    '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>' + escaparHtml(titulo) + '</title></head>' +
    '<body style="margin:0;padding:24px;background:#ffffff;color:' + TINTA + ';font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;border:1px solid ' + BORDE + ';border-collapse:collapse">' +
    '<tr><td style="padding:14px 20px;border-bottom:2px solid ' + ACENTO + ';font-size:13px;letter-spacing:0.04em;text-transform:uppercase">' + INSTITUTO + ' · Admisiones</td></tr>' +
    '<tr><td style="padding:20px">' + filasHtml + '</td></tr>' +
    '<tr><td style="padding:12px 20px;border-top:1px solid ' + BORDE + ';font-size:12px;color:#4a4a4a">' + PIE + '</td></tr>' +
    '</table></body></html>'
  );
}

function tablaDatos(pares) {
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:12px 0;width:100%">' +
    pares
      .map(
        ([k, v]) =>
          '<tr><td style="padding:6px 10px;border:1px solid ' + BORDE + ';width:40%;font-size:13px">' + escaparHtml(k) +
          '</td><td style="padding:6px 10px;border:1px solid ' + BORDE + '">' + escaparHtml(v) + '</td></tr>'
      )
      .join('') +
    '</table>'
  );
}

function correoConfirmacion(d) {
  const asunto = 'Recibimos tu solicitud para ' + d.cohorte + ' (' + INSTITUTO + ')';
  const pares = [
    ['Número de solicitud', d.negocio_id],
    ['Curso', d.curso],
    ['Cohorte', d.cohorte],
    ['Inicio', formatoFecha(d.inicio)],
  ];
  const texto = [
    'Hola, ' + d.nombres + ':',
    '',
    'Recibimos tu solicitud de admisión. Estos son los datos:',
    ...pares.map(([k, v]) => '- ' + k + ': ' + v),
    '',
    'En los próximos días te escribimos para contarte el siguiente paso.',
    'Si no hiciste esta solicitud, responde este correo y la borramos.',
    '',
    INSTITUTO + ' · Admisiones',
    PIE,
  ].join('\n');
  const html = marcoCorreo(
    asunto,
    '<p style="margin:0 0 12px">Hola, ' + escaparHtml(d.nombres) + ':</p>' +
      '<p style="margin:0 0 12px">Recibimos tu solicitud de admisión. Estos son los datos:</p>' +
      tablaDatos(pares) +
      '<p style="margin:12px 0 0">En los próximos días te escribimos para contarte el siguiente paso. Si no hiciste esta solicitud, responde este correo y la borramos.</p>'
  );
  return { asunto, texto, html };
}

function correoRecordatorio(d) {
  const asunto = 'Tu solicitud ' + d.negocio_id + ' sigue abierta (' + INSTITUTO + ')';
  const texto = [
    'Hola, ' + d.nombres + ':',
    '',
    'Tu solicitud para ' + d.cohorte + ' está en la etapa «' + d.etapa + '» desde hace ' + d.dias + ' días.',
    'Si todavía te interesa, responde este correo y seguimos. Si ya no, también nos sirve saberlo.',
    '',
    'Este es el recordatorio ' + d.numero + ' de ' + d.maximo + '. No te escribiremos más de ' + d.maximo + ' veces.',
    '',
    INSTITUTO + ' · Admisiones',
    PIE,
  ].join('\n');
  const html = marcoCorreo(
    asunto,
    '<p style="margin:0 0 12px">Hola, ' + escaparHtml(d.nombres) + ':</p>' +
      '<p style="margin:0 0 12px">Tu solicitud para <strong>' + escaparHtml(d.cohorte) + '</strong> está en la etapa «' +
      escaparHtml(d.etapa) + '» desde hace ' + escaparHtml(d.dias) + ' días.</p>' +
      '<p style="margin:0 0 12px">Si todavía te interesa, responde este correo y seguimos. Si ya no, también nos sirve saberlo.</p>' +
      '<p style="margin:0;font-size:13px">Recordatorio ' + escaparHtml(d.numero) + ' de ' + escaparHtml(d.maximo) + '. No te escribiremos más de ' + escaparHtml(d.maximo) + ' veces.</p>'
  );
  return { asunto, texto, html };
}

function correoResumenEquipo(d) {
  const asunto = 'Resumen de admisiones del ' + formatoFecha(d.fecha) + ': ' + d.quietos.length + ' negocios quietos';
  const lineas = d.quietos.map(
    (q) => q.id + ' · ' + q.etapa + ' · ' + q.dias_quieto + ' días · recordatorios: ' + q.enviados_despues + (q.enviado_hoy ? ' (uno enviado hoy)' : '')
  );
  const texto = [
    'Resumen del ' + formatoFecha(d.fecha) + '.',
    '',
    'Recordatorios enviados hoy: ' + d.enviados_hoy,
    'Negocios quietos más de ' + d.dias + ' días: ' + d.quietos.length,
    ...lineas.map((l) => '- ' + l),
    '',
    'Los que ya recibieron ' + d.maximo + ' recordatorios necesitan una llamada.',
    PIE,
  ].join('\n');
  const filas = d.quietos
    .map(
      (q) =>
        '<tr><td style="padding:6px 8px;border:1px solid ' + BORDE + '">' + escaparHtml(q.id) + '</td>' +
        '<td style="padding:6px 8px;border:1px solid ' + BORDE + '">' + escaparHtml(q.etapa) + '</td>' +
        '<td style="padding:6px 8px;border:1px solid ' + BORDE + ';text-align:right">' + escaparHtml(q.dias_quieto) + '</td>' +
        '<td style="padding:6px 8px;border:1px solid ' + BORDE + ';text-align:right">' + escaparHtml(q.enviados_despues) + '</td></tr>'
    )
    .join('');
  const html = marcoCorreo(
    asunto,
    '<p style="margin:0 0 12px">Resumen del ' + escaparHtml(formatoFecha(d.fecha)) + '. Recordatorios enviados hoy: <strong>' + escaparHtml(d.enviados_hoy) + '</strong>.</p>' +
      '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px">' +
      '<tr><th style="padding:6px 8px;border:1px solid ' + BORDE + ';text-align:left">Negocio</th><th style="padding:6px 8px;border:1px solid ' + BORDE + ';text-align:left">Etapa</th>' +
      '<th style="padding:6px 8px;border:1px solid ' + BORDE + ';text-align:right">Días quieto</th><th style="padding:6px 8px;border:1px solid ' + BORDE + ';text-align:right">Recordatorios</th></tr>' +
      filas + '</table>' +
      '<p style="margin:12px 0 0">Los que ya recibieron ' + escaparHtml(d.maximo) + ' recordatorios necesitan una llamada.</p>'
  );
  return { asunto, texto, html };
}

function formatoPorcentaje(valor) {
  if (valor === null || valor === undefined) return 'sin dato';
  return (Math.round(valor * 1000) / 10).toFixed(1).replace('.', ',') + ' %';
}

function formatoDias(valor) {
  if (valor === null || valor === undefined) return 'sin dato';
  return String(valor).replace('.', ',');
}

// Informe HTML estático del embudo. Las fuentes se cargan desde ../recursos/fuentes.
function informeHtml(ind) {
  const filas = ind.etapas
    .map((e, i) => {
      const barra = ind.total_negocios ? Math.round((e.llegaron || 0) / ind.total_negocios * 100) : 0;
      return (
        '<tr>' +
        '<td class="num">' + (i + 1) + '</td>' +
        '<td>' + escaparHtml(e.nombre) + (e.embudo ? '' : ' <span class="nota">(fuera del embudo)</span>') + '</td>' +
        '<td class="cifra">' + e.conteo + '</td>' +
        '<td class="cifra">' + (e.embudo ? e.llegaron : 'sin dato') + '</td>' +
        '<td class="barra-celda">' + (e.embudo ? '<span class="barra" style="width:' + barra + '%"></span>' : '') + '</td>' +
        '<td class="cifra">' + (e.embudo && i > 0 ? formatoPorcentaje(e.conversion) : 'sin dato') + '</td>' +
        '<td class="cifra">' + formatoDias(e.mediana_dias) + (e.salieron ? ' <span class="nota">(n=' + e.salieron + ')</span>' : '') + '</td>' +
        '</tr>'
      );
    })
    .join('');
  return (
    '<!DOCTYPE html>\n<html lang="es">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>Informe del embudo de admisión · ' + escaparHtml(formatoFecha(ind.fecha)) + '</title>\n' +
    '<link rel="stylesheet" href="../recursos/ficha.css">\n</head>\n<body>\n<main class="hoja">\n' +
    '<header class="encabezado"><div><p class="entidad">' + INSTITUTO + ' · Admisiones</p>' +
    '<h1>Informe del embudo de admisión</h1></div>' +
    '<p class="meta">Corte: ' + escaparHtml(formatoFecha(ind.fecha)) + ' · Negocios en el pipeline: ' + ind.total_negocios + ' · Fuente: HubSpot (en esta demo, el simulador con fechas simuladas)</p></header>\n' +
    '<section><h2><span class="n">1</span> Negocios por etapa</h2>\n' +
    '<div class="tabla-envoltura"><table class="tabla">\n<thead><tr><th class="num">#</th><th>Etapa</th><th class="cifra">Hoy en la etapa</th><th class="cifra">Llegaron</th><th>Proporción del total</th><th class="cifra">Conversión desde la anterior</th><th class="cifra">Mediana de días en la etapa</th></tr></thead>\n' +
    '<tbody>' + filas + '</tbody></table></div></section>\n' +
    '<section><h2><span class="n">2</span> Cómo se calcula</h2><ul class="definiciones">' +
    '<li><strong>Hoy en la etapa:</strong> negocios cuya etapa actual es esa.</li>' +
    '<li><strong>Llegaron:</strong> negocios que entraron a esa etapa o a una posterior del embudo.</li>' +
    '<li><strong>Conversión:</strong> llegaron a la etapa ÷ llegaron a la etapa anterior.</li>' +
    '<li><strong>Mediana de días:</strong> días entre entrar y salir de la etapa, solo de los negocios que ya salieron (n).</li>' +
    '</ul><p class="nota">Cada cifra de esta página se recalcula aparte con <code>scripts/cuadre.mjs</code> y debe dar igual.</p></section>\n' +
    '<footer class="pie">' + PIE + '</footer>\n</main>\n</body>\n</html>\n'
  );
}

/* exportar-inicio */
if (typeof module !== 'undefined') {
  module.exports = { INSTITUTO, PIE, escaparHtml, formatoFecha, correoConfirmacion, correoRecordatorio, correoResumenEquipo, informeHtml, formatoPorcentaje };
}
/* exportar-fin */
