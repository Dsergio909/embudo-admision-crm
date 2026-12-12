// DESPUÉS: la admisión automatizada (caso ficticio).
// Coincide con lo que construye el proyecto: flujo de entrada (01_entrada),
// seguimiento programado (02_seguimiento) e informe (03_reporte).
// Nombres de etapas y parámetros tomados de config/etapas.json; motivos de la
// cola de revisión, de src/reglas.js; reglas del seguimiento, de src/seguimiento.js;
// orden de los pasos y horarios, de scripts/construir_flujos.mjs.
// Las personas solo hacen lo que pide criterio: revisar la cola, contactar,
// entrevistar y decidir la admisión.

const S = 'Carril_sistema';
const A = 'Carril_asesor';
const C = 'Carril_coordinacion';

export default {
  clave: 'despues',
  idProceso: 'Proceso_admision_despues',
  nombreProceso: 'Admisión de aspirantes, después (automatizada)',
  nombrePool: 'Instituto ficticio: admisiones',
  nombreAspirante: 'Aspirante',
  documentacion: 'Caso ficticio con fines de portafolio. Instituto inventado de cursos cortos de comercio exterior. Sin datos reales. El carril Sistema son los flujos de n8n contra el CRM (HubSpot) y Airtable.',
  carriles: [
    { id: S, nombre: 'Sistema (automatización)', alto: 700, filas: { canal: 28, r0: 110, r1: 250, r2: 360, r3: 495, r4: 625 } },
    { id: A, nombre: 'Asesor de admisiones', alto: 220, filas: { r0: 100 } },
    { id: C, nombre: 'Coordinación académica', alto: 200, filas: { r0: 100 } }
  ],
  mensajes: [
    { id: 'Mensaje_solicitud', nombre: 'Solicitud del formulario web' },
    { id: 'Mensaje_confirmacion', nombre: 'Correo de confirmación' },
    { id: 'Mensaje_siguiente_paso', nombre: 'Correo con el siguiente paso' },
    { id: 'Mensaje_recordatorio', nombre: 'Recordatorio' },
    { id: 'Mensaje_respuesta', nombre: 'Respuesta del aspirante' },
    { id: 'Mensaje_decision', nombre: 'Decisión de admisión' },
    { id: 'Mensaje_resumen', nombre: 'Resumen diario para el equipo' }
  ],
  errores: [
    { id: 'Error_solicitud_invalida', nombre: 'Solicitud inválida', codigo: 'SOLICITUD_INVALIDA' }
  ],
  nodos: [
    // Flujo de entrada (01_entrada)
    { id: 'Inicio_formulario', tipo: 'startEvent', evento: 'message', mensaje: 'Mensaje_solicitud', nombre: 'Solicitud recibida por el formulario web', carril: S, col: 0 },
    { id: 'Tarea_normalizar', tipo: 'serviceTask', nombre: 'Normalizar los datos', carril: S, col: 1,
      doc: 'Espacios, mayúsculas, correo en minúscula y celular a +57.' },
    { id: 'Tarea_validar', tipo: 'serviceTask', nombre: 'Validar la solicitud', carril: S, col: 2,
      doc: 'Campos obligatorios, correo, celular colombiano, cohorte existente y casilla de autorización de datos.' },
    { id: 'Error_invalida', tipo: 'boundaryEvent', evento: 'error', error: 'Error_solicitud_invalida', nombre: 'Solicitud inválida', adjunto: 'Tarea_validar',
      etiqueta: { lado: 'derecha' } },
    { id: 'Tarea_calificar', tipo: 'serviceTask', nombre: 'Calificar la solicitud (A, B o C)', carril: S, col: 3,
      doc: 'Puntos visibles por situación, experiencia y financiación. Sin IA.' },
    { id: 'Tarea_consultar_cupo', tipo: 'serviceTask', nombre: 'Consultar el cupo de la cohorte', carril: S, col: 4,
      doc: 'En la tabla Cohortes de Airtable. n8n atiende una solicitud a la vez (N8N_CONCURRENCY_PRODUCTION_LIMIT=1), para que dos personas no tomen el mismo último cupo.' },
    { id: 'Compuerta_cupo', tipo: 'exclusiveGateway', nombre: '¿Hay cupo en la cohorte?', carril: S, col: 5,
      doc: 'Si no hay cupo pero la solicitud ya tiene negocio en el CRM (Airtable falló la vez anterior y otra persona tomó el cupo), sigue como si hubiera: el CRM manda. La cohorte puede quedar con un inscrito de más, a la vista en Airtable.' },
    { id: 'Union_revision', tipo: 'exclusiveGateway', nombre: '', carril: S, col: 6, fila: 'r2' },
    { id: 'Tarea_cola', tipo: 'serviceTask', nombre: 'Guardar en la cola de revisión', carril: S, col: 7, fila: 'r2',
      doc: 'Con el motivo escrito. Lo inválido no entra al CRM. Nunca se adivina un dato. Sin autorización no se guarda ningún dato personal y la clave de la fila es al azar.' },
    { id: 'Tarea_revisar_cola', tipo: 'userTask', nombre: 'Revisar la solicitud y su motivo', carril: A, col: 7 },
    { id: 'Fin_cola', tipo: 'endEvent', nombre: 'Caso de la cola cerrado por una persona', carril: A, col: 8 },
    { id: 'Tarea_buscar_duplicado', tipo: 'serviceTask', nombre: 'Buscar duplicado por correo en el CRM', carril: S, col: 6 },
    { id: 'Compuerta_existe', tipo: 'exclusiveGateway', nombre: '¿Ya existe el contacto?', carril: S, col: 7 },
    { id: 'Tarea_crear_contacto', tipo: 'serviceTask', nombre: 'Crear el contacto en el CRM', carril: S, col: 8 },
    { id: 'Tarea_actualizar_contacto', tipo: 'serviceTask', nombre: 'Actualizar el contacto existente', carril: S, col: 8, fila: 'r1' },
    { id: 'Union_contacto', tipo: 'exclusiveGateway', nombre: '', carril: S, col: 9 },
    { id: 'Compuerta_negocio', tipo: 'exclusiveGateway', nombre: '¿Ya tiene negocio en esa cohorte?', carril: S, col: 10,
      doc: 'Se busca por la clave correo y cohorte.' },
    { id: 'Tarea_crear_negocio', tipo: 'serviceTask', nombre: 'Crear el negocio en «Solicitud recibida»', carril: S, col: 11 },
    { id: 'Union_negocio', tipo: 'exclusiveGateway', nombre: '', carril: S, col: 12 },
    { id: 'Tarea_reflejar', tipo: 'serviceTask', nombre: 'Reflejar al aspirante en Airtable', carril: S, col: 13,
      doc: 'Una fila por solicitud (correo y cohorte), igual que el negocio.' },
    { id: 'Compuerta_nuevo', tipo: 'exclusiveGateway', nombre: '¿Falta mandarle la confirmación?', carril: S, col: 14,
      doc: 'Sí si el negocio es nuevo o si su fila de Airtable no la tiene marcada como enviada (Airtable o el correo fallaron la vez anterior). Se marca solo después de que el correo sale.' },
    { id: 'Fin_repetida', tipo: 'endEvent', nombre: 'Solicitud repetida: datos actualizados', carril: S, col: 14, fila: 'r1',
      doc: 'No se crea otro negocio ni se manda otra confirmación.' },
    { id: 'Tarea_confirmar', tipo: 'sendTask', mensaje: 'Mensaje_confirmacion', nombre: 'Enviar el correo de confirmación', carril: S, col: 15 },

    // Personas y seguimiento programado (02_seguimiento)
    { id: 'Tarea_contactar', tipo: 'sendTask', mensaje: 'Mensaje_siguiente_paso', nombre: 'Escribir al aspirante el siguiente paso', carril: A, col: 16,
      doc: 'El asesor mueve el negocio a la etapa «Contactado».' },
    { id: 'Union_recordatorio', tipo: 'exclusiveGateway', nombre: '', carril: S, col: 17 },
    { id: 'Espera_respuesta', tipo: 'eventBasedGateway', nombre: '', carril: S, col: 18 },
    { id: 'Evento_quieto', tipo: 'intermediateCatchEvent', evento: 'timer', nombre: 'Más de 3 días en una etapa abierta', carril: S, col: 19,
      doc: 'dias_quieto_para_recordar = 3 en config/etapas.json. Cuenta en Solicitud recibida, Contactado y Pago pendiente (las etapas abiertas), así que también aplica antes de que el asesor escriba. Lo revisa cada día, a las 8:00, el flujo de seguimiento.' },
    { id: 'Compuerta_recordatorios', tipo: 'exclusiveGateway', nombre: '¿Ya recibió 2 recordatorios?', carril: S, col: 20,
      doc: 'maximo_recordatorios = 2 en config/etapas.json. Es el máximo por negocio en toda su vida: no se reinicia al cambiar de etapa.' },
    { id: 'Tarea_recordatorio', tipo: 'sendTask', mensaje: 'Mensaje_recordatorio', nombre: 'Enviar un recordatorio', carril: S, col: 21,
      doc: 'Antes de enviar aparta el día en el CRM: correr el seguimiento dos veces no repite nada. Se cuenta solo cuando el correo salió; si falla, libera el día y lo intenta la siguiente corrida.' },
    { id: 'Fin_quieto', tipo: 'endEvent', nombre: 'Negocio quieto tras 2 recordatorios', carril: S, col: 20, fila: 'r1',
      doc: 'Sale en el resumen diario: necesita una llamada del equipo.' },
    { id: 'Evento_respuesta', tipo: 'intermediateCatchEvent', evento: 'message', mensaje: 'Mensaje_respuesta', nombre: 'Respuesta del aspirante recibida', carril: A, col: 22 },
    { id: 'Tarea_agendar', tipo: 'userTask', nombre: 'Agendar la entrevista', carril: A, col: 23, doc: 'En el CRM.' },
    { id: 'Tarea_entrevistar', tipo: 'manualTask', nombre: 'Entrevistar al aspirante', carril: A, col: 24 },
    { id: 'Tarea_decidir', tipo: 'userTask', nombre: 'Decidir la admisión', carril: C, col: 25,
      doc: 'Queda en el CRM: admitido pasa a «Pago pendiente»; no admitido, a «No continúa».' },
    { id: 'Tarea_comunicar', tipo: 'sendTask', mensaje: 'Mensaje_decision', nombre: 'Comunicar la decisión por correo', carril: C, col: 26 },
    { id: 'Fin_decision', tipo: 'endEvent', nombre: 'Decisión comunicada', carril: C, col: 27,
      doc: 'El pago y el paso a «Matriculado» quedan fuera de este diagrama.' },

    // Resumen diario (02_seguimiento)
    { id: 'Inicio_resumen', tipo: 'startEvent', evento: 'timer', ciclo: 'R/P1D', nombre: 'Todos los días, 8:00', carril: S, col: 0, fila: 'r3' },
    { id: 'Tarea_armar_resumen', tipo: 'serviceTask', nombre: 'Armar el resumen de negocios quietos', carril: S, col: 1, fila: 'r3',
      doc: 'Negocios quietos y recordatorios enviados hoy; los que ya recibieron 2 necesitan una llamada.' },
    { id: 'Tarea_enviar_resumen', tipo: 'sendTask', mensaje: 'Mensaje_resumen', nombre: 'Enviar el resumen al equipo', carril: S, col: 2, fila: 'r3',
      doc: 'Uno por día. Queda pendiente hasta que el correo sale: si falla, lo manda otra corrida del mismo día.' },
    { id: 'Fin_resumen', tipo: 'endEvent', nombre: 'Resumen enviado', carril: S, col: 3, fila: 'r3' },

    // Informe de indicadores (03_reporte)
    { id: 'Inicio_informe', tipo: 'startEvent', evento: 'timer', ciclo: 'R/P1D', nombre: 'Todos los días, 8:30', carril: S, col: 0, fila: 'r4',
      doc: 'También se puede pedir a mano.' },
    { id: 'Tarea_calcular', tipo: 'serviceTask', nombre: 'Calcular los indicadores por etapa', carril: S, col: 1, fila: 'r4',
      doc: 'Conteo por etapa, conversión entre etapas y tiempo mediano por etapa.' },
    { id: 'Tarea_publicar', tipo: 'serviceTask', nombre: 'Publicar el informe de indicadores', carril: S, col: 2, fila: 'r4',
      doc: 'Informe HTML estático y tabla Indicadores en Airtable.' },
    { id: 'Fin_informe', tipo: 'endEvent', nombre: 'Informe actualizado', carril: S, col: 3, fila: 'r4' }
  ],
  flujos: [
    { de: 'Inicio_formulario', a: 'Tarea_normalizar' },
    { de: 'Tarea_normalizar', a: 'Tarea_validar' },
    { de: 'Tarea_validar', a: 'Tarea_calificar' },
    { de: 'Error_invalida', a: 'Union_revision', ruta: { salida: 'aba', carril: S, canal: 'r2', entrada: 'izq' } },
    { de: 'Tarea_calificar', a: 'Tarea_consultar_cupo' },
    { de: 'Tarea_consultar_cupo', a: 'Compuerta_cupo' },
    { de: 'Compuerta_cupo', a: 'Tarea_buscar_duplicado', nombre: 'Sí', defecto: true },
    { de: 'Compuerta_cupo', a: 'Union_revision', nombre: 'No', condicion: 'cohorte sin cupo',
      ruta: { salida: 'aba', carril: S, canal: 'r1', entrada: 'arr' } },
    { de: 'Union_revision', a: 'Tarea_cola' },
    { de: 'Tarea_cola', a: 'Tarea_revisar_cola', ruta: 'v' },
    { de: 'Tarea_revisar_cola', a: 'Fin_cola' },
    { de: 'Tarea_buscar_duplicado', a: 'Compuerta_existe' },
    { de: 'Compuerta_existe', a: 'Tarea_crear_contacto', nombre: 'No', defecto: true },
    { de: 'Compuerta_existe', a: 'Tarea_actualizar_contacto', nombre: 'Sí', condicion: 'el correo ya está en el CRM', ruta: 'vh' },
    { de: 'Tarea_crear_contacto', a: 'Union_contacto' },
    { de: 'Tarea_actualizar_contacto', a: 'Union_contacto', ruta: 'hv' },
    { de: 'Union_contacto', a: 'Compuerta_negocio' },
    { de: 'Compuerta_negocio', a: 'Tarea_crear_negocio', nombre: 'No', defecto: true },
    { de: 'Compuerta_negocio', a: 'Union_negocio', nombre: 'Sí', condicion: 'ya hay negocio con ese correo y cohorte',
      ruta: { salida: 'aba', carril: S, canal: 'r1', entrada: 'aba' } },
    { de: 'Tarea_crear_negocio', a: 'Union_negocio' },
    { de: 'Union_negocio', a: 'Tarea_reflejar' },
    { de: 'Tarea_reflejar', a: 'Compuerta_nuevo' },
    { de: 'Compuerta_nuevo', a: 'Tarea_confirmar', nombre: 'Sí', defecto: true },
    { de: 'Compuerta_nuevo', a: 'Fin_repetida', nombre: 'No', condicion: 'la confirmación ya salió', ruta: 'v' },
    { de: 'Tarea_confirmar', a: 'Tarea_contactar', ruta: 'hv' },
    { de: 'Tarea_contactar', a: 'Union_recordatorio', ruta: 'hv' },
    { de: 'Union_recordatorio', a: 'Espera_respuesta' },
    { de: 'Espera_respuesta', a: 'Evento_quieto' },
    { de: 'Espera_respuesta', a: 'Evento_respuesta', ruta: 'vh' },
    { de: 'Evento_quieto', a: 'Compuerta_recordatorios' },
    { de: 'Compuerta_recordatorios', a: 'Tarea_recordatorio', nombre: 'No', defecto: true },
    { de: 'Compuerta_recordatorios', a: 'Fin_quieto', nombre: 'Sí', condicion: 'ya van 2 recordatorios', ruta: 'v' },
    { de: 'Tarea_recordatorio', a: 'Union_recordatorio',
      ruta: { salida: 'arr', dxs: -30, carril: S, canal: 'canal', entrada: 'arr' } },
    { de: 'Evento_respuesta', a: 'Tarea_agendar' },
    { de: 'Tarea_agendar', a: 'Tarea_entrevistar' },
    { de: 'Tarea_entrevistar', a: 'Tarea_decidir', ruta: 'hv' },
    { de: 'Tarea_decidir', a: 'Tarea_comunicar' },
    { de: 'Tarea_comunicar', a: 'Fin_decision' },

    { de: 'Inicio_resumen', a: 'Tarea_armar_resumen' },
    { de: 'Tarea_armar_resumen', a: 'Tarea_enviar_resumen' },
    { de: 'Tarea_enviar_resumen', a: 'Fin_resumen' },

    { de: 'Inicio_informe', a: 'Tarea_calcular' },
    { de: 'Tarea_calcular', a: 'Tarea_publicar' },
    { de: 'Tarea_publicar', a: 'Fin_informe' }
  ],
  flujosMensaje: [
    { id: 'Mensaje_flujo_solicitud', de: 'aspirante', a: 'Inicio_formulario', mensaje: 'Mensaje_solicitud', nombre: 'Solicitud del formulario' },
    { id: 'Mensaje_flujo_confirmacion', de: 'Tarea_confirmar', a: 'aspirante', mensaje: 'Mensaje_confirmacion', nombre: 'Confirmación', dx: -30 },
    { id: 'Mensaje_flujo_siguiente_paso', de: 'Tarea_contactar', a: 'aspirante', mensaje: 'Mensaje_siguiente_paso', nombre: 'Siguiente paso', dx: 30 },
    { id: 'Mensaje_flujo_recordatorio', de: 'Tarea_recordatorio', a: 'aspirante', mensaje: 'Mensaje_recordatorio', nombre: 'Recordatorio', dx: 30 },
    { id: 'Mensaje_flujo_respuesta', de: 'aspirante', a: 'Evento_respuesta', mensaje: 'Mensaje_respuesta', nombre: 'Respuesta' },
    { id: 'Mensaje_flujo_decision', de: 'Tarea_comunicar', a: 'aspirante', mensaje: 'Mensaje_decision', nombre: 'Decisión' }
  ]
};
