// Demostración para usar a mano: levanta el simulador, el receptor de correo y n8n,
// y sirve el formulario en http://127.0.0.1:5711/formulario/. Se apaga con Ctrl+C.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, sep, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { levantarDemo, RAIZ, BANDEJA } from './lib/demo.mjs';

export const PUERTO_ESTATICO = 5711;
const TIPOS = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.csv': 'text/csv; charset=utf-8' };
const PERMITIDAS = ['formulario', 'recursos', 'informe', 'docs', 'correo'];

// Servidor de archivos del repo, solo de lectura y solo de las carpetas que la demo necesita.
export function servirEstaticos(puerto = PUERTO_ESTATICO) {
  const servidor = createServer(async (req, res) => {
    const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let archivo = normalize(join(RAIZ, ruta));
    if (ruta.endsWith('/')) archivo = join(archivo, 'index.html');
    const relativo = archivo.slice(RAIZ.length + 1);
    if (!archivo.startsWith(RAIZ + sep) || !PERMITIDAS.includes(relativo.split(sep)[0])) {
      res.writeHead(404).end('No encontrado');
      return;
    }
    try {
      const contenido = await readFile(archivo);
      res.writeHead(200, { 'content-type': TIPOS[extname(archivo)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(contenido);
    } catch {
      res.writeHead(404).end('No encontrado');
    }
  });
  return new Promise((ok) => servidor.listen(puerto, '127.0.0.1', () => ok(servidor)));
}

async function main() {
  const demo = await levantarDemo({ nombre: 'demo', retrasoBusquedaMs: 1000, puertosExtra: { estatico: PUERTO_ESTATICO } });
  const estatico = await servirEstaticos();
  console.log('');
  console.log('Formulario:          http://127.0.0.1:' + PUERTO_ESTATICO + '/formulario/');
  console.log('Correos que llegan:  ' + BANDEJA);
  console.log('Estado del CRM:      http://127.0.0.1:5710/__sim/estado');
  // En Windows PowerShell 5.1, «curl» es otro comando (Invoke-WebRequest); curl.exe es el de verdad.
  const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
  console.log('Seguimiento a mano:  ' + curl + ' -X POST http://127.0.0.1:5680/webhook/seguimiento -H "content-type: application/json" -d "{}"');
  console.log('Informe a mano:      ' + curl + ' -X POST http://127.0.0.1:5680/webhook/reporte -H "content-type: application/json" -d "{}"');
  console.log('Ctrl+C para apagar todo.');
  const salir = async () => {
    estatico.close();
    await demo.apagar();
    process.exit(0);
  };
  process.on('SIGINT', salir);
  process.on('SIGTERM', salir);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('Demo: ' + e.message);
    process.exitCode = 1;
  });
}
