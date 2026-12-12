// Servidor del simulador: HubSpot en /hubspot y Airtable en /airtable, más rutas de control en /__sim.
// Uso: node simulador/servidor.mjs   (puerto en SIM_PUERTO, por defecto 5710)
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { crearReloj, crearFallos, leerCuerpo, responderJson, token, idCorrelacion } from './comun.mjs';
import { crearHubspot } from './hubspot.mjs';
import { crearAirtable } from './airtable.mjs';

export const BASE_SIMULADA = 'appSIMULADOR000001';

export function crearSimulador(opciones = {}) {
  const config = {
    tokenHubspot: opciones.tokenHubspot || process.env.SIM_HUBSPOT_TOKEN || 'simulador-hubspot',
    tokenAirtable: opciones.tokenAirtable || process.env.SIM_AIRTABLE_TOKEN || 'simulador-airtable',
    retrasoBusquedaMs: Number(opciones.retrasoBusquedaMs ?? process.env.SIM_RETRASO_BUSQUEDA_MS ?? 0),
    esperaTimeoutMs: Number(opciones.esperaTimeoutMs ?? 20000),
    limiteAirtablePorSegundo: Number(opciones.limiteAirtablePorSegundo ?? process.env.SIM_LIMITE_AIRTABLE ?? 0),
  };
  const reloj = crearReloj();
  const fallos = crearFallos();
  let hubspot;
  let airtable;
  const registro = []; // { servicio, metodo, ruta, estado }

  function reiniciar() {
    reloj.fijar(null);
    fallos.limpiar();
    fallos.reiniciarConteo();
    registro.length = 0;
    hubspot = crearHubspot({ reloj, retrasoBusquedaMs: config.retrasoBusquedaMs });
    airtable = crearAirtable({ reloj, baseId: BASE_SIMULADA, limitePorSegundo: config.limiteAirtablePorSegundo });
  }
  reiniciar();

  async function control(metodo, ruta, cuerpo, res) {
    if (ruta === '/__sim/salud') return responderJson(res, 200, { ok: true });
    if (ruta === '/__sim/reiniciar' && metodo === 'POST') {
      if (cuerpo?.retraso_busqueda_ms !== undefined) config.retrasoBusquedaMs = Number(cuerpo.retraso_busqueda_ms);
      reiniciar();
      return responderJson(res, 200, { ok: true, base_airtable: BASE_SIMULADA });
    }
    if (ruta === '/__sim/estado' && metodo === 'GET') {
      return responderJson(res, 200, { hubspot: hubspot.volcar(), airtable: airtable.volcar(), fallos: fallos.estado(), solicitudes: registro.length, reloj: reloj.iso() });
    }
    if (ruta === '/__sim/registro' && metodo === 'GET') return responderJson(res, 200, registro);
    if (ruta === '/__sim/fallos' && metodo === 'POST') {
      fallos.definir(cuerpo?.reglas || []);
      return responderJson(res, 200, fallos.estado());
    }
    if (ruta === '/__sim/fallos' && metodo === 'DELETE') {
      fallos.limpiar();
      return responderJson(res, 200, fallos.estado());
    }
    if (ruta === '/__sim/fallos' && metodo === 'GET') return responderJson(res, 200, fallos.estado());
    if (ruta === '/__sim/reloj' && metodo === 'POST') {
      try {
        reloj.fijar(cuerpo?.ahora ?? null);
      } catch (e) {
        return responderJson(res, 400, { error: e.message });
      }
      return responderJson(res, 200, { ahora: reloj.iso() });
    }
    if (ruta === '/__sim/retraso' && metodo === 'POST') {
      config.retrasoBusquedaMs = Number(cuerpo?.ms || 0);
      hubspot.fijarRetraso(config.retrasoBusquedaMs);
      return responderJson(res, 200, { retraso_busqueda_ms: config.retrasoBusquedaMs });
    }
    const m = ruta.match(/^\/__sim\/hubspot\/negocios\/([^/]+)\/etapa$/);
    if (m && metodo === 'POST') {
      try {
        hubspot.moverNegocioAdmin(m[1], cuerpo.etapa, new Date(cuerpo.fecha).toISOString());
      } catch (e) {
        return responderJson(res, 400, { error: e.message });
      }
      return responderJson(res, 200, { ok: true });
    }
    return responderJson(res, 404, { error: 'ruta de control desconocida' });
  }

  const servidor = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://simulador');
    const metodo = req.method.toUpperCase();
    const leido = await leerCuerpo(req);
    if (url.pathname.startsWith('/__sim/')) {
      if (!leido.ok) return responderJson(res, 400, { error: 'JSON inválido' });
      return control(metodo, url.pathname, leido.valor, res);
    }
    let servicio = null;
    let ruta = null;
    if (url.pathname.startsWith('/hubspot/')) { servicio = 'hubspot'; ruta = url.pathname.slice('/hubspot'.length); }
    else if (url.pathname.startsWith('/airtable/')) { servicio = 'airtable'; ruta = url.pathname.slice('/airtable'.length); }
    if (!servicio) return responderJson(res, 404, { error: 'Use /hubspot/... o /airtable/...' });

    const anotar = (estado) => registro.push({ servicio, metodo, ruta, estado, hora: new Date().toISOString() });
    const fallo = fallos.elegir(servicio, metodo, ruta);
    if (fallo === 'timeout') {
      anotar('timeout');
      const temporizador = setTimeout(() => res.destroy(), config.esperaTimeoutMs);
      res.on('close', () => clearTimeout(temporizador));
      return;
    }
    if (fallo === '429') {
      anotar(429);
      if (servicio === 'hubspot') {
        return responderJson(res, 429, { status: 'error', message: 'You have reached your secondly limit.', errorType: 'RATE_LIMIT', correlationId: idCorrelacion(), policyName: 'SECONDLY', requestId: idCorrelacion() });
      }
      return responderJson(res, 429, { error: { type: 'RATE_LIMIT_REACHED', message: 'Rate limit exceeded. Please try again later' } });
    }
    if (fallo === '500') {
      anotar(500);
      if (servicio === 'hubspot') return responderJson(res, 500, { status: 'error', message: 'internal error', correlationId: idCorrelacion(), category: 'INTERNAL_ERROR' });
      return responderJson(res, 500, { error: { type: 'SERVER_ERROR', message: 'Try again. If the problem persists, contact support.' } });
    }

    const esperado = servicio === 'hubspot' ? config.tokenHubspot : config.tokenAirtable;
    if (token(req) !== esperado) {
      anotar(401);
      if (servicio === 'hubspot') return responderJson(res, 401, { status: 'error', message: 'Authentication credentials not found.', correlationId: idCorrelacion(), category: 'INVALID_AUTHENTICATION' });
      return responderJson(res, 401, { error: { type: 'AUTHENTICATION_REQUIRED', message: 'Authentication required' } });
    }
    if (!leido.ok) {
      anotar(400);
      if (servicio === 'hubspot') return responderJson(res, 400, { status: 'error', message: 'Invalid input JSON', correlationId: idCorrelacion(), category: 'VALIDATION_ERROR' });
      return responderJson(res, 400, { error: { type: 'INVALID_REQUEST_UNKNOWN', message: 'Invalid request: parameter validation failed' } });
    }
    const original = res.writeHead.bind(res);
    res.writeHead = (estado, ...resto) => {
      anotar(estado);
      return original(estado, ...resto);
    };
    const atendido = (servicio === 'hubspot' ? hubspot : airtable).manejar(metodo, ruta, url.searchParams, leido.valor, res);
    if (!atendido) {
      if (servicio === 'hubspot') return responderJson(res, 404, { status: 'error', message: 'Ruta no simulada: ' + metodo + ' ' + ruta, correlationId: idCorrelacion(), category: 'OBJECT_NOT_FOUND' });
      return responderJson(res, 404, { error: { type: 'NOT_FOUND', message: 'Ruta no simulada: ' + metodo + ' ' + ruta } });
    }
  });

  return {
    servidor,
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
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const puerto = Number(process.env.SIM_PUERTO || 5710);
  const sim = crearSimulador();
  sim.escuchar(puerto).then((p) => console.log('Simulador de HubSpot y Airtable escuchando en http://127.0.0.1:' + p));
}
