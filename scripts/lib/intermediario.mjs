// Intermediario local (un proxy pequeño) entre n8n y las API de HubSpot y Airtable, para la fase B.
// n8n le habla a http://127.0.0.1:<puerto>/hubspot/... y /airtable/..., y él pasa cada llamada a su destino.
// Sirve para tres cosas:
//   1) contar cada llamada que de verdad sale, reintentos incluidos (n8n no guarda las ejecuciones del flujo 01);
//   2) negarse a cualquier DELETE: ninguna corrida de la fase B borra nada en las cuentas;
//   3) en modo simulador, negarse a arrancar si un destino no es esta máquina.
// No guarda cuerpos, cabeceras ni la parte de consulta de la dirección: solo método, ruta resumida y código.
// De las respuestas no 2xx guarda además category, message (correos y números tapados) y propiedades señaladas.
import { createServer } from 'node:http';

const LOCALES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
export const esLocal = (host) => LOCALES.has(String(host || '').toLowerCase());

// Ruta sin datos de la cuenta: la base de Airtable, tablas, campos, registros y números de objeto quedan como marcas.
export function resumirRuta(ruta) {
  return String(ruta || '')
    .split('?')[0]
    .split('/')
    .map((parte) => {
      if (/^app[A-Za-z0-9]{6,}$/.test(parte)) return '{base}';
      if (/^tbl[A-Za-z0-9]{6,}$/.test(parte)) return '{tabla}';
      if (/^fld[A-Za-z0-9]{6,}$/.test(parte)) return '{campo}';
      if (/^rec[A-Za-z0-9]{6,}$/.test(parte)) return '{registro}';
      if (/^\d+$/.test(parte)) return '{id}';
      return parte;
    })
    .join('/');
}

// Detalle de una respuesta no 2xx, sin datos de personas: category y message del error (correos y números largos
// tapados, máximo 300 caracteres) y los nombres de propiedad que el error señala. Nunca cabeceras ni el cuerpo enviado.
export function resumirError(datos) {
  let j = null;
  try { j = JSON.parse(Buffer.isBuffer(datos) ? datos.toString('utf8') : String(datos || '')); } catch { return { category: null, message: null, propiedades: [] }; }
  const tapar = (s) => String(s)
    .replace(/[^\s"'\\@|:,[\]{}]+@[^\s"'\\|,[\]{}]+/g, '{correo}')
    .replace(/Bearer\s+[^\s"'\\]+/gi, 'Bearer ***')
    .replace(/\b(app|tbl|fld|rec)[A-Za-z0-9]{6,}\b/g, '{$1}')
    .replace(/\b\d{6,}\b/g, '{id}')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{uuid}');
  const err = j && typeof j.error === 'object' && j.error ? j.error : j || {};
  const mensaje = err.message ?? (typeof j?.error === 'string' ? j.error : null);
  const propiedades = new Set();
  for (const e of j?.errors || []) {
    for (const n of e?.context?.propertyName || []) propiedades.add(String(n));
    if (e?.name) propiedades.add(String(e.name));
  }
  for (const m of String(mensaje || '').matchAll(/\\?"name\\?"\s*:\s*\\?"([A-Za-z0-9_]+)/g)) propiedades.add(m[1]);
  return { category: err.category ?? err.type ?? null, message: mensaje == null ? null : tapar(mensaje).slice(0, 300), propiedades: [...propiedades] };
}

const SIN_COPIAR =new Set(['host', 'connection', 'content-length', 'accept-encoding', 'transfer-encoding', 'keep-alive', 'proxy-connection', 'upgrade']);
const SIN_DEVOLVER = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']);

// destinos: { hubspot: 'https://...', airtable: 'https://...' }
// soloLocal: true en modo simulador (si un destino no es 127.0.0.1 o localhost, no arranca).
export function crearIntermediario({ destinos, soloLocal = false, esperaMs = 30000 }) {
  const bases = {};
  for (const servicio of ['hubspot', 'airtable']) {
    if (!destinos[servicio]) throw new Error('Falta el destino de ' + servicio);
    const url = new URL(destinos[servicio]);
    if (soloLocal && !esLocal(url.hostname)) throw new Error('Modo simulador: el destino de ' + servicio + ' no es esta máquina. No arranco.');
    bases[servicio] = destinos[servicio].replace(/\/+$/, '');
  }
  const registro = []; // { servicio, metodo, ruta, estado, host }
  let enCurso = 0;
  let ultimaActividad = Date.now();

  const servidor = createServer(async (req, res) => {
    const metodo = req.method.toUpperCase();
    const m = req.url.match(/^\/(hubspot|airtable)(\/.*)?$/);
    if (!m) {
      res.writeHead(404, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Use /hubspot/... o /airtable/...' }));
    }
    const servicio = m[1];
    const resto = m[2] || '/';
    const destino = new URL(bases[servicio] + resto);
    const anotar = (estado, error) => {
      registro.push({ servicio, metodo, ruta: resumirRuta(resto), estado, host: destino.hostname, ...(error ? { error } : {}) });
      ultimaActividad = Date.now();
    };
    if (metodo === 'DELETE') {
      anotar('rechazada_delete');
      res.writeHead(405, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'La fase B no borra nada: el intermediario rechaza todo DELETE.' }));
    }
    enCurso += 1;
    ultimaActividad = Date.now();
    try {
      const partes = [];
      for await (const p of req) partes.push(p);
      const cuerpo = partes.length ? Buffer.concat(partes) : undefined;
      const cabeceras = {};
      for (const [k, v] of Object.entries(req.headers)) if (!SIN_COPIAR.has(k.toLowerCase())) cabeceras[k] = v;
      let r;
      try {
        r = await fetch(destino, { method: metodo, headers: cabeceras, body: metodo === 'GET' || metodo === 'HEAD' ? undefined : cuerpo, signal: AbortSignal.timeout(esperaMs), redirect: 'manual' });
      } catch {
        anotar('sin_respuesta');
        res.writeHead(502, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'El destino no respondió.' }));
      }
      const datos = Buffer.from(await r.arrayBuffer());
      const salida = {};
      r.headers.forEach((v, k) => { if (!SIN_DEVOLVER.has(k.toLowerCase())) salida[k] = v; });
      anotar(r.status, r.status >= 200 && r.status < 300 ? null : resumirError(datos));
      res.writeHead(r.status, salida);
      res.end(datos);
    } finally {
      enCurso -= 1;
      ultimaActividad = Date.now();
    }
  });

  return {
    escuchar(puerto, host = '127.0.0.1') {
      return new Promise((ok, mal) => {
        servidor.once('error', mal);
        servidor.listen(puerto, host, () => ok(servidor.address().port));
      });
    },
    cerrar() {
      return new Promise((ok) => {
        servidor.closeAllConnections?.();
        servidor.close(() => ok());
      });
    },
    registro,
    marca: () => registro.length,
    // Llamadas desde una marca: por servicio, cuántas no fueron 2xx y qué rutas.
    contarDesde(marca = 0) {
      const tramo = registro.slice(marca);
      const cuenta = { hubspot: 0, airtable: 0, no_2xx: 0, delete_rechazados: 0 };
      for (const r of tramo) {
        if (r.estado === 'rechazada_delete') cuenta.delete_rechazados += 1;
        else cuenta[r.servicio] += 1;
        if (!(typeof r.estado === 'number' && r.estado >= 200 && r.estado < 300)) cuenta.no_2xx += 1;
      }
      return cuenta;
    },
    // Las respuestas no 2xx desde una marca, con su detalle (método, ruta resumida, estado, category, message, propiedades).
    rechazosDesde(marca = 0) {
      return registro.slice(marca).filter((r) => !(typeof r.estado === 'number' && r.estado >= 200 && r.estado < 300))
        .map((r) => ({ servicio: r.servicio, metodo: r.metodo, ruta: r.ruta, estado: r.estado, ...(r.error || {}) }));
    },
    hosts: () => [...new Set(registro.map((r) => r.host))].sort(),
    // Espera a que no quede ninguna llamada en curso y pasen quietoMs sin actividad (los reintentos de n8n esperan 2 s).
    async esperarQuietud({ quietoMs = 2500, maximoMs = 60000 } = {}) {
      const limite = Date.now() + maximoMs;
      while (Date.now() < limite) {
        if (enCurso === 0 && Date.now() - ultimaActividad >= quietoMs) return true;
        await new Promise((ok) => setTimeout(ok, 200));
      }
      return false;
    },
  };
}
