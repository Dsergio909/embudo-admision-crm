// Reglas del seguimiento (flujo 02) y de los indicadores (flujo 03).
// Igual que reglas.js: sin require, porque se copia dentro de los nodos Code de n8n.

const ZONA_BOGOTA_HORAS = -5; // Colombia no cambia de hora en el año.

// '2027-01-20T15:00:00.000Z' -> '2027-01-20' (día en Bogotá). Acepta también 'AAAA-MM-DD'.
function diaBogota(valor) {
  if (!valor) return null;
  const texto = String(valor);
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
  const ms = Date.parse(texto);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + ZONA_BOGOTA_HORAS * 3600 * 1000).toISOString().slice(0, 10);
}

function diasEntre(desde, hasta) {
  const a = Date.parse(desde + 'T00:00:00Z');
  const b = Date.parse(hasta + 'T00:00:00Z');
  return Math.round((b - a) / 86400000);
}

// '2027-01-20' sí; '2027-99-99' o '2027-02-31' no. Date.parse acepta el 31 de febrero (lo pasa a
// marzo), por eso se compara la fecha de vuelta con la que llegó.
function esFechaDeCalendario(texto) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const ms = Date.parse(texto + 'T00:00:00Z');
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === texto;
}

function hoyBogota(ahoraMs) {
  return diaBogota(new Date(ahoraMs).toISOString());
}

function propiedadEntrada(hubspotId) {
  return 'hs_v2_date_entered_' + hubspotId;
}

function propiedadSalida(hubspotId) {
  return 'hs_v2_date_exited_' + hubspotId;
}

function etapaPorHubspotId(etapas, hubspotId) {
  return etapas.find((e) => e.hubspot_id === hubspotId) || null;
}

// Un negocio pide recordatorio si lleva más de N días quieto desde lo último que pasó
// (entró a la etapa o se le mandó el último recordatorio) y no ha recibido el máximo.
// Así, correrlo dos veces el mismo día no repite nada: el segundo cálculo da 0 días.
function evaluarNegocio(negocio, hoy, config) {
  // Sin una fecha de corte real no se puede contar días: no se recuerda nada.
  if (!esFechaDeCalendario(hoy)) return { id: negocio.id, recordar: false, motivo: 'fecha_hoy_invalida' };
  const p = negocio.properties || {};
  const etapa = etapaPorHubspotId(config.etapas, p.dealstage);
  if (!etapa || !etapa.abierta) return { recordar: false, motivo: 'etapa_cerrada' };
  const entrada = diaBogota(p[propiedadEntrada(p.dealstage)]) || diaBogota(p.createdate);
  if (!entrada) return { recordar: false, motivo: 'sin_fecha_de_entrada' };
  const enviados = Number(p.recordatorios_enviados || 0);
  // Un contador que no es un número entero no se adivina: sin él no se sabe si ya llegó al máximo.
  if (!Number.isInteger(enviados) || enviados < 0) return { recordar: false, motivo: 'contador_no_valido' };
  const ultimo = diaBogota(p.ultimo_recordatorio);
  const base = ultimo && ultimo > entrada ? ultimo : entrada;
  const diasQuieto = diasEntre(entrada, hoy);
  const diasDesdeBase = diasEntre(base, hoy);
  const resumen = { id: negocio.id, etapa: etapa.nombre, dias_quieto: diasQuieto, enviados };
  if (ultimo === hoy) return { ...resumen, recordar: false, motivo: 'ya_se_envio_hoy' };
  if (enviados >= config.maximo_recordatorios) return { ...resumen, recordar: false, motivo: 'maximo_alcanzado' };
  if (diasDesdeBase <= config.dias_quieto_para_recordar) return { ...resumen, recordar: false, motivo: 'aun_no' };
  return { ...resumen, recordar: true, motivo: 'quieto', numero: enviados + 1 };
}

// clave_solicitud = 'correo|COHORTE'. De ahí sale el correo del aspirante.
function correoDeClave(clave) {
  const texto = String(clave || '');
  const i = texto.lastIndexOf('|');
  return i > 0 ? texto.slice(0, i) : null;
}

function mediana(valores) {
  if (!valores.length) return null;
  const orden = [...valores].sort((a, b) => a - b);
  const medio = Math.floor(orden.length / 2);
  return orden.length % 2 ? orden[medio] : (orden[medio - 1] + orden[medio]) / 2;
}

function redondear(valor, decimales) {
  if (valor === null || valor === undefined) return null;
  const f = Math.pow(10, decimales);
  return Math.round(valor * f) / f;
}

// Junta los negocios de todas las páginas que trajo la búsqueda paginada de n8n.
// n8n corta en silencio al llegar al máximo de peticiones: si la última página todavía
// trae «paging.next», quedaron negocios sin leer y se avisa con un error en vez de seguir con menos.
function negociosDePaginas(paginas) {
  const lista = paginas || [];
  const ultima = lista.length ? lista[lista.length - 1] : null;
  if (ultima && ultima.paging && ultima.paging.next) {
    throw new Error('Quedaron negocios sin leer: n8n llegó al máximo de ' + lista.length + ' páginas y HubSpot todavía tenía más. Sube maxRequests en scripts/construir_flujos.mjs.');
  }
  return lista.flatMap((p) => (p && p.results) || []);
}

// Indicadores del embudo a partir de los negocios de HubSpot.
// - conteo: negocios que hoy están en la etapa.
// - llegaron: negocios que entraron a la etapa o a una posterior del embudo.
// - conversion: llegaron a esta etapa / llegaron a la anterior.
// - mediana_dias: días entre entrar y salir de la etapa, solo de los que ya salieron.
function calcularIndicadores(negocios, etapas, fecha) {
  const embudo = etapas.filter((e) => e.embudo);
  const filas = etapas.map((etapa) => {
    const conteo = negocios.filter((n) => (n.properties || {}).dealstage === etapa.hubspot_id).length;
    const duraciones = [];
    let fechasInvertidas = 0;
    for (const n of negocios) {
      const p = n.properties || {};
      const entro = p[propiedadEntrada(etapa.hubspot_id)];
      const salio = p[propiedadSalida(etapa.hubspot_id)];
      const dias = (Date.parse(salio) - Date.parse(entro)) / 86400000;
      // Una fecha que no se puede leer no entra a la mediana (daría NaN y la dañaría).
      // Una duración negativa (salió antes de entrar) es un problema de datos: no entra a la mediana y se cuenta aparte.
      if (entro && salio && Number.isFinite(dias)) {
        if (dias >= 0) duraciones.push(dias);
        else fechasInvertidas += 1;
      }
    }
    return {
      clave: etapa.clave,
      nombre: etapa.nombre,
      embudo: Boolean(etapa.embudo),
      conteo,
      llegaron: null,
      conversion: null,
      mediana_dias: redondear(mediana(duraciones), 1),
      salieron: duraciones.length,
      fechas_invertidas: fechasInvertidas,
    };
  });
  embudo.forEach((etapa, i) => {
    const posteriores = embudo.slice(i).map((e) => e.hubspot_id);
    const llegaron = negocios.filter((n) =>
      posteriores.some((id) => (n.properties || {})[propiedadEntrada(id)] || (n.properties || {}).dealstage === id)
    ).length;
    const fila = filas.find((f) => f.clave === etapa.clave);
    fila.llegaron = llegaron;
    if (i > 0) {
      const anterior = filas.find((f) => f.clave === embudo[i - 1].clave);
      fila.conversion = anterior.llegaron ? redondear(llegaron / anterior.llegaron, 3) : null;
    }
  });
  return { fecha, total_negocios: negocios.length, etapas: filas };
}

/* exportar-inicio */
if (typeof module !== 'undefined') {
  module.exports = {
    diaBogota, diasEntre, esFechaDeCalendario, hoyBogota, propiedadEntrada, propiedadSalida, etapaPorHubspotId,
    evaluarNegocio, correoDeClave, mediana, redondear, negociosDePaginas, calcularIndicadores,
  };
}
/* exportar-fin */
