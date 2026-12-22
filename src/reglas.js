// Reglas de negocio del embudo de admisión: validar, normalizar y calificar.
// Este archivo es la única fuente de estas reglas. scripts/construir_flujos.mjs
// lo copia dentro de los nodos Code de n8n, y pruebas/reglas.test.mjs lo prueba.
// No usa require ni nada de Node: tiene que correr igual dentro de n8n.

const OPCIONES = {
  situacion: {
    empresario: 'Empresario o emprendedor',
    empleado: 'Empleado en comercio exterior o logística',
    estudiante: 'Estudiante',
    otro: 'Otra situación',
  },
  experiencia: {
    ninguna: 'Ninguna',
    menos_1: 'Menos de 1 año',
    de_1_a_3: 'De 1 a 3 años',
    mas_3: 'Más de 3 años',
  },
  financia: { si: 'Sí', no: 'No' },
};

// Calificación con puntos visibles. Nada de IA: cualquiera puede rehacer la cuenta.
const PUNTOS = {
  situacion: { empresario: 3, empleado: 3, estudiante: 1, otro: 0 },
  experiencia: { mas_3: 3, de_1_a_3: 2, menos_1: 1, ninguna: 0 },
  financia: { si: 2, no: 0 },
};
const CORTES = { A: 5, B: 3 }; // A: 5 o más puntos · B: 3 o 4 · C: 2 o menos

const OBLIGATORIOS = ['nombres', 'apellidos', 'correo', 'celular', 'ciudad', 'cohorte', 'situacion', 'experiencia', 'financia'];

const MINUSCULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);

function limpiarEspacios(valor) {
  if (valor === undefined || valor === null) return '';
  return String(valor).normalize('NFC').replace(/\s+/g, ' ').trim();
}

function nombrePropio(valor) {
  const limpio = limpiarEspacios(valor).toLocaleLowerCase('es-CO');
  return limpio
    .split(' ')
    .map((palabra, i) => {
      if (!palabra) return palabra;
      if (i > 0 && MINUSCULAS.has(palabra)) return palabra;
      return palabra
        .split('-')
        .map((p) => (p ? p.charAt(0).toLocaleUpperCase('es-CO') + p.slice(1) : p))
        .join('-');
    })
    .join(' ');
}

function normalizarCorreo(valor) {
  // Solo se quitan espacios de los extremos y se pasa a minúscula.
  // Un espacio en medio o una coma NO se corrigen: eso sería adivinar.
  return limpiarEspacios(valor).toLowerCase();
}

const PATRON_CORREO = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9_%+-])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}$/;

function correoValido(correo) {
  if (!PATRON_CORREO.test(correo)) return false;
  if (correo.includes('..')) return false;
  return correo.length <= 254;
}

// Celular colombiano: 10 dígitos que empiezan por 3, con o sin el indicativo 57.
// Devuelve '+573000000000' o null si no es un celular colombiano.
// Si trae «+», tiene que ser +57: un número de otro país no se convierte en uno de Colombia.
function normalizarCelular(valor) {
  const texto = limpiarEspacios(valor);
  if (!texto) return null;
  if (/[^0-9+()\s.-]/.test(texto)) return null; // letras u otros signos: no se adivina
  let digitos = texto.replace(/[^0-9+]/g, '');
  if (digitos.indexOf('+') > 0) return null;
  const conMas = digitos.startsWith('+');
  digitos = digitos.replace('+', '');
  if (conMas && !(digitos.length === 12 && digitos.startsWith('57'))) return null;
  if (digitos.length === 12 && digitos.startsWith('57')) digitos = digitos.slice(2);
  if (digitos.length !== 10 || !digitos.startsWith('3')) return null;
  return '+57' + digitos;
}

// Claves de las opciones: sin tildes ni mayúsculas, para que «Sí» y «si» valgan igual.
function claveOpcion(valor) {
  return limpiarEspacios(valor).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function aceptoAutorizacion(valor) {
  if (valor === true) return true;
  const texto = limpiarEspacios(valor).toLowerCase();
  return ['true', 'si', 'sí', 'on', '1', 'acepto'].includes(texto);
}

function calificar(datos) {
  const puntos =
    (PUNTOS.situacion[datos.situacion] || 0) +
    (PUNTOS.experiencia[datos.experiencia] || 0) +
    (PUNTOS.financia[datos.financia] || 0);
  const letra = puntos >= CORTES.A ? 'A' : puntos >= CORTES.B ? 'B' : 'C';
  return { letra, puntos };
}

// Huella corta y estable (FNV-1a de 32 bits, dos pasadas) para claves de la cola de revisión.
function huella(texto) {
  const pasada = (semilla) => {
    let h = semilla >>> 0;
    for (let i = 0; i < texto.length; i++) {
      h ^= texto.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  return pasada(2166136261) + pasada(374761393);
}

// Clave al azar, que no sale de los datos de la persona: sin autorización no se guarda ni un derivado
// de ellos. El precio: si la misma persona reenvía sin autorizar, queda otra fila (sin datos) en la cola.
function claveAlAzar() {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Recibe el cuerpo del formulario y la lista de códigos de cohorte vigentes.
// Devuelve { valido, motivos, datos, calificacion, clave_solicitud }.
// Si no hay autorización de datos, no devuelve datos personales: no se pueden guardar.
function procesarSolicitud(cuerpo, codigosCohorte) {
  const entrada = cuerpo && typeof cuerpo === 'object' ? cuerpo : {};
  const motivos = [];

  if (!aceptoAutorizacion(entrada.autoriza_datos)) {
    return {
      valido: false,
      motivos: ['sin_autorizacion'],
      datos: null,
      calificacion: null,
      clave_solicitud: null,
      clave_revision: 'sin-autorizacion-' + claveAlAzar(),
    };
  }

  const datos = {
    nombres: nombrePropio(entrada.nombres),
    apellidos: nombrePropio(entrada.apellidos),
    correo: normalizarCorreo(entrada.correo),
    celular: limpiarEspacios(entrada.celular),
    ciudad: nombrePropio(entrada.ciudad),
    cohorte: limpiarEspacios(entrada.cohorte).toUpperCase(),
    situacion: claveOpcion(entrada.situacion),
    experiencia: claveOpcion(entrada.experiencia),
    financia: claveOpcion(entrada.financia),
  };

  for (const campo of OBLIGATORIOS) {
    if (!datos[campo]) motivos.push('falta_' + campo);
  }
  if (datos.correo && !correoValido(datos.correo)) motivos.push('correo_invalido');
  if (datos.celular) {
    const celular = normalizarCelular(datos.celular);
    if (celular) datos.celular = celular;
    else motivos.push('celular_invalido');
  }
  if (datos.cohorte && !codigosCohorte.includes(datos.cohorte)) motivos.push('cohorte_desconocida');
  if (datos.situacion && !OPCIONES.situacion[datos.situacion]) motivos.push('situacion_no_permitida');
  if (datos.experiencia && !OPCIONES.experiencia[datos.experiencia]) motivos.push('experiencia_no_permitida');
  if (datos.financia && !OPCIONES.financia[datos.financia]) motivos.push('financia_no_permitida');
  for (const campo of ['nombres', 'apellidos', 'ciudad']) {
    if (datos[campo] && (datos[campo].length > 80 || /[<>{}=;]/.test(datos[campo]))) motivos.push(campo + '_no_permitido');
  }

  const valido = motivos.length === 0;
  return {
    valido,
    motivos,
    datos,
    calificacion: valido ? calificar(datos) : null,
    clave_solicitud: valido ? datos.correo + '|' + datos.cohorte : null,
    clave_revision: valido ? null : 'rev-' + huella(JSON.stringify(datos)),
  };
}

// Texto que entiende una persona para cada motivo de revisión.
const TEXTO_MOTIVO = {
  sin_autorizacion: 'No aceptó la autorización de tratamiento de datos.',
  correo_invalido: 'El correo no tiene un formato válido.',
  celular_invalido: 'El celular no es un celular colombiano de 10 dígitos que empiece por 3.',
  cohorte_desconocida: 'La cohorte no existe.',
  cohorte_sin_cupo: 'La cohorte elegida ya no tiene cupos.',
  se_habia_retirado: 'Se había retirado de esta cohorte y volvió a pedir cupo.',
  error_tecnico: 'Falló un servicio externo después de los reintentos.',
};

function textoMotivo(motivo) {
  if (TEXTO_MOTIVO[motivo]) return TEXTO_MOTIVO[motivo];
  if (motivo.startsWith('falta_')) return 'Falta el campo «' + motivo.slice(6) + '».';
  return 'Valor no permitido: ' + motivo.replace(/_no_permitid[oa]$/, '') + '.';
}

/* exportar-inicio */
if (typeof module !== 'undefined') {
  module.exports = {
    OPCIONES, PUNTOS, CORTES, OBLIGATORIOS,
    limpiarEspacios, nombrePropio, normalizarCorreo, correoValido, normalizarCelular,
    aceptoAutorizacion, claveOpcion, calificar, huella, claveAlAzar, procesarSolicitud, textoMotivo,
  };
}
/* exportar-fin */
