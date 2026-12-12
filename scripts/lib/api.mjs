// Cliente mínimo para las API REST de HubSpot y Airtable (o el simulador), con reintentos.
import { existsSync } from 'node:fs';

export function cargarEntorno(archivo = '.env') {
  if (existsSync(archivo)) process.loadEnvFile(archivo);
}

export function requerido(nombre) {
  const v = process.env[nombre];
  if (!v) throw new Error('Falta la variable ' + nombre + ' (cópiela de .env.ejemplo a .env y llénela).');
  return v;
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

export function clienteApi() {
  const destinos = {
    hubspot: () => ({ base: requerido('HUBSPOT_BASE_URL'), token: requerido('HUBSPOT_TOKEN') }),
    airtable: () => ({ base: requerido('AIRTABLE_BASE_URL'), token: requerido('AIRTABLE_TOKEN') }),
  };
  return async function llamar(servicio, metodo, ruta, cuerpo, { intentos = 4 } = {}) {
    const { base, token } = destinos[servicio]();
    for (let intento = 1; ; intento++) {
      let respuesta;
      try {
        respuesta = await fetch(base + ruta, {
          method: metodo,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
          signal: AbortSignal.timeout(15000),
        });
      } catch (e) {
        if (intento >= intentos) throw new Error(metodo + ' ' + ruta + ': sin respuesta (' + e.message + ')');
        await esperar(1000 * intento);
        continue;
      }
      const texto = await respuesta.text();
      let datos = null;
      try { datos = texto ? JSON.parse(texto) : null; } catch { datos = texto; }
      if ((respuesta.status === 429 || respuesta.status >= 500) && intento < intentos) {
        // Airtable pide esperar 30 s tras un 429; HubSpot reinicia su límite cada segundo o cada 10 s.
        const espera = respuesta.status === 429 ? (servicio === 'airtable' && !base.includes('127.0.0.1') ? 30000 : 1500) : 1000 * intento;
        await esperar(espera);
        continue;
      }
      return { estado: respuesta.status, datos };
    }
  };
}

export const pausa = esperar;
