// Piezas compartidas del simulador: reloj simulado, inyección de fallos y utilidades HTTP.
import { randomUUID } from 'node:crypto';

export function crearReloj() {
  let fijo = null; // ms de la fecha simulada; null = hora real
  let fijadoEn = 0;
  return {
    // La fecha simulada avanza con el tiempo real desde que se fijó, para que dos
    // escrituras seguidas no queden con la misma hora exacta.
    ahora() {
      return fijo === null ? Date.now() : fijo + (Date.now() - fijadoEn);
    },
    fijar(iso) {
      if (iso === null || iso === undefined) {
        fijo = null;
        return;
      }
      const ms = Date.parse(iso);
      if (Number.isNaN(ms)) throw new Error('fecha inválida: ' + iso);
      fijo = ms;
      fijadoEn = Date.now();
    },
    iso() {
      return new Date(this.ahora()).toISOString();
    },
  };
}

// Regla: { servicio: 'hubspot'|'airtable', metodo?, ruta? (la ruta termina en este texto),
//          tipo: '429'|'500'|'timeout', veces?: n, cada?: k }
// - veces: falla las próximas n solicitudes que coincidan.
// - cada: falla una de cada k solicitudes que coincidan (sin límite).
export function crearFallos() {
  let reglas = [];
  const aplicados = { 429: 0, 500: 0, timeout: 0 };
  return {
    definir(nuevas) {
      reglas = (nuevas || []).map((r) => ({ ...r, vistos: 0 }));
    },
    limpiar() {
      reglas = [];
    },
    estado() {
      return { reglas, aplicados: { ...aplicados } };
    },
    reiniciarConteo() {
      aplicados[429] = 0;
      aplicados[500] = 0;
      aplicados.timeout = 0;
    },
    elegir(servicio, metodo, ruta) {
      for (const r of reglas) {
        if (r.servicio !== servicio) continue;
        if (r.metodo && r.metodo.toUpperCase() !== metodo) continue;
        if (r.ruta && !ruta.endsWith(r.ruta)) continue;
        r.vistos += 1;
        if (r.cada) {
          if (r.vistos % r.cada === 0) {
            aplicados[r.tipo] += 1;
            return r.tipo;
          }
          continue;
        }
        if ((r.veces || 0) > 0) {
          r.veces -= 1;
          aplicados[r.tipo] += 1;
          return r.tipo;
        }
      }
      return null;
    },
  };
}

export function responderJson(res, estado, cuerpo, encabezados = {}) {
  const texto = JSON.stringify(cuerpo);
  res.writeHead(estado, { 'content-type': 'application/json; charset=utf-8', ...encabezados });
  res.end(texto);
}

export async function leerCuerpo(req) {
  const partes = [];
  for await (const parte of req) partes.push(parte);
  const texto = Buffer.concat(partes).toString('utf8');
  if (!texto) return { ok: true, valor: undefined };
  try {
    return { ok: true, valor: JSON.parse(texto) };
  } catch {
    return { ok: false, texto };
  }
}

export function idCorrelacion() {
  return randomUUID();
}

export function token(req) {
  const valor = req.headers.authorization || '';
  return valor.startsWith('Bearer ') ? valor.slice(7) : null;
}
