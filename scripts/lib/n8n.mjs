// Arranca n8n con npx (versión fijada), importa la credencial SMTP y los flujos, y los publica.
// No instala nada global: npx guarda n8n en su caché y lo corre desde ahí.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const VERSION_N8N = '2.49.9';
const IDS_FLUJOS = ['EmbudoEntrada001', 'EmbudoSeguimient', 'EmbudoReporte001'];

export function entornoN8n({ carpeta, puerto = 5680, broker = 5700, extra = {} }) {
  return {
    ...process.env,
    N8N_PORT: String(puerto),
    N8N_LISTEN_ADDRESS: '127.0.0.1',
    N8N_HOST: '127.0.0.1',
    N8N_PROTOCOL: 'http',
    WEBHOOK_URL: 'http://127.0.0.1:' + puerto + '/',
    N8N_RUNNERS_BROKER_PORT: String(broker),
    N8N_USER_FOLDER: carpeta,
    N8N_DIAGNOSTICS_ENABLED: 'false',
    N8N_PERSONALIZATION_ENABLED: 'false',
    N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
    N8N_TEMPLATES_ENABLED: 'false',
    N8N_SECURE_COOKIE: 'false',
    // Los nodos HTTP leen la URL base y el token con $env: hay que permitirlo.
    N8N_BLOCK_ENV_ACCESS_IN_NODE: 'false',
    // Una ejecución de producción a la vez: dos solicitudes que piden el último cupo no pueden
    // leerlo libre las dos. Airtable no tiene transacciones; así se reserva sin carreras.
    N8N_CONCURRENCY_PRODUCTION_LIMIT: '1',
    // El flujo 01 no guarda sus ejecuciones (datos personales). Con la poda encendida, n8n solo las marca
    // como borradas y las borra de verdad minutos después; sin poda, las borra en el acto al terminar.
    EXECUTIONS_DATA_PRUNE: 'false',
    GENERIC_TIMEZONE: 'America/Bogota',
    TZ: 'America/Bogota',
    NODE_OPTIONS: '--max-old-space-size=2048',
    ...extra,
  };
}

function npx(argumentos, entorno, { silencioso = true } = {}) {
  const r = spawnSync('npx --yes n8n@' + VERSION_N8N + ' ' + argumentos, { env: entorno, shell: true, encoding: 'utf8', timeout: 15 * 60 * 1000 });
  if (r.status !== 0) {
    throw new Error('Falló «n8n ' + argumentos + '» (código ' + r.status + '):\n' + (r.stdout || '') + (r.stderr || ''));
  }
  if (!silencioso) process.stdout.write(r.stdout);
  return r.stdout;
}

// smtp: { host, port, secure, user, password }
export function prepararN8n({ carpeta, entorno, raiz, smtp }) {
  mkdirSync(carpeta, { recursive: true });
  const temporal = join(carpeta, 'credencial_smtp_temporal.json');
  // n8n cifra la credencial al importarla con la clave de esta carpeta; el archivo temporal se borra enseguida.
  writeFileSync(temporal, JSON.stringify([{ id: 'smtpEmbudoDemo01', name: 'SMTP del embudo', type: 'smtp', data: { host: smtp.host, port: Number(smtp.port), secure: Boolean(smtp.secure), disableStartTls: !smtp.secure && !smtp.user, user: smtp.user || '', password: smtp.password || '' } }]), 'utf8');
  try {
    npx('import:credentials --input="' + temporal + '"', entorno);
  } finally {
    rmSync(temporal, { force: true });
  }
  npx('import:workflow --separate --input="' + join(raiz, 'workflows') + '"', entorno);
  for (const id of IDS_FLUJOS) npx('publish:workflow --id=' + id, entorno);
}

export function iniciarN8n({ entorno, bitacora }) {
  const hijo = spawn('npx --yes n8n@' + VERSION_N8N + ' start', { env: entorno, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
  const partes = [];
  const guardar = (d) => {
    partes.push(d.toString());
    if (bitacora) writeFileSync(bitacora, partes.join(''), 'utf8');
  };
  hijo.stdout.on('data', guardar);
  hijo.stderr.on('data', guardar);
  return { hijo, salida: () => partes.join('') };
}

// Mata n8n y todos sus procesos hijos (task runner incluido), solo los de este arranque.
export function detenerProceso(hijo) {
  if (!hijo || hijo.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(hijo.pid), '/T', '/F'], { stdio: 'ignore' });
  else {
    try { process.kill(-hijo.pid, 'SIGTERM'); } catch { hijo.kill('SIGTERM'); }
  }
}

export async function esperarN8n(puerto, rutaWebhook, { segundos = 240 } = {}) {
  const limite = Date.now() + segundos * 1000;
  while (Date.now() < limite) {
    try {
      // Un webhook de POST registrado responde a GET con 404 y un mensaje que nombra POST.
      const r = await fetch('http://127.0.0.1:' + puerto + '/webhook/' + rutaWebhook, { signal: AbortSignal.timeout(3000) });
      const texto = await r.text();
      if (/POST/.test(texto)) return true;
    } catch {}
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  return false;
}

export function listarFlujos(raiz) {
  return readdirSync(join(raiz, 'workflows')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(raiz, 'workflows', f), 'utf8')));
}
