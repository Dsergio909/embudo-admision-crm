// Simulador de SOLO los endpoints de la Web API de Airtable que usa este proyecto.
// Contrato y enlaces a la documentación oficial: simulador/CONTRATO.md
import { randomBytes } from 'node:crypto';
import { responderJson } from './comun.mjs';
import { compilarFormula } from './formula.mjs';

const LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function idAirtable(prefijo) {
  const bytes = randomBytes(14);
  let s = prefijo;
  for (const b of bytes) s += LETRAS[b % LETRAS.length];
  return s;
}

const TIPOS_PRIMARIOS = new Set(['singleLineText', 'email', 'number', 'date', 'dateTime', 'phoneNumber', 'multilineText', 'autoNumber']);
const TIPOS_SIMULADOS = new Set(['singleLineText', 'multilineText', 'email', 'phoneNumber', 'number', 'date', 'dateTime', 'singleSelect', 'checkbox', 'multipleRecordLinks']);
const TIPOS_PARA_UPSERT = new Set(['singleLineText', 'multilineText', 'number', 'singleSelect', 'date']);
const MAX_REGISTROS = 10; // SIN CONFIRMAR en la página de cada endpoint: ver CONTRATO.md

export function crearAirtable({ reloj, baseId, limitePorSegundo = 0 }) {
  const tablas = []; // { id, name, primaryFieldId, fields: [], views: [], registros: Map }
  const marcas = []; // horas de las solicitudes, para el límite de 5 por segundo

  const error = (res, codigo, tipo, mensaje) => responderJson(res, codigo, { error: { type: tipo, message: mensaje } });

  const buscarTabla = (idONombre) => tablas.find((t) => t.id === idONombre || t.name === idONombre);
  const campoPorNombre = (tabla, nombre) => tabla.fields.find((f) => f.name === nombre || f.id === nombre);

  function agregarCampo(tabla, def) {
    if (!def?.name || !def?.type) throw Object.assign(new Error('Field name and type are required'), { tipo: 'INVALID_REQUEST_UNKNOWN' });
    if (!TIPOS_SIMULADOS.has(def.type)) throw Object.assign(new Error('Tipo de campo no simulado: ' + def.type), { tipo: 'INVALID_FIELD_TYPE' });
    if (tabla.fields.some((f) => f.name.toLowerCase() === def.name.toLowerCase())) {
      throw Object.assign(new Error('Field name "' + def.name + '" is already used'), { tipo: 'DUPLICATE_OR_EMPTY_FIELD_NAME' });
    }
    if (def.type === 'number' && (def.options?.precision === undefined || def.options.precision < 0 || def.options.precision > 8)) {
      throw Object.assign(new Error('number fields need options.precision between 0 and 8'), { tipo: 'INVALID_FIELD_TYPE_OPTIONS' });
    }
    if (def.type === 'singleSelect' && !Array.isArray(def.options?.choices)) {
      throw Object.assign(new Error('singleSelect fields need options.choices'), { tipo: 'INVALID_FIELD_TYPE_OPTIONS' });
    }
    if (def.type === 'date' && !def.options?.dateFormat?.name) {
      throw Object.assign(new Error('date fields need options.dateFormat'), { tipo: 'INVALID_FIELD_TYPE_OPTIONS' });
    }
    if (def.type === 'dateTime' && (!def.options?.timeZone || !def.options?.dateFormat || !def.options?.timeFormat)) {
      throw Object.assign(new Error('dateTime fields need timeZone, dateFormat and timeFormat'), { tipo: 'INVALID_FIELD_TYPE_OPTIONS' });
    }
    if (def.type === 'checkbox' && (!def.options?.color || !def.options?.icon)) {
      throw Object.assign(new Error('checkbox fields need options.color and options.icon'), { tipo: 'INVALID_FIELD_TYPE_OPTIONS' });
    }
    const campo = { id: idAirtable('fld'), name: def.name, type: def.type };
    if (def.description) campo.description = def.description;
    if (def.options) campo.options = JSON.parse(JSON.stringify(def.options));
    if (def.type === 'singleSelect') campo.options.choices = campo.options.choices.map((c) => ({ id: idAirtable('sel'), name: c.name, color: c.color || 'grayLight2' }));
    if (def.type === 'multipleRecordLinks') {
      const destino = tablas.find((t) => t.id === def.options?.linkedTableId);
      if (!destino) throw Object.assign(new Error('linkedTableId does not exist'), { tipo: 'INVALID_FIELD_TYPE_OPTIONS' });
      // Airtable crea solo el campo inverso en la tabla enlazada.
      let nombreInverso = tabla.name;
      let n = 2;
      while (destino.fields.some((f) => f.name.toLowerCase() === nombreInverso.toLowerCase())) nombreInverso = tabla.name + ' ' + n++;
      const inverso = { id: idAirtable('fld'), name: nombreInverso, type: 'multipleRecordLinks', options: { linkedTableId: tabla.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: campo.id } };
      campo.options = { linkedTableId: destino.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: inverso.id };
      campo.esOrigen = true;
      inverso.esOrigen = false;
      destino.fields.push(inverso);
    }
    tabla.fields.push(campo);
    return campo;
  }

  function publicoCampo(c) {
    const { esOrigen, ...resto } = c;
    return resto;
  }

  function publicoTabla(t) {
    return { id: t.id, name: t.name, primaryFieldId: t.primaryFieldId, fields: t.fields.map(publicoCampo), views: t.views, ...(t.description ? { description: t.description } : {}) };
  }

  // Valor de un campo para leer. Los enlaces inversos se calculan desde el lado que se escribió.
  function valorLeido(tabla, campo, registro) {
    if (campo.type === 'multipleRecordLinks' && !campo.esOrigen) {
      const origen = tablas.find((t) => t.id === campo.options.linkedTableId);
      const campoOrigen = origen.fields.find((f) => f.id === campo.options.inverseLinkFieldId);
      const ids = [];
      for (const r of origen.registros.values()) if ((r.fields[campoOrigen.id] || []).includes(registro.id)) ids.push(r.id);
      return ids.length ? ids : undefined;
    }
    return registro.fields[campo.id];
  }

  function registroPublico(tabla, registro, soloCampos) {
    const fields = {};
    for (const campo of tabla.fields) {
      if (soloCampos && !soloCampos.includes(campo.name) && !soloCampos.includes(campo.id)) continue;
      const v = valorLeido(tabla, campo, registro);
      if (v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length)) continue;
      fields[campo.name] = v;
    }
    return { id: registro.id, createdTime: registro.createdTime, fields };
  }

  // Texto que ve una fórmula: los enlaces se ven como los nombres primarios unidos por coma.
  function valorParaFormula(tabla, registro, nombre) {
    const campo = campoPorNombre(tabla, nombre);
    if (!campo) throw Object.assign(new Error('Unknown field names: ' + nombre.toLowerCase()), { tipo: 'INVALID_FILTER_BY_FORMULA' });
    const v = valorLeido(tabla, campo, registro);
    if (campo.type === 'multipleRecordLinks') {
      const destino = tablas.find((t) => t.id === campo.options.linkedTableId);
      return (v || []).map((id) => destino.registros.get(id)?.fields[destino.primaryFieldId] ?? '').join(', ');
    }
    if (campo.type === 'checkbox') return v ? 1 : 0;
    return v ?? '';
  }

  function convertir(tabla, campo, valor, typecast) {
    if (valor === null || valor === undefined) return null;
    const falla = (msg) => { throw Object.assign(new Error(msg), { tipo: 'INVALID_VALUE_FOR_COLUMN' }); };
    switch (campo.type) {
      case 'number': {
        if (typeof valor === 'number') return valor;
        if (typecast && valor !== '' && !Number.isNaN(Number(valor))) return Number(valor);
        return falla('Field "' + campo.name + '" cannot accept the provided value');
      }
      case 'checkbox':
        if (typeof valor === 'boolean') return valor;
        return falla('Field "' + campo.name + '" cannot accept the provided value');
      case 'singleSelect': {
        const elegido = campo.options.choices.find((c) => c.name === valor);
        if (elegido) return valor;
        if (typecast) { campo.options.choices.push({ id: idAirtable('sel'), name: String(valor), color: 'grayLight2' }); return String(valor); }
        throw Object.assign(new Error('Insufficient permissions to create new select option ""' + valor + '""'), { tipo: 'INVALID_MULTIPLE_CHOICE_OPTIONS' });
      }
      case 'date':
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(valor))) return String(valor);
        return falla('Field "' + campo.name + '" cannot accept the provided value');
      case 'dateTime':
        if (!Number.isNaN(Date.parse(valor))) return new Date(valor).toISOString();
        return falla('Field "' + campo.name + '" cannot accept the provided value');
      case 'multipleRecordLinks': {
        if (!campo.esOrigen) return falla('El simulador no escribe en el lado inverso de un enlace: escriba en ' + campo.name + ' desde la otra tabla.');
        if (!Array.isArray(valor)) return falla('Value is not an array of record IDs.');
        const destino = tablas.find((t) => t.id === campo.options.linkedTableId);
        for (const id of valor) {
          if (!destino.registros.has(id)) throw Object.assign(new Error('Record ID ' + id + ' does not exist in this table'), { tipo: 'ROW_DOES_NOT_EXIST' });
        }
        return [...valor];
      }
      default:
        if (typeof valor !== 'string') {
          if (typecast) return String(valor);
          return falla('Field "' + campo.name + '" cannot accept the provided value');
        }
        return valor;
    }
  }

  function escribirCampos(tabla, registro, campos, typecast) {
    for (const [nombre, valor] of Object.entries(campos || {})) {
      const campo = campoPorNombre(tabla, nombre);
      if (!campo) throw Object.assign(new Error('Unknown field name: "' + nombre + '"'), { tipo: 'UNKNOWN_FIELD_NAME' });
      const convertido = convertir(tabla, campo, valor, typecast);
      if (convertido === null || convertido === '') delete registro.fields[campo.id];
      else registro.fields[campo.id] = convertido;
    }
  }

  function nuevoRegistro(tabla, campos, typecast) {
    const registro = { id: idAirtable('rec'), createdTime: new Date(reloj.ahora()).toISOString(), fields: {} };
    escribirCampos(tabla, registro, campos, typecast);
    tabla.registros.set(registro.id, registro);
    return registro;
  }

  function listar(tabla, parametros, res) {
    const tamPagina = Number(parametros.pageSize ?? 100);
    if (Number.isNaN(tamPagina) || tamPagina < 1 || tamPagina > 100) return error(res, 422, 'INVALID_REQUEST_UNKNOWN', 'pageSize must be 100 or less');
    let lista = [...tabla.registros.values()];
    if (parametros.filterByFormula) {
      let filtro;
      try {
        filtro = compilarFormula(parametros.filterByFormula);
        lista = lista.filter((r) => filtro((nombre) => valorParaFormula(tabla, r, nombre)));
      } catch (e) {
        return error(res, 422, 'INVALID_FILTER_BY_FORMULA', 'The formula for filtering records is invalid: ' + e.message);
      }
    }
    if (parametros.maxRecords) lista = lista.slice(0, Number(parametros.maxRecords));
    const desde = parametros.offset ? Number(String(parametros.offset).split('/')[1] || 0) : 0;
    const pagina = lista.slice(desde, desde + tamPagina);
    const salida = { records: pagina.map((r) => registroPublico(tabla, r, parametros.fields)) };
    if (desde + tamPagina < lista.length) salida.offset = 'itrSIMULADOR/' + (desde + tamPagina);
    return responderJson(res, 200, salida);
  }

  function crearRegistros(tabla, cuerpo, res) {
    const typecast = Boolean(cuerpo?.typecast);
    try {
      if (Array.isArray(cuerpo?.records)) {
        if (cuerpo.records.length > MAX_REGISTROS) return error(res, 422, 'INVALID_RECORDS', 'You can create up to ' + MAX_REGISTROS + ' records per request');
        const creados = cuerpo.records.map((r) => nuevoRegistro(tabla, r.fields, typecast));
        return responderJson(res, 200, { records: creados.map((r) => registroPublico(tabla, r)) });
      }
      if (cuerpo?.fields) return responderJson(res, 200, registroPublico(tabla, nuevoRegistro(tabla, cuerpo.fields, typecast)));
      return error(res, 422, 'INVALID_REQUEST_MISSING_FIELDS', 'Could not find field "fields" in the request body');
    } catch (e) {
      return error(res, 422, e.tipo || 'INVALID_REQUEST_UNKNOWN', e.message);
    }
  }

  function actualizarRegistros(tabla, cuerpo, res, destructivo) {
    const typecast = Boolean(cuerpo?.typecast);
    const registros = cuerpo?.records;
    if (!Array.isArray(registros)) return error(res, 422, 'INVALID_REQUEST_MISSING_FIELDS', 'Could not find field "records" in the request body');
    if (registros.length > MAX_REGISTROS) return error(res, 422, 'INVALID_RECORDS', 'You can update up to ' + MAX_REGISTROS + ' records per request');
    const union = cuerpo.performUpsert?.fieldsToMergeOn;
    if (union) {
      if (!Array.isArray(union) || union.length < 1 || union.length > 3) return error(res, 422, 'INVALID_REQUEST_UNKNOWN', 'fieldsToMergeOn must have between 1 and 3 fields');
      for (const nombre of union) {
        const campo = campoPorNombre(tabla, nombre);
        if (!campo) return error(res, 422, 'UNKNOWN_FIELD_NAME', 'Unknown field name: "' + nombre + '"');
        if (!TIPOS_PARA_UPSERT.has(campo.type)) return error(res, 422, 'INVALID_REQUEST_UNKNOWN', 'Field "' + nombre + '" cannot be used in fieldsToMergeOn');
      }
    }
    const salida = [];
    const creados = [];
    const actualizados = [];
    try {
      // Se valida todo antes de escribir: si una fila falla, no se escribe ninguna.
      const plan = registros.map((r) => {
        if (r.id) {
          const existente = tabla.registros.get(r.id);
          if (!existente) throw Object.assign(new Error('Record ID ' + r.id + ' does not exist in this table'), { tipo: 'ROW_DOES_NOT_EXIST', codigo: 404 });
          return { r, existente };
        }
        if (!union) throw Object.assign(new Error('Record ID is required when performUpsert is not set'), { tipo: 'INVALID_RECORDS' });
        const coinciden = [...tabla.registros.values()].filter((reg) =>
          union.every((nombre) => {
            const campo = campoPorNombre(tabla, nombre);
            return String(reg.fields[campo.id] ?? '') === String(r.fields?.[nombre] ?? r.fields?.[campo.id] ?? '');
          })
        );
        if (coinciden.length > 1) throw Object.assign(new Error('More than one record matches fieldsToMergeOn'), { tipo: 'INVALID_RECORDS' });
        return { r, existente: coinciden[0] || null };
      });
      for (const { r, existente } of plan) {
        const prueba = { id: 'x', fields: { ...(existente?.fields || {}) } };
        escribirCampos(tabla, prueba, r.fields, typecast);
      }
      for (const { r, existente } of plan) {
        if (existente) {
          if (destructivo) existente.fields = {};
          escribirCampos(tabla, existente, r.fields, typecast);
          actualizados.push(existente.id);
          salida.push(existente);
        } else {
          const nuevo = nuevoRegistro(tabla, r.fields, typecast);
          creados.push(nuevo.id);
          salida.push(nuevo);
        }
      }
    } catch (e) {
      return error(res, e.codigo || 422, e.tipo || 'INVALID_REQUEST_UNKNOWN', e.message);
    }
    const cuerpoSalida = { records: salida.map((r) => registroPublico(tabla, r)) };
    if (union) {
      cuerpoSalida.createdRecords = creados;
      cuerpoSalida.updatedRecords = actualizados;
    }
    return responderJson(res, 200, cuerpoSalida);
  }

  function crearTabla(cuerpo, res) {
    if (!cuerpo?.name || !Array.isArray(cuerpo.fields) || !cuerpo.fields.length) return error(res, 422, 'INVALID_REQUEST_UNKNOWN', 'name and at least one field are required');
    if (tablas.some((t) => t.name.toLowerCase() === cuerpo.name.toLowerCase())) return error(res, 422, 'DUPLICATE_TABLE_NAME', 'Table name already exists');
    if (!TIPOS_PRIMARIOS.has(cuerpo.fields[0].type)) return error(res, 422, 'INVALID_FIELD_TYPE', 'The first field must be a valid primary field type');
    const tabla = { id: idAirtable('tbl'), name: cuerpo.name, description: cuerpo.description, primaryFieldId: null, fields: [], views: [{ id: idAirtable('viw'), name: 'Grid view', type: 'grid' }], registros: new Map() };
    tablas.push(tabla);
    try {
      for (const def of cuerpo.fields) agregarCampo(tabla, def);
    } catch (e) {
      tablas.pop();
      return error(res, 422, e.tipo || 'INVALID_REQUEST_UNKNOWN', e.message);
    }
    tabla.primaryFieldId = tabla.fields[0].id;
    return responderJson(res, 200, publicoTabla(tabla));
  }

  function limiteSuperado() {
    if (!limitePorSegundo) return false;
    const ahora = Date.now();
    while (marcas.length && ahora - marcas[0] > 1000) marcas.shift();
    marcas.push(ahora);
    return marcas.length > limitePorSegundo;
  }

  function manejar(metodo, ruta, query, cuerpo, res) {
    let m;
    if ((m = ruta.match(/^\/v0\/meta\/bases\/([^/]+)\/tables(?:\/([^/]+)\/fields)?$/))) {
      if (m[1] !== baseId) return error(res, 404, 'NOT_FOUND', 'Could not find what you are looking for'), true;
      if (limiteSuperado()) return error(res, 429, 'RATE_LIMIT_REACHED', 'Rate limit exceeded. Please try again later'), true;
      if (!m[2] && metodo === 'GET') return responderJson(res, 200, { tables: tablas.map(publicoTabla) }), true;
      if (!m[2] && metodo === 'POST') return crearTabla(cuerpo, res), true;
      if (m[2] && metodo === 'POST') {
        const tabla = buscarTabla(decodeURIComponent(m[2]));
        if (!tabla) return error(res, 404, 'NOT_FOUND', 'Could not find table ' + m[2]), true;
        try {
          return responderJson(res, 200, publicoCampo(agregarCampo(tabla, cuerpo))), true;
        } catch (e) {
          return error(res, 422, e.tipo || 'INVALID_REQUEST_UNKNOWN', e.message), true;
        }
      }
      return false;
    }
    if ((m = ruta.match(/^\/v0\/([^/]+)\/([^/]+)(\/listRecords)?$/))) {
      if (m[1] === 'meta') return false;
      if (m[1] !== baseId) return error(res, 404, 'NOT_FOUND', 'Could not find what you are looking for'), true;
      const tabla = buscarTabla(decodeURIComponent(m[2]));
      if (!tabla) return error(res, 404, 'TABLE_NOT_FOUND', 'Could not find table ' + decodeURIComponent(m[2]) + ' in application ' + baseId), true;
      if (limiteSuperado()) return error(res, 429, 'RATE_LIMIT_REACHED', 'Rate limit exceeded. Please try again later'), true;
      if (m[3] && metodo === 'POST') return listar(tabla, cuerpo || {}, res), true;
      if (metodo === 'GET') {
        const parametros = {};
        for (const [k, v] of query.entries()) {
          if (k === 'fields[]' || k === 'fields') (parametros.fields ||= []).push(v);
          else parametros[k] = v;
        }
        return listar(tabla, parametros, res), true;
      }
      if (metodo === 'POST') return crearRegistros(tabla, cuerpo, res), true;
      if (metodo === 'PATCH') return actualizarRegistros(tabla, cuerpo, res, false), true;
      if (metodo === 'PUT') return actualizarRegistros(tabla, cuerpo, res, true), true;
    }
    return false;
  }

  function volcar() {
    return {
      baseId,
      tablas: tablas.map((t) => ({ ...publicoTabla(t), registros: [...t.registros.values()].map((r) => registroPublico(t, r)) })),
    };
  }

  return { manejar, volcar };
}
