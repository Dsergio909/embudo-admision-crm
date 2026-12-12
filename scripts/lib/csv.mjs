// CSV en formato español (punto y coma, UTF-8 con BOM para que Excel muestre bien las tildes).
// El lector también acepta coma como separador si el archivo viene así.

export function escribirCsv(columnas, filas) {
  const celda = (v) => {
    const texto = v === null || v === undefined ? '' : String(v);
    return /[;"\r\n]/.test(texto) || /^\s|\s$/.test(texto) ? '"' + texto.replace(/"/g, '""') + '"' : texto;
  };
  const lineas = [columnas.join(';'), ...filas.map((f) => columnas.map((c) => celda(f[c])).join(';'))];
  return '﻿' + lineas.join('\r\n') + '\r\n';
}

export function leerCsv(texto) {
  const limpio = texto.replace(/^﻿/, '');
  const primera = limpio.split(/\r?\n/, 1)[0];
  const sep = (primera.match(/;/g) || []).length >= (primera.match(/,/g) || []).length ? ';' : ',';
  const filas = [];
  let fila = [];
  let celda = '';
  let comillas = false;
  for (let i = 0; i < limpio.length; i++) {
    const c = limpio[i];
    if (comillas) {
      if (c === '"' && limpio[i + 1] === '"') { celda += '"'; i++; }
      else if (c === '"') comillas = false;
      else celda += c;
      continue;
    }
    if (c === '"') comillas = true;
    else if (c === sep) { fila.push(celda); celda = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && limpio[i + 1] === '\n') i++;
      fila.push(celda);
      celda = '';
      if (fila.some((x) => x !== '')) filas.push(fila);
      fila = [];
    } else celda += c;
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
  const [encabezado, ...datos] = filas;
  return datos.map((f) => Object.fromEntries(encabezado.map((c, i) => [c.trim(), f[i] ?? ''])));
}

// 'dd/mm/aaaa' o 'dd/mm/aaaa hh:mm' (hora de Bogotá) -> ISO en UTC
export function fechaEspanolAIso(texto) {
  const m = String(texto).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (!m) throw new Error('Fecha no está en formato dd/mm/aaaa: ' + texto);
  const [, d, mes, a, h = '9', min = '00'] = m;
  const ms = Date.UTC(Number(a), Number(mes) - 1, Number(d), Number(h) + 5, Number(min));
  return new Date(ms).toISOString();
}
