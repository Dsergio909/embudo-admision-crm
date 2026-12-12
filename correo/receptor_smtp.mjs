// Receptor SMTP local para el modo demo. No reenvía nada a internet: guarda cada correo
// como .eml (tal cual llegó) y .html (la parte HTML), y anota una línea en bandeja.jsonl.
// Uso: node correo/receptor_smtp.mjs   (puerto SMTP_PUERTO, por defecto 5725; carpeta CORREO_CARPETA)
import { createServer } from 'node:net';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function decodificarQP(texto) {
  const sinSaltos = texto.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < sinSaltos.length; i++) {
    if (sinSaltos[i] === '=' && /^[0-9A-F]{2}$/i.test(sinSaltos.slice(i + 1, i + 3))) {
      bytes.push(parseInt(sinSaltos.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(sinSaltos[i], 'utf8'));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

// =?UTF-8?Q?...?= y =?UTF-8?B?...?= en los encabezados.
export function decodificarEncabezado(valor) {
  return String(valor || '')
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([QB])\?([^?]*)\?=/gi, (_, _juego, tipo, dato) => {
      if (tipo.toUpperCase() === 'B') return Buffer.from(dato, 'base64').toString('utf8');
      return decodificarQP(dato.replace(/_/g, ' '));
    });
}

function separarEncabezados(bloque) {
  const fin = bloque.search(/\r?\n\r?\n/);
  const cabeza = fin < 0 ? bloque : bloque.slice(0, fin);
  const cuerpo = fin < 0 ? '' : bloque.slice(fin).replace(/^\r?\n\r?\n/, '');
  const encabezados = {};
  for (const linea of cabeza.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = linea.indexOf(':');
    if (i > 0) encabezados[linea.slice(0, i).trim().toLowerCase()] = linea.slice(i + 1).trim();
  }
  return { encabezados, cuerpo };
}

function decodificarCuerpo(cuerpo, codificacion) {
  const c = (codificacion || '').toLowerCase();
  if (c === 'base64') return Buffer.from(cuerpo.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (c === 'quoted-printable') return decodificarQP(cuerpo);
  return cuerpo;
}

// Devuelve { encabezados, texto, html } de un mensaje MIME sencillo (como los que arma nodemailer).
export function leerMensaje(crudo) {
  const { encabezados, cuerpo } = separarEncabezados(crudo);
  const partes = { texto: null, html: null };
  const recorrer = (enc, cuerpoParte) => {
    const tipo = enc['content-type'] || 'text/plain';
    const limite = tipo.match(/boundary="?([^";]+)"?/i);
    if (/^multipart\//i.test(tipo) && limite) {
      const trozos = cuerpoParte.split('--' + limite[1]);
      for (const trozo of trozos.slice(1)) {
        if (trozo.startsWith('--')) break;
        const sub = separarEncabezados(trozo.replace(/^\r?\n/, ''));
        recorrer(sub.encabezados, sub.cuerpo);
      }
      return;
    }
    const contenido = decodificarCuerpo(cuerpoParte, enc['content-transfer-encoding']);
    if (/^text\/html/i.test(tipo) && partes.html === null) partes.html = contenido;
    else if (/^text\/plain/i.test(tipo) && partes.texto === null) partes.texto = contenido;
  };
  recorrer(encabezados, cuerpo);
  return { encabezados, ...partes };
}

export function crearReceptor({ carpeta }) {
  const destino = resolve(carpeta);
  mkdirSync(destino, { recursive: true });
  let contador = 0;
  // Para las pruebas: direcciones que el receptor rechaza (550), como un servidor de correo caído para ellas.
  const rechazadas = new Set();

  const servidor = createServer((socket) => {
    socket.setEncoding('utf8');
    let modoDatos = false;
    let datos = '';
    let pendiente = '';
    let de = null;
    let para = [];
    const decir = (linea) => socket.write(linea + '\r\n');
    decir('220 receptor-demo ESMTP listo (solo guarda en disco)');

    socket.on('data', (trozo) => {
      pendiente += trozo;
      let i;
      while ((i = pendiente.indexOf('\r\n')) >= 0) {
        const linea = pendiente.slice(0, i);
        pendiente = pendiente.slice(i + 2);
        if (modoDatos) {
          if (linea === '.') {
            modoDatos = false;
            guardar(datos, de, para);
            datos = '';
            de = null;
            para = [];
            decir('250 OK: guardado');
          } else {
            datos += (linea.startsWith('..') ? linea.slice(1) : linea) + '\r\n';
          }
          continue;
        }
        const orden = linea.slice(0, 4).toUpperCase();
        if (orden === 'EHLO') { socket.write('250-receptor-demo\r\n250-SIZE 10485760\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n'); }
        else if (orden === 'HELO') decir('250 receptor-demo');
        else if (orden === 'MAIL') { de = (linea.match(/<([^>]*)>/) || [])[1] || null; decir('250 OK'); }
        else if (orden === 'RCPT') {
          const direccion = (linea.match(/<([^>]*)>/) || [])[1];
          if (rechazadas.has(String(direccion || '').toLowerCase())) decir('550 Buzón no disponible (fallo de prueba)');
          else { para.push(direccion); decir('250 OK'); }
        }
        else if (orden === 'DATA') { modoDatos = true; decir('354 Termine con <CRLF>.<CRLF>'); }
        else if (orden === 'RSET') { de = null; para = []; datos = ''; decir('250 OK'); }
        else if (orden === 'NOOP') decir('250 OK');
        else if (orden === 'QUIT') { decir('221 Adiós'); socket.end(); }
        else decir('502 Orden no implementada');
      }
    });
    socket.on('error', () => {});
  });

  function guardar(crudo, de, para) {
    contador += 1;
    const mensaje = leerMensaje(crudo);
    const nombre = new Date().toISOString().replace(/[:.]/g, '-') + '_' + String(contador).padStart(4, '0');
    writeFileSync(join(destino, nombre + '.eml'), crudo, 'utf8');
    if (mensaje.html) writeFileSync(join(destino, nombre + '.html'), mensaje.html, 'utf8');
    const linea = {
      archivo: nombre,
      de,
      para,
      asunto: decodificarEncabezado(mensaje.encabezados.subject),
      tiene_html: Boolean(mensaje.html),
      tiene_texto: Boolean(mensaje.texto),
      recibido: new Date().toISOString(),
    };
    appendFileSync(join(destino, 'bandeja.jsonl'), JSON.stringify(linea) + '\n', 'utf8');
  }

  return {
    servidor,
    carpeta: destino,
    rechazar(direcciones) {
      rechazadas.clear();
      for (const d of direcciones || []) rechazadas.add(String(d).toLowerCase());
    },
    escuchar(puerto, host = '127.0.0.1') {
      return new Promise((ok, mal) => {
        servidor.once('error', mal);
        servidor.listen(puerto, host, () => ok(servidor.address().port));
      });
    },
    cerrar() {
      return new Promise((ok) => servidor.close(() => ok()));
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const puerto = Number(process.env.SMTP_PUERTO || 5725);
  const carpeta = process.env.CORREO_CARPETA || 'correo/bandeja';
  const receptor = crearReceptor({ carpeta });
  receptor.escuchar(puerto).then((p) => console.log('Receptor SMTP de demostración en 127.0.0.1:' + p + ', guarda en ' + receptor.carpeta));
}
