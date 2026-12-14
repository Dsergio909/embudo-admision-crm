// Lo que los flujos necesitan en cada cuenta: propiedades de HubSpot y tablas de Airtable.
// Lo usan preparar_hubspot.mjs y preparar_airtable.mjs para crearlo, y fase_b.mjs para revisar
// (solo leyendo) que la cuenta real ya lo tiene antes de mandar nada.

// Máximo 5 propiedades propias en contacto y 3 en negocio (diseño para el plan gratis).
export const PROPIEDADES = {
  contacts: [
    { name: 'calificacion', label: 'Calificación de admisión', type: 'enumeration', fieldType: 'select', groupName: 'contactinformation', description: 'A, B o C según las reglas de src/reglas.js', options: ['A', 'B', 'C'].map((v, i) => ({ label: v, value: v, displayOrder: i, hidden: false })) },
    { name: 'puntos_calificacion', label: 'Puntos de calificación', type: 'number', fieldType: 'number', groupName: 'contactinformation' },
    { name: 'cohorte_interes', label: 'Cohorte de interés', type: 'string', fieldType: 'text', groupName: 'contactinformation' },
    { name: 'fecha_autorizacion_datos', label: 'Fecha de autorización de datos', type: 'date', fieldType: 'date', groupName: 'contactinformation' },
    { name: 'perfil', label: 'Perfil del aspirante', type: 'string', fieldType: 'textarea', groupName: 'contactinformation' },
  ],
  deals: [
    { name: 'clave_solicitud', label: 'Clave de la solicitud', type: 'string', fieldType: 'text', groupName: 'dealinformation', hasUniqueValue: true, description: 'correo|COHORTE. Evita negocios duplicados.' },
    { name: 'recordatorios_enviados', label: 'Recordatorios enviados', type: 'number', fieldType: 'number', groupName: 'dealinformation' },
    { name: 'ultimo_recordatorio', label: 'Último recordatorio', type: 'date', fieldType: 'date', groupName: 'dealinformation' },
  ],
};

const texto = (name) => ({ name, type: 'singleLineText' });
const largo = (name) => ({ name, type: 'multilineText' });
const numero = (name, precision = 0) => ({ name, type: 'number', options: { precision } });
const fecha = (name) => ({ name, type: 'date', options: { dateFormat: { name: 'iso' } } });
const fechaHora = (name) => ({ name, type: 'dateTime', options: { timeZone: 'America/Bogota', dateFormat: { name: 'iso' }, timeFormat: { name: '24hour' } } });
const casilla = (name) => ({ name, type: 'checkbox', options: { color: 'greenBright', icon: 'check' } });
const opciones = (name, lista) => ({ name, type: 'singleSelect', options: { choices: lista.map((n) => ({ name: n })) } });

// El primer campo de cada tabla es su campo principal.
export const TABLAS = [
  { name: 'Cohortes', description: 'Cohortes ficticias con sus cupos.', fields: [texto('Codigo'), texto('Curso'), fecha('Inicio'), numero('Cupos')] },
  {
    name: 'Aspirantes',
    description: 'Una fila por solicitud (correo + cohorte) que entró a HubSpot, como el negocio.',
    fields: [texto('Solicitud'), texto('Correo'), texto('Nombre'), { name: 'Celular', type: 'phoneNumber' }, texto('Ciudad'), opciones('Calificacion', ['A', 'B', 'C']), numero('Puntos'), texto('HubSpot_contacto'), texto('HubSpot_negocio'), fecha('Recibida'), casilla('Confirmacion_enviada')],
    enlaces: [{ name: 'Cohorte', tabla: 'Cohortes' }],
  },
  {
    name: 'Revision_manual',
    description: 'Solicitudes que no entraron al CRM y por qué. Las revisa una persona.',
    fields: [texto('Clave'), texto('Motivo'), largo('Detalle'), texto('Correo'), largo('Datos'), fechaHora('Recibida'), opciones('Estado', ['Pendiente', 'Resuelta'])],
  },
  {
    name: 'Indicadores',
    description: 'Cifras del embudo por fecha de corte (flujo 03_reporte).',
    fields: [texto('Clave'), fecha('Fecha'), numero('Orden'), texto('Etapa'), numero('Hoy_en_etapa'), numero('Llegaron'), numero('Conversion', 3), numero('Mediana_dias', 1)],
  },
  {
    name: 'Resumenes',
    description: 'Un registro por día con resumen enviado al equipo (evita mandarlo dos veces).',
    fields: [texto('Fecha'), numero('Quietos'), numero('Recordatorios'), casilla('Enviado')],
  },
];
