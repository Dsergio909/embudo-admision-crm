// Construye los JSON de n8n (workflows/) a partir de las reglas en src/ y la configuración en config/.
// Las reglas viven en UN solo lugar (src/*.js): este script las copia dentro de cada nodo Code.
// También pone la lista de cohortes en formulario/index.html.
// Uso: node scripts/construir_flujos.mjs          (escribe los archivos)
//      node scripts/construir_flujos.mjs --revisar (solo dice si están al día; lo usa npm test)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (r) => readFileSync(join(RAIZ, r), 'utf8');

const etapas = JSON.parse(leer('config/etapas.json'));
const cohortes = JSON.parse(leer('config/cohortes.json')).cohortes;
const CONFIG = {
  etapas: etapas.etapas,
  dias_quieto_para_recordar: etapas.dias_quieto_para_recordar,
  maximo_recordatorios: etapas.maximo_recordatorios,
  cohortes,
};

function sinExportar(ruta) {
  const texto = leer(ruta).replace(/\r\n/g, '\n');
  const inicio = texto.indexOf('/* exportar-inicio */');
  if (inicio < 0) throw new Error('Falta el bloque exportar en ' + ruta);
  return '// ---- copiado de ' + ruta + ' (no editar aquí: editar el archivo y correr npm run construir) ----\n' + texto.slice(0, inicio).trimEnd() + '\n// ---- fin de ' + ruta + ' ----\n';
}

const LIB = {
  reglas: sinExportar('src/reglas.js'),
  seguimiento: sinExportar('src/seguimiento.js'),
  plantillas: sinExportar('src/plantillas.js'),
};
const CABECERA_CONFIG = '// Configuración copiada de config/etapas.json y config/cohortes.json\nconst CONFIG = ' + JSON.stringify(CONFIG) + ';\n';

function codigo(libs, cuerpo) {
  return CABECERA_CONFIG + libs.map((l) => LIB[l]).join('\n') + '\n// ---- código del nodo ----\n' + cuerpo.trim() + '\n';
}

function uuid(semilla) {
  const h = createHash('md5').update(semilla).digest('hex');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32);
}

// Por defecto n8n guarda cada ejecución con sus datos (para diagnosticar).
const GUARDAR_TODO = { saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all', saveManualExecutions: true };
// El flujo 01 recibe datos personales, también de quien NO autorizó: n8n no guarda sus ejecuciones.
// Las borra al terminar (con EXECUTIONS_DATA_PRUNE=false, en el acto; ver scripts/lib/n8n.mjs).
const NO_GUARDAR = { saveDataErrorExecution: 'none', saveDataSuccessExecution: 'none', saveManualExecutions: false, saveExecutionProgress: false };

function crearFlujo(id, nombre, guardar = GUARDAR_TODO) {
  const nodos = [];
  const conexiones = {};
  const f = {
    nodo(nombreNodo, tipo, version, posicion, parametros, extra = {}) {
      nodos.push({ parameters: parametros, id: uuid(id + '/' + nombreNodo), name: nombreNodo, type: tipo, typeVersion: version, position: posicion, ...extra });
      return nombreNodo;
    },
    unir(desde, hacia, salida = 0) {
      conexiones[desde] ||= { main: [] };
      while (conexiones[desde].main.length <= salida) conexiones[desde].main.push([]);
      conexiones[desde].main[salida].push({ node: hacia, type: 'main', index: 0 });
    },
    json() {
      return {
        id,
        name: nombre,
        nodes: nodos,
        connections: conexiones,
        active: false,
        settings: { executionOrder: 'v1', timezone: 'America/Bogota', ...guardar },
        pinData: {},
        meta: { nota: 'Generado por scripts/construir_flujos.mjs. Datos de ejemplo ficticios.' },
        tags: [],
      };
    },
  };
  return f;
}

// ---- piezas comunes ----
const REINTENTOS = { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 };

function http(f, nombre, posicion, { metodo, servicio, ruta, cuerpo, query, paginar, sinErrorDeSalida }) {
  const base = servicio === 'hubspot' ? '={{ $env.HUBSPOT_BASE_URL }}' : '={{ $env.AIRTABLE_BASE_URL }}/v0/{{ $env.AIRTABLE_BASE_ID }}';
  const tokenVar = servicio === 'hubspot' ? 'HUBSPOT_TOKEN' : 'AIRTABLE_TOKEN';
  const parametros = {
    method: metodo,
    url: base + ruta,
    sendHeaders: true,
    headerParameters: { parameters: [{ name: 'Authorization', value: '=Bearer {{ $env.' + tokenVar + ' }}' }] },
    options: { timeout: 8000 },
  };
  if (query) {
    parametros.sendQuery = true;
    parametros.queryParameters = { parameters: query.map(([name, value]) => ({ name, value })) };
  }
  if (cuerpo) {
    parametros.sendBody = true;
    parametros.specifyBody = 'json';
    parametros.jsonBody = cuerpo;
  }
  if (paginar) {
    parametros.options.pagination = {
      pagination: {
        parameters: { parameters: [{ type: 'body', name: 'after', value: '={{ $response.body.paging.next.after }}' }] },
        paginationCompleteWhen: 'other',
        completeExpression: '={{ !$response.body.paging }}',
        limitPagesFetched: true,
        maxRequests: 50,
      },
    };
  }
  return f.nodo(nombre, 'n8n-nodes-base.httpRequest', 4.2, posicion, parametros, sinErrorDeSalida ? REINTENTOS : { ...REINTENTOS, onError: 'continueErrorOutput' });
}

function code(f, nombre, posicion, libs, cuerpo, extra = {}) {
  return f.nodo(nombre, 'n8n-nodes-base.code', 2, posicion, { jsCode: codigo(libs, cuerpo) }, extra);
}

function si(f, nombre, posicion, expresion) {
  return f.nodo(nombre, 'n8n-nodes-base.if', 2.2, posicion, {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id: uuid(nombre), leftValue: expresion, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  });
}

function correo(f, nombre, posicion) {
  return f.nodo(
    nombre,
    'n8n-nodes-base.emailSend',
    2.1,
    posicion,
    {
      fromEmail: '={{ $env.CORREO_REMITENTE }}',
      toEmail: '={{ $json.para }}',
      subject: '={{ $json.asunto }}',
      emailFormat: 'both',
      text: '={{ $json.texto }}',
      html: '={{ $json.html }}',
      options: { appendAttribution: false },
    },
    { ...REINTENTOS, onError: 'continueErrorOutput', credentials: { smtp: { id: 'smtpEmbudoDemo01', name: 'SMTP del embudo' } } }
  );
}

const PRIMERA = CONFIG.etapas[0];
const NO_CONTINUA = CONFIG.etapas.find((e) => e.clave === 'no_continua').hubspot_id;
const ABIERTAS = CONFIG.etapas.filter((e) => e.abierta).map((e) => e.hubspot_id);
const PROPS_NEGOCIO = ['dealname', 'dealstage', 'pipeline', 'createdate', 'clave_solicitud', 'recordatorios_enviados', 'ultimo_recordatorio'];
const PROPS_FECHAS_ABIERTAS = ABIERTAS.map((id) => 'hs_v2_date_entered_' + id);
const PROPS_FECHAS_TODAS = CONFIG.etapas.flatMap((e) => ['hs_v2_date_entered_' + e.hubspot_id, 'hs_v2_date_exited_' + e.hubspot_id]);

// ===================== 01_entrada =====================
function flujoEntrada() {
  const f = crearFlujo('EmbudoEntrada001', '01 Entrada de solicitudes', NO_GUARDAR);
  const Y = 300;
  f.nodo('Solicitud del formulario', 'n8n-nodes-base.webhook', 2, [0, Y], { httpMethod: 'POST', path: 'solicitud', responseMode: 'responseNode', options: {} }, { webhookId: uuid('webhook-solicitud') });

  code(f, 'Validar y normalizar', [220, Y], ['reglas'], `
const cuerpo = $input.first().json.body || {};
const codigos = CONFIG.cohortes.map((c) => c.codigo);
const resultado = procesarSolicitud(cuerpo, codigos);
return [{ json: { ...resultado, recibida: new Date().toISOString() } }];
`);
  si(f, '¿Datos válidos?', [440, Y], '={{ $json.valido }}');

  // Camino de revisión manual (datos inválidos o cohorte sin cupo)
  code(f, 'Preparar revisión', [1100, Y + 420], ['reglas'], `
// Llega de la validación (datos inválidos o sin autorización), de la revisión del cupo o de quien
// ya tenía un negocio cerrado en «No continúa» (se retiró o no fue admitido) y volvió a pedir cupo.
const v = $('Revisar cupo').isExecuted ? $('Revisar cupo').first().json : $('Validar y normalizar').first().json;
const volvio = $('¿Estaba en No continúa?').isExecuted;
const motivos = volvio ? ['solicitud_cerrada'] : v.motivos || [];
const sinAutorizacion = motivos.includes('sin_autorizacion');
const fila = {
  Clave: volvio ? 'cerrada-' + huella(v.clave_solicitud) : v.clave_revision,
  Motivo: motivos.join(', '),
  Detalle: motivos.map(textoMotivo).join(' '),
  Correo: sinAutorizacion ? '' : (v.datos && v.datos.correo) || '',
  Datos: sinAutorizacion ? 'No se guardan datos personales: no hubo autorización.' : JSON.stringify(v.datos),
  Recibida: v.recibida,
  Estado: 'Pendiente',
};
return [{ json: { fila } }];
`);
  code(f, 'Fallo técnico', [1100, Y + 640], ['reglas'], `
const error = $input.first().json.error || $input.first().json;
let ctx = {};
for (const nombre of ['Negocio listo', 'Contacto listo', 'Revisar cupo', 'Validar y normalizar']) {
  // Un nodo que falló por su salida de error cuenta como ejecutado, pero no dejó item en la salida 0.
  const item = $(nombre).isExecuted ? $(nombre).first(0) : undefined;
  if (item && item.json) { ctx = item.json; break; }
}
const datos = ctx.datos || {};
const hoy = new Date().toISOString().slice(0, 10);
const mensaje = typeof error === 'string' ? error : (error.message || JSON.stringify(error)).slice(0, 500);
const fila = {
  Clave: 'error-' + huella((ctx.clave_solicitud || JSON.stringify(datos)) + '|' + hoy),
  Motivo: 'error_tecnico',
  Detalle: textoMotivo('error_tecnico') + ' Nodo: ' + $prevNode.name + '. ' + mensaje,
  Correo: datos.correo || '',
  Datos: JSON.stringify(datos),
  Recibida: ctx.recibida || new Date().toISOString(),
  Estado: 'Pendiente',
};
return [{ json: { fila } }];
`);
  http(f, 'Airtable: cola de revisión', [1320, Y + 520], {
    metodo: 'PATCH', servicio: 'airtable', ruta: '/Revision_manual',
    cuerpo: '={{ JSON.stringify({ performUpsert: { fieldsToMergeOn: ["Clave"] }, typecast: true, records: [{ fields: $json.fila }] }) }}',
  });
  code(f, 'Respuesta: en revisión', [1540, Y + 520], ['reglas'], `
const registro = ($input.first().json.records || [])[0] || { fields: {} };
const motivos = String(registro.fields.Motivo || '').split(', ').filter(Boolean);
return [{ json: { respuesta: { estado: 'en_revision', codigo: 202, motivos, mensajes: motivos.map(textoMotivo) } } }];
`);
  code(f, 'Respuesta: error', [1540, Y + 740], [], `
return [{ json: { respuesta: { estado: 'error', codigo: 500, mensajes: ['No pudimos registrar la solicitud. Intenta de nuevo en unos minutos.'] } } }];
`);

  // Camino válido
  http(f, 'Airtable: buscar cohorte', [660, Y - 100], {
    metodo: 'GET', servicio: 'airtable', ruta: '/Cohortes',
    query: [['filterByFormula', "={{ \"{Codigo}='\" + $json.datos.cohorte.replace(/[\\\\']/g, '') + \"'\" }}"], ['maxRecords', '1']],
  });
  http(f, 'Airtable: buscar aspirante', [880, Y - 100], {
    metodo: 'GET', servicio: 'airtable', ruta: '/Aspirantes',
    // Una fila por solicitud (correo + cohorte), igual que el negocio en HubSpot.
    query: [['filterByFormula', "={{ \"{Solicitud}='\" + $('Validar y normalizar').first().json.clave_solicitud.replace(/[\\\\']/g, '') + \"'\" }}"], ['maxRecords', '1']],
  });
  code(f, 'Revisar cupo', [1100, Y - 100], ['reglas', 'seguimiento'], `
const v = $('Validar y normalizar').first().json;
const cohorte = ($('Airtable: buscar cohorte').first().json.records || [])[0];
const aspirante = ($input.first().json.records || [])[0];
const lectura_negocio = { idProperty: 'clave_solicitud', inputs: [{ id: v.clave_solicitud }], properties: ['dealname', 'dealstage', 'clave_solicitud'] };
if (!cohorte) {
  return [{ json: { ...v, hay_cupo: false, motivos: ['cohorte_desconocida'], clave_revision: 'cohorte-' + huella(v.clave_solicitud), lectura_negocio } }];
}
const inscritos = cohorte.fields.Aspirantes || [];
const yaInscrito = Boolean(aspirante && inscritos.includes(aspirante.id));
const hayCupo = yaInscrito || inscritos.length < Number(cohorte.fields.Cupos || 0);
const d = v.datos;
const contacto = {
  email: d.correo,
  firstname: d.nombres,
  lastname: d.apellidos,
  mobilephone: d.celular,
  city: d.ciudad,
  calificacion: v.calificacion.letra,
  puntos_calificacion: String(v.calificacion.puntos),
  cohorte_interes: d.cohorte,
  // Día en Bogotá: recibida está en UTC y de 7 p. m. a medianoche ya sería el día siguiente.
  fecha_autorizacion_datos: diaBogota(v.recibida),
  perfil: OPCIONES.situacion[d.situacion] + ' · experiencia: ' + OPCIONES.experiencia[d.experiencia] + ' · la empresa paga: ' + OPCIONES.financia[d.financia],
};
return [{ json: {
  ...v,
  hay_cupo: hayCupo,
  aspirante_previo: Boolean(aspirante),
  // La confirmación queda pendiente hasta que el correo sale de verdad (ver «Airtable: marcar confirmación»).
  confirmacion_enviada: Boolean(aspirante && aspirante.fields.Confirmacion_enviada),
  lectura_negocio,
  motivos: hayCupo ? [] : ['cohorte_sin_cupo'],
  clave_revision: hayCupo ? null : 'cupo-' + huella(v.clave_solicitud),
  cohorte_id: cohorte.id,
  inscritos: inscritos.length,
  cupos: Number(cohorte.fields.Cupos || 0),
  curso: cohorte.fields.Curso || '',
  inicio: cohorte.fields.Inicio || '',
  busqueda_contacto: { filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: d.correo }] }], properties: ['email', 'calificacion'], limit: 1 },
  contacto: { properties: contacto },
} }];
`);
  si(f, '¿Hay cupo?', [1320, Y - 100], '={{ $json.hay_cupo }}');
  // Sin cupo según Airtable, pero quizá ya tiene negocio: Airtable falló la vez anterior (después de crear el
  // negocio) y otra persona tomó el cupo mientras tanto. El CRM manda: se repara su fila en vez de rechazarla.
  http(f, 'HubSpot: ¿negocio de antes?', [1540, Y + 100], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals/batch/read', cuerpo: "={{ JSON.stringify($('Revisar cupo').first().json.lectura_negocio) }}",
  });
  si(f, '¿Ya tenía negocio?', [1760, Y + 100], "={{ ($json.results || []).length > 0 && Boolean($('Revisar cupo').first().json.cohorte_id) }}");
  // Quien se retira o no es admitido sigue con su fila en Airtable. Antes de decir «sin cupo» se descuentan los que
  // están en «No continúa» en HubSpot y todavía tienen la fila en esta cohorte (si el equipo ya la quitó, no se cuentan dos veces).
  // Van los más nuevos primero y como mucho 100: si faltara alguno, la solicitud va a revisión, no entra de más.
  http(f, 'HubSpot: negocios en No continúa', [1540, Y + 300], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals/search',
    cuerpo: "={{ JSON.stringify({ filterGroups: [{ filters: [{ propertyName: 'dealstage', operator: 'EQ', value: '" + NO_CONTINUA + "' }, { propertyName: 'pipeline', operator: 'EQ', value: $env.HUBSPOT_PIPELINE_ID }] }], properties: ['clave_solicitud', 'dealstage'], sorts: [{ propertyName: 'createdate', direction: 'DESCENDING' }], limit: 200 }) }}",
  });
  si(f, '¿Alguno es de esta cohorte?', [1760, Y + 300], "={{ ($json.results || []).some((n) => String(n.properties.clave_solicitud || '').endsWith('|' + $('Revisar cupo').first().json.datos.cohorte)) }}");
  http(f, 'Airtable: filas de esos negocios', [1980, Y + 300], {
    metodo: 'GET', servicio: 'airtable', ruta: '/Aspirantes',
    query: [['filterByFormula', "={{ 'OR(' + $json.results.map((n) => String(n.properties.clave_solicitud || '')).filter((c) => c.endsWith('|' + $('Revisar cupo').first().json.datos.cohorte)).slice(0, 100).map((c) => \"{Solicitud}='\" + c.replace(/[\\\\']/g, '') + \"'\").join(',') + ')' }}"]],
  });
  si(f, '¿Se liberó un cupo?', [2200, Y + 300], "={{ $('Revisar cupo').first().json.inscritos - ($json.records || []).filter((r) => (r.fields.Cohorte || []).includes($('Revisar cupo').first().json.cohorte_id)).length < $('Revisar cupo').first().json.cupos }}");
  http(f, 'HubSpot: buscar contacto por correo', [1540, Y - 200], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/contacts/search', cuerpo: "={{ JSON.stringify($('Revisar cupo').first().json.busqueda_contacto) }}",
  });
  si(f, '¿Ya existe el contacto?', [1760, Y - 200], '={{ ($json.results || []).length > 0 }}');
  http(f, 'HubSpot: actualizar contacto', [1980, Y - 320], {
    metodo: 'PATCH', servicio: 'hubspot', ruta: "/crm/objects/2026-09/contacts/{{ $json.results[0].id }}",
    cuerpo: "={{ JSON.stringify($('Revisar cupo').first().json.contacto) }}",
  });
  http(f, 'HubSpot: crear contacto', [1980, Y - 140], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/contacts',
    cuerpo: "={{ JSON.stringify($('Revisar cupo').first().json.contacto) }}",
  });
  // La búsqueda de HubSpot tarda unos segundos en ver un contacto recién creado. Si el
  // crear choca (409), se actualiza por correo, que sí es inmediato.
  http(f, 'HubSpot: actualizar por correo', [2200, Y - 40], {
    metodo: 'PATCH', servicio: 'hubspot', ruta: "/crm/objects/2026-09/contacts/{{ encodeURIComponent($('Revisar cupo').first().json.datos.correo) }}",
    query: [['idProperty', 'email']],
    cuerpo: "={{ JSON.stringify($('Revisar cupo').first().json.contacto) }}",
  });
  code(f, 'Contacto listo', [2420, Y - 200], [], `
const ctx = $('Revisar cupo').first().json;
const contacto = $input.first().json;
const creado = $('HubSpot: crear contacto').isExecuted && !$('HubSpot: actualizar por correo').isExecuted;
const etapa = CONFIG.etapas[0];
return [{ json: {
  ...ctx,
  contacto_id: String(contacto.id),
  contacto_nuevo: creado,
  lectura_negocio: { idProperty: 'clave_solicitud', inputs: [{ id: ctx.clave_solicitud }], properties: ['dealname', 'dealstage', 'clave_solicitud'] },
  negocio: {
    properties: {
      dealname: ctx.datos.nombres + ' ' + ctx.datos.apellidos + ' · ' + ctx.datos.cohorte,
      dealstage: etapa.hubspot_id,
      clave_solicitud: ctx.clave_solicitud,
      recordatorios_enviados: '0',
    },
    associations: [{ to: { id: String(contacto.id) }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }],
  },
} }];
`, { onError: 'continueErrorOutput' });
  http(f, 'HubSpot: buscar negocio por clave', [2640, Y - 200], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals/batch/read', cuerpo: '={{ JSON.stringify($json.lectura_negocio) }}',
  });
  si(f, '¿Ya tiene negocio?', [2860, Y - 200], '={{ ($json.results || []).length > 0 }}');
  // Alguien que está en «No continúa» (se retiró o no fue admitido) y se inscribe otra vez no es un «ya teníamos tu solicitud»: su negocio está cerrado y
  // nadie lo vería. Va a la cola para que una persona decida si vuelve a abrirlo.
  si(f, '¿Estaba en No continúa?', [3080, Y - 300], "={{ $json.results[0].properties.dealstage === '" + NO_CONTINUA + "' }}");
  http(f, 'HubSpot: crear negocio', [3080, Y - 100], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals',
    cuerpo: "={{ JSON.stringify(Object.assign({}, $('Contacto listo').first().json.negocio, { properties: Object.assign({}, $('Contacto listo').first().json.negocio.properties, { pipeline: $env.HUBSPOT_PIPELINE_ID }) })) }}",
  });
  // Si dos envíos iguales llegan a la vez, el segundo choca con la clave única: se relee.
  http(f, 'HubSpot: releer negocio por clave', [3300, Y], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals/batch/read', cuerpo: "={{ JSON.stringify($('Contacto listo').first().json.lectura_negocio) }}",
  });
  code(f, 'Negocio listo', [3520, Y - 200], ['seguimiento'], `
const ctx = $('Contacto listo').first().json;
let negocio = null;
let creado = false;
if ($('HubSpot: releer negocio por clave').isExecuted) {
  negocio = ($('HubSpot: releer negocio por clave').first().json.results || [])[0];
  if (!negocio) throw new Error('No se pudo crear el negocio y tampoco existe uno con la clave ' + ctx.clave_solicitud);
} else if ($('HubSpot: crear negocio').isExecuted) {
  negocio = $('HubSpot: crear negocio').first().json;
  creado = true;
} else {
  negocio = ($('HubSpot: buscar negocio por clave').first().json.results || [])[0];
}
const d = ctx.datos;
const aspirante = {
  Solicitud: ctx.clave_solicitud,
  Correo: d.correo,
  Nombre: d.nombres + ' ' + d.apellidos,
  Celular: d.celular,
  Ciudad: d.ciudad,
  Cohorte: [ctx.cohorte_id],
  Calificacion: ctx.calificacion.letra,
  Puntos: ctx.calificacion.puntos,
  HubSpot_contacto: ctx.contacto_id,
  HubSpot_negocio: String(negocio.id),
  Recibida: diaBogota(ctx.recibida),
};
// Falta la confirmación si el negocio es nuevo o si su fila de Airtable no la tiene marcada como enviada
// (Airtable falló la vez anterior, o el correo falló). Se marca solo después de que el correo sale.
const falta_confirmacion = creado || !ctx.confirmacion_enviada;
return [{ json: { ...ctx, negocio_id: String(negocio.id), negocio_nuevo: creado, falta_confirmacion, aspirante } }];
`, { onError: 'continueErrorOutput' });
  http(f, 'Airtable: reflejar aspirante', [3740, Y - 200], {
    metodo: 'PATCH', servicio: 'airtable', ruta: '/Aspirantes',
    cuerpo: '={{ JSON.stringify({ performUpsert: { fieldsToMergeOn: ["Solicitud"] }, typecast: true, records: [{ fields: $json.aspirante }] }) }}',
  });
  si(f, '¿Falta la confirmación?', [3960, Y - 200], "={{ $('Negocio listo').first().json.falta_confirmacion }}");
  code(f, 'Armar correo de confirmación', [4180, Y - 300], ['plantillas'], `
const ctx = $('Negocio listo').first().json;
const c = correoConfirmacion({ nombres: ctx.datos.nombres, negocio_id: ctx.negocio_id, curso: ctx.curso, cohorte: ctx.datos.cohorte, inicio: ctx.inicio });
return [{ json: { para: ctx.datos.correo, ...c } }];
`);
  correo(f, 'Enviar confirmación', [4400, Y - 300]);
  // Solo después de que el correo salió. Si esta marca falla, la persona ya tiene su correo: se responde igual.
  http(f, 'Airtable: marcar confirmación', [4620, Y - 300], {
    metodo: 'PATCH', servicio: 'airtable', ruta: '/Aspirantes',
    cuerpo: "={{ JSON.stringify({ performUpsert: { fieldsToMergeOn: [\"Solicitud\"] }, records: [{ fields: { Solicitud: $('Negocio listo').first().json.clave_solicitud, Confirmacion_enviada: true } }] }) }}",
  });
  code(f, 'Respuesta: recibida', [4840, Y - 200], [], `
const ctx = $('Negocio listo').first().json;
const duplicado = !ctx.falta_confirmacion;
return [{ json: { respuesta: {
  estado: 'recibida',
  codigo: 200,
  numero: ctx.negocio_id,
  calificacion: ctx.calificacion.letra,
  duplicado,
  mensajes: [duplicado ? 'Ya teníamos tu solicitud para esta cohorte. Actualizamos tus datos.' : 'Recibimos tu solicitud. Te enviamos un correo con el número.'],
} } }];
`);
  f.nodo('Responder', 'n8n-nodes-base.respondToWebhook', 1.1, [5060, Y + 200], {
    respondWith: 'json',
    responseBody: '={{ JSON.stringify($json.respuesta) }}',
    options: { responseCode: '={{ $json.respuesta.codigo }}' },
  });

  // conexiones
  f.unir('Solicitud del formulario', 'Validar y normalizar');
  f.unir('Validar y normalizar', '¿Datos válidos?');
  f.unir('¿Datos válidos?', 'Airtable: buscar cohorte', 0);
  f.unir('¿Datos válidos?', 'Preparar revisión', 1);
  f.unir('Airtable: buscar cohorte', 'Airtable: buscar aspirante', 0);
  f.unir('Airtable: buscar cohorte', 'Fallo técnico', 1);
  f.unir('Airtable: buscar aspirante', 'Revisar cupo', 0);
  f.unir('Airtable: buscar aspirante', 'Fallo técnico', 1);
  f.unir('Revisar cupo', '¿Hay cupo?');
  f.unir('¿Hay cupo?', 'HubSpot: buscar contacto por correo', 0);
  f.unir('¿Hay cupo?', 'HubSpot: ¿negocio de antes?', 1);
  f.unir('HubSpot: ¿negocio de antes?', '¿Ya tenía negocio?', 0);
  f.unir('HubSpot: ¿negocio de antes?', 'Fallo técnico', 1);
  f.unir('¿Ya tenía negocio?', 'HubSpot: buscar contacto por correo', 0);
  f.unir('¿Ya tenía negocio?', 'HubSpot: negocios en No continúa', 1);
  f.unir('HubSpot: negocios en No continúa', '¿Alguno es de esta cohorte?', 0);
  f.unir('HubSpot: negocios en No continúa', 'Fallo técnico', 1);
  f.unir('¿Alguno es de esta cohorte?', 'Airtable: filas de esos negocios', 0);
  f.unir('¿Alguno es de esta cohorte?', 'Preparar revisión', 1);
  f.unir('Airtable: filas de esos negocios', '¿Se liberó un cupo?', 0);
  f.unir('Airtable: filas de esos negocios', 'Fallo técnico', 1);
  f.unir('¿Se liberó un cupo?', 'HubSpot: buscar contacto por correo', 0);
  f.unir('¿Se liberó un cupo?', 'Preparar revisión', 1);
  f.unir('HubSpot: buscar contacto por correo', '¿Ya existe el contacto?', 0);
  f.unir('HubSpot: buscar contacto por correo', 'Fallo técnico', 1);
  f.unir('¿Ya existe el contacto?', 'HubSpot: actualizar contacto', 0);
  f.unir('¿Ya existe el contacto?', 'HubSpot: crear contacto', 1);
  f.unir('HubSpot: actualizar contacto', 'Contacto listo', 0);
  f.unir('HubSpot: actualizar contacto', 'Fallo técnico', 1);
  f.unir('HubSpot: crear contacto', 'Contacto listo', 0);
  f.unir('HubSpot: crear contacto', 'HubSpot: actualizar por correo', 1);
  f.unir('HubSpot: actualizar por correo', 'Contacto listo', 0);
  f.unir('HubSpot: actualizar por correo', 'Fallo técnico', 1);
  f.unir('Contacto listo', 'HubSpot: buscar negocio por clave', 0);
  f.unir('Contacto listo', 'Fallo técnico', 1);
  f.unir('HubSpot: buscar negocio por clave', '¿Ya tiene negocio?', 0);
  f.unir('HubSpot: buscar negocio por clave', 'Fallo técnico', 1);
  f.unir('¿Ya tiene negocio?', '¿Estaba en No continúa?', 0);
  f.unir('¿Estaba en No continúa?', 'Preparar revisión', 0);
  f.unir('¿Estaba en No continúa?', 'Negocio listo', 1);
  f.unir('¿Ya tiene negocio?', 'HubSpot: crear negocio', 1);
  f.unir('HubSpot: crear negocio', 'Negocio listo', 0);
  f.unir('HubSpot: crear negocio', 'HubSpot: releer negocio por clave', 1);
  f.unir('HubSpot: releer negocio por clave', 'Negocio listo', 0);
  f.unir('HubSpot: releer negocio por clave', 'Fallo técnico', 1);
  f.unir('Negocio listo', 'Airtable: reflejar aspirante', 0);
  f.unir('Negocio listo', 'Fallo técnico', 1);
  f.unir('Airtable: reflejar aspirante', '¿Falta la confirmación?', 0);
  f.unir('Airtable: reflejar aspirante', 'Fallo técnico', 1);
  f.unir('¿Falta la confirmación?', 'Armar correo de confirmación', 0);
  f.unir('¿Falta la confirmación?', 'Respuesta: recibida', 1);
  f.unir('Armar correo de confirmación', 'Enviar confirmación');
  f.unir('Enviar confirmación', 'Airtable: marcar confirmación', 0);
  f.unir('Enviar confirmación', 'Fallo técnico', 1);
  f.unir('Airtable: marcar confirmación', 'Respuesta: recibida', 0);
  f.unir('Airtable: marcar confirmación', 'Respuesta: recibida', 1);
  f.unir('Respuesta: recibida', 'Responder');
  f.unir('Preparar revisión', 'Airtable: cola de revisión');
  f.unir('Fallo técnico', 'Airtable: cola de revisión');
  f.unir('Airtable: cola de revisión', 'Respuesta: en revisión', 0);
  f.unir('Airtable: cola de revisión', 'Respuesta: error', 1);
  f.unir('Respuesta: en revisión', 'Responder');
  f.unir('Respuesta: error', 'Responder');
  return f.json();
}

// ===================== 02_seguimiento =====================
function flujoSeguimiento() {
  const f = crearFlujo('EmbudoSeguimient', '02 Seguimiento de negocios quietos');
  f.nodo('Todos los días 8:00', 'n8n-nodes-base.scheduleTrigger', 1.2, [0, 200], { rule: { interval: [{ field: 'days', triggerAtHour: 8 }] } });
  f.nodo('Correr a mano o en prueba', 'n8n-nodes-base.webhook', 2, [0, 400], { httpMethod: 'POST', path: 'seguimiento', responseMode: 'lastNode', options: {} }, { webhookId: uuid('webhook-seguimiento') });
  code(f, 'Fecha de corte', [220, 300], ['seguimiento'], `
const entrada = $input.first().json;
// En la demo y en las pruebas el horario no corre (usaría la fecha real): solo se corre a mano.
if (!entrada.body && $env.EMBUDO_HORARIO_APAGADO === 'true') return [];
const pedida = entrada.body && entrada.body.hoy;
if (pedida && !esFechaDeCalendario(pedida)) throw new Error('hoy debe ser una fecha real en formato AAAA-MM-DD');
const hoy = pedida || hoyBogota(Date.now());
const abiertas = CONFIG.etapas.filter((e) => e.abierta).map((e) => e.hubspot_id);
return [{ json: { hoy, busqueda: {
  filterGroups: [{ filters: [{ propertyName: 'dealstage', operator: 'IN', values: abiertas }] }],
  properties: ${JSON.stringify([...PROPS_NEGOCIO, ...PROPS_FECHAS_ABIERTAS])},
  limit: 20,
} } }];
`);
  http(f, 'HubSpot: negocios abiertos', [440, 300], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals/search',
    cuerpo: "={{ JSON.stringify(Object.assign({}, $json.busqueda, { filterGroups: [{ filters: $json.busqueda.filterGroups[0].filters.concat([{ propertyName: 'pipeline', operator: 'EQ', value: $env.HUBSPOT_PIPELINE_ID }]) }] })) }}",
    paginar: true, sinErrorDeSalida: true,
  });
  code(f, 'Elegir recordatorios', [660, 300], ['seguimiento'], `
const hoy = $('Fecha de corte').first().json.hoy;
const negocios = negociosDePaginas($input.all().map((i) => i.json));
const salida =negocios.map((n) => ({ json: { ...evaluarNegocio(n, hoy, CONFIG), hoy } }));
return salida.length ? salida : [{ json: { vacio: true, hoy } }];
`);
  si(f, '¿Toca recordar?', [880, 200], '={{ $json.recordar === true }}');
  http(f, 'HubSpot: releer negocio', [1100, 200], {
    metodo: 'GET', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals/{{ $json.id }}',
    query: [['properties', [...PROPS_NEGOCIO, ...PROPS_FECHAS_ABIERTAS].join(',')]],
    sinErrorDeSalida: true,
  });
  // Se relee cada negocio (la búsqueda puede venir atrasada). Antes de enviar se reserva el día
  // (ultimo_recordatorio = hoy): otra corrida de hoy ya no lo toma. El contador sube solo cuando el
  // correo salió; si el envío falla, se libera el día y la siguiente corrida lo vuelve a intentar.
  code(f, 'Confirmar y reservar', [1320, 200], ['seguimiento'], `
const hoy = $('Fecha de corte').first().json.hoy;
const salida = [];
for (const item of $input.all()) {
  const negocio = item.json;
  const ev = evaluarNegocio(negocio, hoy, CONFIG);
  const correo = correoDeClave(negocio.properties.clave_solicitud);
  if (!ev.recordar || !correo) continue;
  const [nombre, cohorte] = String(negocio.properties.dealname || '').split(' · ');
  salida.push({ json: {
    id: negocio.id, numero: ev.numero, dias: ev.dias_quieto, etapa: ev.etapa, hoy, nombre, cohorte, correo,
    anterior: negocio.properties.ultimo_recordatorio || '',
    cuerpo: { properties: { ultimo_recordatorio: hoy } },
  } });
}
return salida;
`);
  http(f, 'HubSpot: reservar el día', [1540, 200], {
    metodo: 'PATCH', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals/{{ $json.id }}', cuerpo: '={{ JSON.stringify($json.cuerpo) }}', sinErrorDeSalida: true,
  });
  code(f, 'Armar recordatorio', [1760, 200], ['plantillas'], `
const reservados = $('Confirmar y reservar').all();
return $input.all().map((item, i) => {
  const r = reservados[i].json;
  const c = correoRecordatorio({ nombres: r.nombre, negocio_id: r.id, cohorte: r.cohorte, etapa: r.etapa, dias: r.dias, numero: r.numero, maximo: CONFIG.maximo_recordatorios });
  return { json: { para: r.correo, ...c, id: r.id, numero: r.numero, anterior: r.anterior } };
});
`);
  correo(f, 'Enviar recordatorio', [1980, 200]);
  // Cada correo sigue unido a su negocio por n8n (pairedItem): $('Armar recordatorio').item es el suyo.
  http(f, 'HubSpot: contar recordatorio', [2200, 100], {
    metodo: 'PATCH', servicio: 'hubspot', ruta: "/crm/objects/2026-09/deals/{{ $('Armar recordatorio').item.json.id }}",
    cuerpo: "={{ JSON.stringify({ properties: { recordatorios_enviados: String($('Armar recordatorio').item.json.numero) } }) }}", sinErrorDeSalida: true,
  });
  http(f, 'HubSpot: liberar el día', [2200, 300], {
    metodo: 'PATCH', servicio: 'hubspot', ruta: "/crm/objects/2026-09/deals/{{ $('Armar recordatorio').item.json.id }}",
    cuerpo: "={{ JSON.stringify({ properties: { ultimo_recordatorio: $('Armar recordatorio').item.json.anterior } }) }}", sinErrorDeSalida: true,
  });
  code(f, 'Preparar resumen', [880, 540], ['seguimiento'], `
const hoy = $('Fecha de corte').first().json.hoy;
const evaluados = $('Elegir recordatorios').all().map((i) => i.json).filter((e) => e.id);
// Solo los que salieron de verdad (y quedaron contados en HubSpot).
const enviados = $('HubSpot: contar recordatorio').isExecuted ? $('HubSpot: contar recordatorio').all().map((i) => String(i.json.id)) : [];
const ids = new Set(enviados);
const quietos = evaluados
  .filter((e) => e.dias_quieto > CONFIG.dias_quieto_para_recordar)
  .map((e) => ({ id: e.id, etapa: e.etapa, dias_quieto: e.dias_quieto, enviado_hoy: ids.has(e.id), enviados_despues: e.enviados + (ids.has(e.id) ? 1 : 0) }));
return [{ json: { hoy, evaluados: evaluados.length, quietos, enviados_hoy: ids.size } }];
`, { alwaysOutputData: true });
  // Una fila por día. Queda «pendiente» (sin Enviado) hasta que el correo sale: si falla, otra corrida
  // de ese día lo manda. Que dos corridas no lo manden a la vez lo asegura n8n con una ejecución a la vez.
  http(f, 'Airtable: ¿ya hubo resumen hoy?', [1100, 540], {
    metodo: 'PATCH', servicio: 'airtable', ruta: '/Resumenes',
    cuerpo: '={{ JSON.stringify({ performUpsert: { fieldsToMergeOn: ["Fecha"] }, records: [{ fields: { Fecha: $json.hoy } }] }) }}',
    sinErrorDeSalida: true,
  });
  si(f, '¿Falta el resumen de hoy?', [1320, 540], '={{ !((($json.records || [])[0] || {}).fields || {}).Enviado }}');
  code(f, 'Armar resumen', [1540, 400], ['plantillas'], `
const r = $('Preparar resumen').first().json;
const c = correoResumenEquipo({ fecha: r.hoy, quietos: r.quietos, enviados_hoy: r.enviados_hoy, dias: CONFIG.dias_quieto_para_recordar, maximo: CONFIG.maximo_recordatorios });
return [{ json: { para: $env.CORREO_EQUIPO, ...c } }];
`);
  correo(f, 'Enviar resumen al equipo', [1760, 400]);
  http(f, 'Airtable: anotar resumen', [1980, 400], {
    metodo: 'PATCH', servicio: 'airtable', ruta: '/Resumenes',
    cuerpo: "={{ JSON.stringify({ records: [{ id: $('Airtable: ¿ya hubo resumen hoy?').first().json.records[0].id, fields: { Quietos: $('Preparar resumen').first().json.quietos.length, Recordatorios: $('Preparar resumen').first().json.enviados_hoy, Enviado: true } }] }) }}",
    sinErrorDeSalida: true,
  });
  code(f, 'Resultado', [2200, 540], [], `
const r = $('Preparar resumen').first().json;
return [{ json: {
  hoy: r.hoy,
  negocios_abiertos: r.evaluados,
  quietos: r.quietos.length,
  recordatorios_enviados: $('HubSpot: contar recordatorio').isExecuted ? $('HubSpot: contar recordatorio').all().length : 0,
  resumen_enviado: $('Airtable: anotar resumen').isExecuted,
} }];
`);
  f.unir('Todos los días 8:00', 'Fecha de corte');
  f.unir('Correr a mano o en prueba', 'Fecha de corte');
  f.unir('Fecha de corte', 'HubSpot: negocios abiertos');
  f.unir('HubSpot: negocios abiertos', 'Elegir recordatorios');
  f.unir('Elegir recordatorios', '¿Toca recordar?');
  f.unir('Elegir recordatorios', 'Preparar resumen');
  f.unir('¿Toca recordar?', 'HubSpot: releer negocio', 0);
  f.unir('HubSpot: releer negocio', 'Confirmar y reservar');
  f.unir('Confirmar y reservar', 'HubSpot: reservar el día');
  f.unir('HubSpot: reservar el día', 'Armar recordatorio');
  f.unir('Armar recordatorio', 'Enviar recordatorio');
  f.unir('Enviar recordatorio', 'HubSpot: contar recordatorio', 0);
  f.unir('Enviar recordatorio', 'HubSpot: liberar el día', 1);
  f.unir('Preparar resumen', 'Airtable: ¿ya hubo resumen hoy?');
  f.unir('Airtable: ¿ya hubo resumen hoy?', '¿Falta el resumen de hoy?');
  f.unir('¿Falta el resumen de hoy?', 'Armar resumen', 0);
  f.unir('¿Falta el resumen de hoy?', 'Resultado', 1);
  f.unir('Armar resumen', 'Enviar resumen al equipo');
  f.unir('Enviar resumen al equipo', 'Airtable: anotar resumen', 0);
  f.unir('Enviar resumen al equipo', 'Resultado', 1);
  f.unir('Airtable: anotar resumen', 'Resultado');
  return f.json();
}

// ===================== 03_reporte =====================
function flujoReporte() {
  const f = crearFlujo('EmbudoReporte001', '03 Reporte del embudo');
  f.nodo('Todos los días 8:30', 'n8n-nodes-base.scheduleTrigger', 1.2, [0, 200], { rule: { interval: [{ field: 'days', triggerAtHour: 8, triggerAtMinute: 30 }] } });
  f.nodo('Pedir el reporte', 'n8n-nodes-base.webhook', 2, [0, 400], { httpMethod: 'POST', path: 'reporte', responseMode: 'lastNode', options: {} }, { webhookId: uuid('webhook-reporte') });
  code(f, 'Fecha de corte', [220, 300], ['seguimiento'], `
const entrada = $input.first().json;
// En la demo y en las pruebas el horario no corre (usaría la fecha real): solo se corre a mano.
if (!entrada.body && $env.EMBUDO_HORARIO_APAGADO === 'true') return [];
const pedida = entrada.body && entrada.body.hoy;
if (pedida && !esFechaDeCalendario(pedida)) throw new Error('hoy debe ser una fecha real en formato AAAA-MM-DD');
return [{ json: { hoy: pedida || hoyBogota(Date.now()), busqueda: {
  filterGroups: [{ filters: [] }],
  properties: ${JSON.stringify(['dealname', 'dealstage', 'pipeline', 'createdate', ...PROPS_FECHAS_TODAS])},
  limit: 20,
} } }];
`);
  http(f, 'HubSpot: todos los negocios', [440, 300], {
    metodo: 'POST', servicio: 'hubspot', ruta: '/crm/objects/2026-09/deals/search',
    cuerpo: "={{ JSON.stringify(Object.assign({}, $json.busqueda, { filterGroups: [{ filters: [{ propertyName: 'pipeline', operator: 'EQ', value: $env.HUBSPOT_PIPELINE_ID }] }] })) }}",
    paginar: true, sinErrorDeSalida: true,
  });
  code(f, 'Calcular indicadores', [660, 300], ['seguimiento', 'plantillas'], `
const hoy = $('Fecha de corte').first().json.hoy;
const negocios = negociosDePaginas($input.all().map((i) => i.json));
const indicadores = calcularIndicadores(negocios, CONFIG.etapas, hoy);
const filas = indicadores.etapas.map((e, i) => ({ fields: {
  Clave: hoy + ' · ' + e.clave,
  Fecha: hoy,
  Orden: i + 1,
  Etapa: e.nombre,
  Hoy_en_etapa: e.conteo,
  Llegaron: e.llegaron === null ? null : e.llegaron,
  Conversion: e.conversion === null ? null : e.conversion,
  Mediana_dias: e.mediana_dias === null ? null : e.mediana_dias,
} }));
return [{ json: { indicadores, html: informeHtml(indicadores), filas } }];
`);
  http(f, 'Airtable: guardar indicadores', [880, 300], {
    metodo: 'PATCH', servicio: 'airtable', ruta: '/Indicadores',
    cuerpo: '={{ JSON.stringify({ performUpsert: { fieldsToMergeOn: ["Clave"] }, records: $json.filas }) }}',
    sinErrorDeSalida: true,
  });
  code(f, 'Resultado', [1100, 300], [], `
const calculo = $('Calcular indicadores').first().json;
const airtable = $input.first().json;
return [{ json: { indicadores: calculo.indicadores, html: calculo.html, airtable: { creados: (airtable.createdRecords || []).length, actualizados: (airtable.updatedRecords || []).length } } }];
`);
  f.unir('Todos los días 8:30', 'Fecha de corte');
  f.unir('Pedir el reporte', 'Fecha de corte');
  f.unir('Fecha de corte', 'HubSpot: todos los negocios');
  f.unir('HubSpot: todos los negocios', 'Calcular indicadores');
  f.unir('Calcular indicadores', 'Airtable: guardar indicadores');
  f.unir('Airtable: guardar indicadores', 'Resultado');
  return f.json();
}

function formularioConCohortes() {
  const html = leer('formulario/index.html').replace(/\r\n/g, '\n');
  const opciones = cohortes
    .map((c) => '          <option value="' + c.codigo + '">' + c.codigo + ' · ' + c.curso + ' (inicia ' + c.inicio.split('-').reverse().join('/') + ')</option>')
    .join('\n');
  return html.replace(/(<!-- cohortes-inicio -->\n)[\s\S]*?(\n\s*<!-- cohortes-fin -->)/, '$1' + opciones + '$2');
}

export function construir() {
  return {
    'workflows/01_entrada.json': JSON.stringify(flujoEntrada(), null, 2) + '\n',
    'workflows/02_seguimiento.json': JSON.stringify(flujoSeguimiento(), null, 2) + '\n',
    'workflows/03_reporte.json': JSON.stringify(flujoReporte(), null, 2) + '\n',
    'formulario/index.html': formularioConCohortes(),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const archivos = construir();
  const revisar = process.argv.includes('--revisar');
  let desfasados = 0;
  for (const [ruta, contenido] of Object.entries(archivos)) {
    let actual = '';
    try { actual = leer(ruta).replace(/\r\n/g, '\n'); } catch {}
    if (actual === contenido) continue;
    desfasados += 1;
    if (revisar) console.log('Desactualizado: ' + ruta);
    else { mkdirSync(dirname(join(RAIZ, ruta)), { recursive: true }); writeFileSync(join(RAIZ, ruta), contenido, 'utf8'); console.log('Escrito: ' + ruta); }
  }
  if (revisar && desfasados) process.exit(1);
  if (!desfasados) console.log('Todo al día.');
}
