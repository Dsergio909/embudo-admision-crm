// Simulador de SOLO los endpoints de HubSpot que usa este proyecto (versión de API 2026-09).
// Contrato y enlaces a la documentación oficial: simulador/CONTRATO.md
import { idCorrelacion, responderJson } from './comun.mjs';

const V = '2026-09';

const PROPIEDADES_BASE = {
  contacts: [
    { name: 'email', type: 'string', fieldType: 'text' },
    { name: 'firstname', type: 'string', fieldType: 'text' },
    { name: 'lastname', type: 'string', fieldType: 'text' },
    { name: 'phone', type: 'string', fieldType: 'phonenumber' },
    { name: 'mobilephone', type: 'string', fieldType: 'phonenumber' },
    { name: 'city', type: 'string', fieldType: 'text' },
    { name: 'createdate', type: 'datetime', fieldType: 'date', calculado: true },
    { name: 'lastmodifieddate', type: 'datetime', fieldType: 'date', calculado: true },
    { name: 'hs_object_id', type: 'number', fieldType: 'number', calculado: true },
  ],
  deals: [
    { name: 'dealname', type: 'string', fieldType: 'text' },
    { name: 'dealstage', type: 'enumeration', fieldType: 'radio' },
    { name: 'pipeline', type: 'enumeration', fieldType: 'select' },
    { name: 'amount', type: 'number', fieldType: 'number' },
    { name: 'closedate', type: 'datetime', fieldType: 'date' },
    { name: 'createdate', type: 'datetime', fieldType: 'date', calculado: true },
    { name: 'hs_lastmodifieddate', type: 'datetime', fieldType: 'date', calculado: true },
    { name: 'hs_object_id', type: 'number', fieldType: 'number', calculado: true },
  ],
};

const POR_DEFECTO_EN_RESPUESTA = {
  contacts: ['createdate', 'email', 'firstname', 'hs_object_id', 'lastmodifieddate', 'lastname'],
  deals: ['amount', 'closedate', 'createdate', 'dealname', 'dealstage', 'hs_lastmodifieddate', 'hs_object_id', 'pipeline'],
};

// Así viene una cuenta nueva: un pipeline con las etapas de venta en inglés.
function pipelineInicial(ahoraIso) {
  const etapas = [
    ['appointmentscheduled', 'Appointment Scheduled', '0.2'],
    ['qualifiedtobuy', 'Qualified To Buy', '0.4'],
    ['presentationscheduled', 'Presentation Scheduled', '0.6'],
    ['decisionmakerboughtin', 'Decision Maker Bought-In', '0.8'],
    ['contractsent', 'Contract Sent', '0.9'],
    ['closedwon', 'Closed Won', '1.0'],
    ['closedlost', 'Closed Lost', '0.0'],
  ];
  return {
    id: 'default',
    label: 'Sales Pipeline',
    displayOrder: 0,
    createdAt: ahoraIso,
    updatedAt: ahoraIso,
    archived: false,
    stages: etapas.map(([id, label, probability], i) => ({
      id, label, displayOrder: i, metadata: { isClosed: probability === '1.0' || probability === '0.0' ? 'true' : 'false', probability },
      createdAt: ahoraIso, updatedAt: ahoraIso, archived: false,
    })),
  };
}

export function crearHubspot({ reloj, retrasoBusquedaMs = 0, limitePipelines = 1 }) {
  const estado = {
    siguiente: { contacts: 51001, deals: 81001 },
    objetos: { contacts: new Map(), deals: new Map() },
    propiedades: {
      contacts: PROPIEDADES_BASE.contacts.map((p) => ({ ...p })),
      deals: PROPIEDADES_BASE.deals.map((p) => ({ ...p })),
    },
    pipelines: [pipelineInicial(reloj.iso())],
    retrasoBusquedaMs,
  };

  const error = (res, codigo, categoria, mensaje, extra = {}) =>
    responderJson(res, codigo, { status: 'error', message: mensaje, correlationId: idCorrelacion(), category: categoria, ...extra });

  const definicion = (tipo, nombre) => estado.propiedades[tipo].find((p) => p.name === nombre);

  function esPropiedadDeEtapa(nombre) {
    return /^hs_v2_date_(entered|exited)_/.test(nombre);
  }

  function validarPropiedades(tipo, props) {
    const errores = [];
    for (const [nombre, valor] of Object.entries(props || {})) {
      const def = definicion(tipo, nombre);
      if (!def || esPropiedadDeEtapa(nombre)) {
        errores.push({ message: 'Property "' + nombre + '" does not exist', code: 'PROPERTY_DOESNT_EXIST', context: { propertyName: [nombre] } });
        continue;
      }
      if (def.calculado) {
        errores.push({ message: nombre + ' is a read only property; its value cannot be set.', code: 'READ_ONLY_VALUE', context: { propertyName: [nombre] } });
        continue;
      }
      if (valor === null || valor === '') continue;
      if (def.type === 'number' && Number.isNaN(Number(valor))) {
        errores.push({ message: valor + ' was not a valid number.', code: 'INVALID_INTEGER', context: { propertyName: [nombre] } });
      }
      if (def.type === 'enumeration' && def.options && !def.options.some((o) => o.value === String(valor))) {
        errores.push({ message: valor + ' was not one of the allowed options', code: 'INVALID_OPTION', context: { propertyName: [nombre] } });
      }
      if (def.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(valor)) && Number.isNaN(Number(valor))) {
        errores.push({ message: valor + ' is not a valid date', code: 'INVALID_DATE', context: { propertyName: [nombre] } });
      }
    }
    return errores;
  }

  function pipeline(id) {
    return estado.pipelines.find((p) => p.id === id);
  }

  function serializar(tipo, obj, pedidas) {
    const nombres = new Set(POR_DEFECTO_EN_RESPUESTA[tipo]);
    for (const n of pedidas || []) nombres.add(n);
    const properties = {};
    for (const n of nombres) {
      if (definicion(tipo, n) || esPropiedadDeEtapa(n)) properties[n] = obj.properties[n] ?? null;
    }
    return { id: obj.id, properties, createdAt: obj.createdAt, updatedAt: obj.updatedAt, archived: false };
  }

  function guardarVersion(obj) {
    obj.versiones.push({ t: Date.now(), properties: { ...obj.properties } });
    if (obj.versiones.length > 5) obj.versiones.shift();
  }

  // La búsqueda de HubSpot ve los cambios con retraso. Aquí se devuelve la última versión
  // que tenga al menos retrasoBusquedaMs de antigüedad.
  function versionIndexada(obj) {
    const limite = Date.now() - estado.retrasoBusquedaMs;
    let elegida = null;
    for (const v of obj.versiones) if (v.t <= limite) elegida = v;
    return elegida ? { ...obj, properties: elegida.properties } : null;
  }

  function unicoOcupado(tipo, props, idPropio) {
    for (const [nombre, valor] of Object.entries(props)) {
      const def = definicion(tipo, nombre);
      const esUnico = (tipo === 'contacts' && nombre === 'email') || (def && def.hasUniqueValue);
      if (!esUnico || valor === null || valor === '') continue;
      for (const otro of estado.objetos[tipo].values()) {
        if (otro.id === idPropio) continue;
        const actual = otro.properties[nombre];
        if (actual && String(actual).toLowerCase() === String(valor).toLowerCase()) return { nombre, id: otro.id };
      }
    }
    return null;
  }

  function moverEtapa(obj, nueva, fechaIso) {
    const anterior = obj.properties.dealstage;
    if (anterior === nueva) return;
    if (anterior) obj.properties['hs_v2_date_exited_' + anterior] = fechaIso;
    obj.properties['hs_v2_date_entered_' + nueva] = fechaIso;
    delete obj.properties['hs_v2_date_exited_' + nueva];
    obj.properties.dealstage = nueva;
  }

  function crear(tipo, cuerpo, res) {
    const props = { ...(cuerpo?.properties || {}) };
    const errores = validarPropiedades(tipo, props);
    if (errores.length) return error(res, 400, 'VALIDATION_ERROR', 'Property values were not valid: ' + JSON.stringify(errores), { errors: errores });
    if (tipo === 'contacts' && props.email) props.email = String(props.email).toLowerCase();
    const choque = unicoOcupado(tipo, props, null);
    if (choque) {
      if (tipo === 'contacts' && choque.nombre === 'email') return error(res, 409, 'CONFLICT', 'Contact already exists. Existing ID: ' + choque.id);
      return error(res, 409, 'CONFLICT', 'A ' + tipo.slice(0, -1) + ' with the unique value for ' + choque.nombre + ' already exists. Existing ID: ' + choque.id);
    }
    const asociaciones = [];
    if (tipo === 'deals') {
      const pid = props.pipeline || 'default';
      const pl = pipeline(pid);
      if (!pl) return error(res, 400, 'VALIDATION_ERROR', 'Property values were not valid', { errors: [{ message: pid + ' is not a valid pipeline', code: 'INVALID_OPTION' }] });
      if (!props.dealstage || !pl.stages.some((s) => s.id === props.dealstage)) {
        return error(res, 400, 'VALIDATION_ERROR', 'Property values were not valid', { errors: [{ message: (props.dealstage || '(vacío)') + ' is not a valid deal stage on pipeline ' + pid, code: 'INVALID_OPTION' }] });
      }
      props.pipeline = pid;
      for (const a of cuerpo.associations || []) {
        const tipoAsoc = (a.types || [])[0] || {};
        if (tipoAsoc.associationCategory !== 'HUBSPOT_DEFINED' || Number(tipoAsoc.associationTypeId) !== 3) {
          return error(res, 400, 'VALIDATION_ERROR', 'El simulador solo conoce la asociación negocio→contacto (HUBSPOT_DEFINED, 3).');
        }
        const idContacto = String(a.to?.id);
        if (!estado.objetos.contacts.has(idContacto)) return error(res, 400, 'VALIDATION_ERROR', 'Contact ' + idContacto + ' does not exist');
        asociaciones.push(idContacto);
      }
    }
    const ahora = reloj.iso();
    const id = String(estado.siguiente[tipo]++);
    const obj = { id, properties: {}, createdAt: ahora, updatedAt: ahora, versiones: [], asociaciones };
    Object.assign(obj.properties, props, { hs_object_id: id, createdate: ahora });
    if (tipo === 'contacts') obj.properties.lastmodifieddate = ahora;
    if (tipo === 'deals') {
      const etapa = props.dealstage;
      obj.properties.dealstage = null;
      moverEtapa(obj, etapa, ahora);
      obj.properties.hs_lastmodifieddate = ahora;
    }
    estado.objetos[tipo].set(id, obj);
    guardarVersion(obj);
    return responderJson(res, 201, serializar(tipo, obj, Object.keys(props)));
  }

  function actualizar(tipo, id, cuerpo, res, query) {
    let obj = estado.objetos[tipo].get(id);
    if (query.get('idProperty') === 'email' && tipo === 'contacts') {
      obj = [...estado.objetos.contacts.values()].find((c) => c.properties.email === id.toLowerCase());
    }
    if (!obj) return error(res, 404, 'OBJECT_NOT_FOUND', 'Object not found.  objectId are usually numeric.');
    const props = { ...(cuerpo?.properties || {}) };
    const errores = validarPropiedades(tipo, props);
    if (errores.length) return error(res, 400, 'VALIDATION_ERROR', 'Property values were not valid: ' + JSON.stringify(errores), { errors: errores });
    if (tipo === 'contacts' && props.email) props.email = String(props.email).toLowerCase();
    const choque = unicoOcupado(tipo, props, obj.id);
    if (choque) return error(res, 409, 'CONFLICT', 'Another ' + tipo.slice(0, -1) + ' already has that value. Existing ID: ' + choque.id);
    const ahora = reloj.iso();
    if (tipo === 'deals' && props.dealstage) {
      const pl = pipeline(obj.properties.pipeline);
      if (!pl.stages.some((s) => s.id === props.dealstage)) return error(res, 400, 'VALIDATION_ERROR', props.dealstage + ' is not a valid deal stage');
      moverEtapa(obj, props.dealstage, ahora);
      delete props.dealstage;
    }
    Object.assign(obj.properties, props);
    obj.updatedAt = ahora;
    obj.properties[tipo === 'contacts' ? 'lastmodifieddate' : 'hs_lastmodifieddate'] = ahora;
    guardarVersion(obj);
    return responderJson(res, 200, serializar(tipo, obj, Object.keys(props)));
  }

  function cumpleFiltro(obj, f) {
    let valor;
    if (f.propertyName === 'associations.contact') valor = obj.asociaciones || [];
    else valor = obj.properties[f.propertyName];
    const texto = (v) => (v === null || v === undefined ? '' : String(v).toLowerCase());
    const lista = Array.isArray(valor) ? valor.map(String) : null;
    switch (f.operator) {
      case 'EQ': return lista ? lista.includes(String(f.value)) : texto(valor) === texto(f.value);
      case 'NEQ': return lista ? !lista.includes(String(f.value)) : texto(valor) !== texto(f.value);
      case 'IN': return (f.values || []).map(texto).includes(texto(valor));
      case 'NOT_IN': return !(f.values || []).map(texto).includes(texto(valor));
      case 'HAS_PROPERTY': return valor !== null && valor !== undefined && valor !== '';
      case 'NOT_HAS_PROPERTY': return valor === null || valor === undefined || valor === '';
      case 'GT': case 'GTE': case 'LT': case 'LTE': case 'BETWEEN': {
        const num = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v)) ? Date.parse(v) : Number(v));
        const a = num(valor);
        if (Number.isNaN(a)) return false;
        if (f.operator === 'GT') return a > num(f.value);
        if (f.operator === 'GTE') return a >= num(f.value);
        if (f.operator === 'LT') return a < num(f.value);
        if (f.operator === 'LTE') return a <= num(f.value);
        return a >= num(f.value) && a <= num(f.highValue);
      }
      case 'CONTAINS_TOKEN': return texto(valor).includes(texto(f.value).replace(/\*/g, ''));
      default: return null;
    }
  }

  function buscar(tipo, cuerpo, res) {
    const grupos = cuerpo?.filterGroups || [];
    const limite = Math.min(Number(cuerpo?.limit ?? 10), 200);
    if (Number(cuerpo?.limit) > 200) return error(res, 400, 'VALIDATION_ERROR', 'limit must be less than or equal to 200');
    if (grupos.length > 5) return error(res, 400, 'VALIDATION_ERROR', 'Too many filter groups');
    for (const g of grupos) for (const f of g.filters || []) {
      if (cumpleFiltro({ properties: {} }, f) === null) return error(res, 400, 'VALIDATION_ERROR', 'Unsupported operator ' + f.operator);
    }
    let lista = [...estado.objetos[tipo].values()].map(versionIndexada).filter(Boolean);
    if (grupos.length) lista = lista.filter((o) => grupos.some((g) => (g.filters || []).every((f) => cumpleFiltro(o, f))));
    const orden = (cuerpo?.sorts || [])[0];
    if (orden) {
      const dir = orden.direction === 'DESCENDING' ? -1 : 1;
      lista.sort((a, b) => (String(a.properties[orden.propertyName] ?? '') > String(b.properties[orden.propertyName] ?? '') ? dir : -dir));
    } else {
      lista.sort((a, b) => Number(a.id) - Number(b.id));
    }
    const desde = Number(cuerpo?.after || 0);
    const pagina = lista.slice(desde, desde + limite);
    const resp = { total: lista.length, results: pagina.map((o) => serializar(tipo, o, cuerpo?.properties)) };
    if (desde + limite < lista.length) resp.paging = { next: { after: String(desde + limite) } };
    return responderJson(res, 200, resp);
  }

  function leer(tipo, id, res, query) {
    const obj = estado.objetos[tipo].get(id);
    if (!obj) return error(res, 404, 'OBJECT_NOT_FOUND', 'Object not found.  objectId are usually numeric.');
    const pedidas = (query.get('properties') || '').split(',').filter(Boolean);
    const salida = serializar(tipo, obj, pedidas);
    if ((query.get('associations') || '').includes('contact') && obj.asociaciones?.length) {
      salida.associations = { contacts: { results: obj.asociaciones.map((c) => ({ id: c, type: 'deal_to_contact' })) } };
    }
    return responderJson(res, 200, salida);
  }

  function crearPropiedad(tipo, cuerpo, res) {
    for (const campo of ['name', 'label', 'type', 'fieldType', 'groupName']) {
      if (!cuerpo?.[campo]) return error(res, 400, 'VALIDATION_ERROR', 'Missing required field ' + campo);
    }
    if (definicion(tipo, cuerpo.name)) return error(res, 409, 'CONFLICT', 'Property named \'' + cuerpo.name + '\' already exists.');
    const nueva = { ...cuerpo, calculado: false };
    estado.propiedades[tipo].push(nueva);
    const { calculado, ...publica } = nueva;
    return responderJson(res, 201, { ...publica, createdAt: reloj.iso(), updatedAt: reloj.iso(), archived: false });
  }

  function validarEtapas(stages) {
    if (!Array.isArray(stages) || !stages.length) return 'stages is required';
    const ids = new Set();
    for (const s of stages) {
      if (!s.label || s.displayOrder === undefined || !s.metadata) return 'each stage needs label, displayOrder and metadata';
      const p = Number(s.metadata.probability);
      if (Number.isNaN(p) || p < 0 || p > 1) return 'metadata.probability must be between 0.0 and 1.0 for deal stages';
      if (s.stageId) {
        if (ids.has(s.stageId)) return 'stageId must be unique';
        ids.add(s.stageId);
      }
    }
    return null;
  }

  function armarPipeline(id, cuerpo, previo) {
    const ahora = reloj.iso();
    return {
      id,
      label: cuerpo.label,
      displayOrder: cuerpo.displayOrder ?? 0,
      createdAt: previo?.createdAt || ahora,
      updatedAt: ahora,
      archived: false,
      stages: cuerpo.stages.map((s, i) => ({
        id: s.stageId || String(1000 + i),
        label: s.label,
        displayOrder: s.displayOrder,
        metadata: { isClosed: Number(s.metadata.probability) === 1 || Number(s.metadata.probability) === 0 ? 'true' : 'false', probability: String(s.metadata.probability) },
        createdAt: ahora, updatedAt: ahora, archived: false,
      })),
    };
  }

  // Lectura por lote. Con idProperty se busca por una propiedad de valor único y la lectura
  // es inmediata (no pasa por el índice de búsqueda). Si falta alguno: 207 con la lista de errores.
  function leerLote(tipo, cuerpo, res) {
    const entradas = cuerpo?.inputs;
    if (!Array.isArray(entradas)) return error(res, 400, 'VALIDATION_ERROR', 'inputs is required');
    const idProp = cuerpo.idProperty;
    if (idProp) {
      const def = definicion(tipo, idProp);
      const valido = (tipo === 'contacts' && idProp === 'email') || (def && def.hasUniqueValue);
      if (!valido) return error(res, 400, 'VALIDATION_ERROR', idProp + ' is not a unique identifier property');
    }
    const encontrados = [];
    const faltan = [];
    for (const e of entradas) {
      const valor = String(e.id);
      const obj = idProp
        ? [...estado.objetos[tipo].values()].find((o) => String(o.properties[idProp] ?? '').toLowerCase() === valor.toLowerCase())
        : estado.objetos[tipo].get(valor);
      if (obj) encontrados.push(serializar(tipo, obj, cuerpo.properties));
      else faltan.push(valor);
    }
    const ahora = new Date().toISOString();
    const salida = { status: 'COMPLETE', results: encontrados, startedAt: ahora, completedAt: ahora };
    if (!faltan.length) return responderJson(res, 200, salida);
    return responderJson(res, 207, {
      ...salida,
      numErrors: 1,
      errors: [{ status: 'error', category: 'OBJECT_NOT_FOUND', message: 'Could not get some ' + tipo.slice(0, -1).toUpperCase() + ' objects, they may be deleted or not exist. Check that ids are valid.', context: { ids: faltan } }],
    });
  }

  function pipelines(metodo, partes, cuerpo, res) {
    // partes: ['deals'] o ['deals', pipelineId]
    if (partes[0] !== 'deals') return error(res, 404, 'OBJECT_NOT_FOUND', 'El simulador solo tiene pipelines de negocios (deals).');
    if (partes.length === 1 && metodo === 'GET') return responderJson(res, 200, { results: estado.pipelines });
    if (partes.length === 1 && metodo === 'POST') {
      if (estado.pipelines.length >= limitePipelines) return error(res, 403, 'MISSING_SCOPES', 'SIN CONFIRMAR: el plan gratis permite un solo pipeline de negocios; el simulador rechaza el segundo.');
      const fallo = validarEtapas(cuerpo?.stages);
      if (fallo || !cuerpo?.label) return error(res, 400, 'VALIDATION_ERROR', fallo || 'label is required');
      const nuevo = armarPipeline(String(estado.pipelines.length + 700000), cuerpo);
      estado.pipelines.push(nuevo);
      return responderJson(res, 201, nuevo);
    }
    const pl = pipeline(partes[1]);
    if (!pl) return error(res, 404, 'OBJECT_NOT_FOUND', 'Pipeline not found');
    if (partes.length === 2 && metodo === 'GET') return responderJson(res, 200, pl);
    if (partes.length === 2 && metodo === 'PUT') {
      const fallo = validarEtapas(cuerpo?.stages);
      if (fallo || !cuerpo?.label) return error(res, 400, 'VALIDATION_ERROR', fallo || 'label is required');
      const nuevas = new Set(cuerpo.stages.map((s) => s.stageId).filter(Boolean));
      for (const d of estado.objetos.deals.values()) {
        if (d.properties.pipeline === pl.id && !nuevas.has(d.properties.dealstage)) {
          return error(res, 400, 'VALIDATION_ERROR', 'Stage ' + d.properties.dealstage + ' has deals and cannot be removed');
        }
      }
      const nuevo = armarPipeline(pl.id, cuerpo, pl);
      estado.pipelines[estado.pipelines.indexOf(pl)] = nuevo;
      return responderJson(res, 200, nuevo);
    }
    return error(res, 404, 'NOT_FOUND', 'Ruta no simulada');
  }

  // Devuelve true si atendió la ruta.
  function manejar(metodo, ruta, query, cuerpo, res) {
    let m;
    if ((m = ruta.match(new RegExp('^/crm/objects/' + V + '/(contacts|deals)$')))) {
      if (metodo === 'POST') return crear(m[1], cuerpo, res), true;
    }
    if ((m = ruta.match(new RegExp('^/crm/objects/' + V + '/(contacts|deals)/search$')))) {
      if (metodo === 'POST') return buscar(m[1], cuerpo, res), true;
    }
    if ((m = ruta.match(new RegExp('^/crm/objects/' + V + '/(contacts|deals)/batch/read$')))) {
      if (metodo === 'POST') return leerLote(m[1], cuerpo, res), true;
    }
    if ((m = ruta.match(new RegExp('^/crm/objects/' + V + '/(contacts|deals)/([^/]+)$')))) {
      const id = decodeURIComponent(m[2]);
      if (metodo === 'PATCH') return actualizar(m[1], id, cuerpo, res, query), true;
      if (metodo === 'GET') return leer(m[1], id, res, query), true;
    }
    if ((m = ruta.match(new RegExp('^/crm/properties/' + V + '/(contacts|deals)$')))) {
      if (metodo === 'GET') {
        return responderJson(res, 200, { results: estado.propiedades[m[1]].map(({ calculado, ...p }) => ({ ...p, modificationMetadata: { readOnlyValue: Boolean(calculado) } })) }), true;
      }
      if (metodo === 'POST') return crearPropiedad(m[1], cuerpo, res), true;
    }
    if ((m = ruta.match(new RegExp('^/crm/pipelines/' + V + '/(.+)$')))) {
      return pipelines(metodo, m[1].split('/'), cuerpo, res), true;
    }
    return false;
  }

  function moverNegocioAdmin(id, etapa, fechaIso) {
    const obj = estado.objetos.deals.get(id);
    if (!obj) throw new Error('negocio no existe: ' + id);
    const pl = pipeline(obj.properties.pipeline);
    if (!pl.stages.some((s) => s.id === etapa)) throw new Error('etapa no existe: ' + etapa);
    moverEtapa(obj, etapa, fechaIso);
    obj.updatedAt = fechaIso;
    obj.properties.hs_lastmodifieddate = fechaIso;
    guardarVersion(obj);
  }

  function volcar() {
    const plano = (tipo) => [...estado.objetos[tipo].values()].map((o) => ({ id: o.id, properties: { ...o.properties }, createdAt: o.createdAt, updatedAt: o.updatedAt, asociaciones: o.asociaciones }));
    return {
      contactos: plano('contacts'),
      negocios: plano('deals'),
      pipelines: estado.pipelines,
      propiedades: { contacts: estado.propiedades.contacts.map((p) => p.name), deals: estado.propiedades.deals.map((p) => p.name) },
    };
  }

  return { manejar, volcar, moverNegocioAdmin, fijarRetraso: (ms) => (estado.retrasoBusquedaMs = ms) };
}
