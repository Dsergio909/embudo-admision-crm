// Genera las solicitudes FICTICIAS de prueba con semilla fija (siempre salen iguales).
// Salida: datos/solicitudes_ficticias.csv (60 filas) y datos/solicitudes_fallos.csv (7 filas).
// Formato español: punto y coma, fechas dd/mm/aaaa, UTF-8 con BOM.
// La columna «esperado» la decide este script según el caso que arma, con su propia tabla de
// puntos (no usa src/reglas.js): así la prueba compara dos cálculos hechos por separado.
import { writeFileSync, mkdirSync } from 'node:fs';
import { escribirCsv } from './lib/csv.mjs';

const SEMILLA = 20261212;

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const azar = mulberry32(SEMILLA);
const elegir = (lista) => lista[Math.floor(azar() * lista.length)];
function barajar(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(azar() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

const NOMBRES = ['María José', 'Laura', 'Valentina', 'Daniela', 'Andrés', 'Santiago', 'Juan David', 'Sebastián', 'Natalia', 'Paula', 'Felipe', 'Mateo', 'Sara', 'Nicolás', 'Alejandra', 'Julián', 'Óscar', 'Iván', 'Ángela', 'Mónica', 'Tomás', 'Simón', 'Lucía', 'Martín', 'Estefanía', 'Joaquín'];
const APELLIDOS = ['Peña', 'Muñoz', 'Núñez', 'Ibáñez', 'Castaño', 'Londoño', 'Ospina', 'Cárdenas', 'Quintero', 'Zuluaga', 'Patiño', 'Ordóñez', 'Garzón', 'Velásquez', 'Rincón', 'Montaño', 'Salgado', 'Acuña', 'Bermúdez', 'Galeano', 'Yepes', 'Cifuentes'];
const CIUDADES = ['Bogotá', 'Medellín', 'Cali', 'Barranquilla', 'Cartagena', 'Bucaramanga', 'Pereira', 'Manizales', 'Cúcuta', 'Ibagué', 'Santa Marta', 'Pasto'];
const COHORTES_GRANDES = ['INC-2027-01', 'ADU-2027-01', 'LOG-2027-01'];
const COHORTE_PEQUENA = 'EXP-2027-01'; // 2 cupos en config/cohortes.json
const SITUACIONES = ['empresario', 'empleado', 'estudiante', 'otro'];
const EXPERIENCIAS = ['ninguna', 'menos_1', 'de_1_a_3', 'mas_3'];

// Tabla de puntos escrita aparte (la misma que explica el README).
const PUNTOS_ORACULO = { empresario: 3, empleado: 3, estudiante: 1, otro: 0, ninguna: 0, menos_1: 1, de_1_a_3: 2, mas_3: 3, si: 2, no: 0 };
function letraEsperada(f) {
  const p = PUNTOS_ORACULO[f.situacion] + PUNTOS_ORACULO[f.experiencia] + PUNTOS_ORACULO[f.financia];
  return p >= 5 ? 'A' : p >= 3 ? 'B' : 'C';
}

const sinTildes = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ñ/gi, 'n').toLowerCase();

let consecutivo = 0;
function personaBase(cohorte) {
  const n = consecutivo++;
  const nombres = elegir(NOMBRES);
  const primero = elegir(APELLIDOS);
  let segundo = elegir(APELLIDOS);
  while (segundo === primero) segundo = elegir(APELLIDOS);
  const apellidos = primero + ' ' + segundo;
  const usuario = sinTildes(nombres.split(' ')[0]) + '.' + sinTildes(apellidos.split(' ')[0]) + '.' + String(n).padStart(2, '0');
  return {
    nombres,
    apellidos,
    correo: usuario + '@ejemplo.test',
    celular: '+57 300 000 00' + String(n).padStart(2, '0'),
    ciudad: elegir(CIUDADES),
    cohorte,
    situacion: elegir(SITUACIONES),
    experiencia: elegir(EXPERIENCIAS),
    financia: azar() < 0.3 ? 'si' : 'no',
    autoriza_datos: 'sí',
  };
}

// Variantes de escritura que una persona real mete en un formulario.
function desordenar(f) {
  const r = azar();
  const copia = { ...f };
  if (r < 0.25) copia.nombres = '  ' + f.nombres.toLowerCase() + ' ';
  else if (r < 0.45) copia.apellidos = f.apellidos.toUpperCase().replace(' ', '   ');
  const c = azar();
  const digitos = f.celular.replace(/\D/g, '').slice(2);
  if (c < 0.25) copia.celular = digitos.slice(0, 3) + ' ' + digitos.slice(3, 6) + ' ' + digitos.slice(6);
  else if (c < 0.45) copia.celular = '(' + digitos.slice(0, 3) + ') ' + digitos.slice(3, 6) + '-' + digitos.slice(6);
  else if (c < 0.6) copia.celular = '57' + digitos;
  if (azar() < 0.3) copia.ciudad = f.ciudad.toLowerCase();
  return copia;
}

function generar() {
  const casos = [];
  for (let i = 0; i < 36; i++) casos.push({ caso: 'valida', cohorte: elegir(COHORTES_GRANDES) });
  for (let i = 0; i < 5; i++) casos.push({ caso: 'cohorte_pequena', cohorte: COHORTE_PEQUENA });
  for (const defecto of ['correo_sin_dominio', 'correo_sin_arroba', 'correo_con_espacio', 'correo_doble_punto']) casos.push({ caso: defecto, cohorte: elegir(COHORTES_GRANDES) });
  for (let i = 0; i < 3; i++) casos.push({ caso: 'sin_autorizacion', cohorte: elegir(COHORTES_GRANDES) });
  for (const defecto of ['celular_corto', 'celular_fijo', 'celular_con_letras', 'celular_otro_pais']) casos.push({ caso: defecto, cohorte: elegir(COHORTES_GRANDES) });
  casos.push({ caso: 'falta_ciudad', cohorte: elegir(COHORTES_GRANDES) });
  casos.push({ caso: 'falta_nombres', cohorte: elegir(COHORTES_GRANDES) });

  const filas = [];
  let usadosPequena = 0;
  for (const c of barajar(casos)) {
    const p = personaBase(c.cohorte);
    let fila = { ...desordenar(p), caso: c.caso, esperado: '' };
    const base = p.correo.split('@')[0];
    switch (c.caso) {
      case 'valida':
        fila.esperado = 'nuevo:' + letraEsperada(p);
        fila._original = p;
        break;
      case 'cohorte_pequena':
        usadosPequena += 1;
        fila.caso = usadosPequena <= 2 ? 'valida_cohorte_pequena' : 'cohorte_sin_cupo';
        fila.esperado = usadosPequena <= 2 ? 'nuevo:' + letraEsperada(p) : 'revision:cohorte_sin_cupo';
        break;
      case 'correo_sin_dominio': fila.correo = base + '@ejemplo'; fila.esperado = 'revision:correo_invalido'; break;
      case 'correo_sin_arroba': fila.correo = base + '.ejemplo.test'; fila.esperado = 'revision:correo_invalido'; break;
      case 'correo_con_espacio': fila.correo = base.replace('.', ' ') + '@ejemplo.test'; fila.esperado = 'revision:correo_invalido'; break;
      case 'correo_doble_punto': fila.correo = base.replace('.', '..') + '@ejemplo.test'; fila.esperado = 'revision:correo_invalido'; break;
      case 'sin_autorizacion': fila.autoriza_datos = 'no'; fila.esperado = 'revision:sin_autorizacion'; break;
      case 'celular_corto': fila.celular = '300 000 00'; fila.esperado = 'revision:celular_invalido'; break;
      case 'celular_fijo': fila.celular = '601 000 00' + p.celular.slice(-2); fila.esperado = 'revision:celular_invalido'; break;
      case 'celular_con_letras': fila.celular = '+57 300 000 00AB'; fila.esperado = 'revision:celular_invalido'; break;
      case 'celular_otro_pais': fila.celular = '+1 300 000 00' + p.celular.slice(-2); fila.esperado = 'revision:celular_invalido'; break;
      case 'falta_ciudad': fila.ciudad = '   '; fila.esperado = 'revision:falta_ciudad'; break;
      case 'falta_nombres': fila.nombres = ''; fila.esperado = 'revision:falta_nombres'; break;
      default: throw new Error('caso desconocido ' + c.caso);
    }
    filas.push(fila);
  }

  // 6 duplicadas: el mismo correo de una fila válida anterior, con mayúsculas o espacios.
  const variantesCorreo = [
    (c) => c.toUpperCase(),
    (c) => '  ' + c + '  ',
    (c) => c.charAt(0).toUpperCase() + c.slice(1),
    (c) => ' ' + c.replace('@ejemplo.test', '@EJEMPLO.TEST'),
    (c) => c.replace(/^(\w)/, (l) => l.toUpperCase()) + ' ',
    (c) => c.toUpperCase() + ' ',
  ];
  const candidatas = filas.map((f, i) => ({ f, i })).filter(({ f }) => f.caso === 'valida');
  const elegidas = barajar(candidatas).slice(0, 6).sort((a, b) => b.i - a.i);
  elegidas.forEach(({ f, i }, k) => {
    const destino = Math.min(filas.length, i + 3 + Math.floor(azar() * 10));
    const dup = { ...desordenar(f._original), correo: variantesCorreo[k](f._original.correo), caso: 'duplicada', esperado: 'duplicado' };
    filas.splice(destino, 0, dup);
  });

  // Fechas de solicitud entre el 1 de diciembre de 2026 y el 4 de enero de 2027, en orden.
  const inicio = Date.UTC(2026, 11, 1);
  const pasos = filas.length;
  filas.forEach((f, i) => {
    const dia = new Date(inicio + Math.floor((i * 34) / pasos) * 86400000);
    const hora = 7 + Math.floor(azar() * 14);
    const minuto = Math.floor(azar() * 60);
    f.fecha = String(dia.getUTCDate()).padStart(2, '0') + '/' + String(dia.getUTCMonth() + 1).padStart(2, '0') + '/' + dia.getUTCFullYear() + ' ' + String(hora).padStart(2, '0') + ':' + String(minuto).padStart(2, '0');
    f.id = 'S' + String(i + 1).padStart(3, '0');
    f.ficticio = 'sí';
  });
  return filas;
}

function generarFallos() {
  const filas = [];
  // 5 con fallos pasajeros, 1 con un fallo que no se arregla solo y 1 que llega dos veces a la vez.
  const casos = ['fallo_pasajero', 'fallo_pasajero', 'fallo_pasajero', 'fallo_pasajero', 'fallo_pasajero', 'fallo_persistente', 'envio_simultaneo'];
  casos.forEach((caso, i) => {
    const p = personaBase(elegir(COHORTES_GRANDES));
    filas.push({
      ...p,
      id: 'F' + String(i + 1).padStart(3, '0'),
      fecha: '05/01/2027 ' + String(9 + i).padStart(2, '0') + ':00',
      caso,
      // El persistente primero queda en revisión y, cuando el servicio vuelve, entra normal.
      esperado: caso === 'fallo_persistente' ? 'revision:error_tecnico>nuevo:' + letraEsperada(p) : 'nuevo:' + letraEsperada(p),
      ficticio: 'sí',
    });
  });
  return filas;
}

const COLUMNAS = ['id', 'fecha', 'nombres', 'apellidos', 'correo', 'celular', 'ciudad', 'cohorte', 'situacion', 'experiencia', 'financia', 'autoriza_datos', 'caso', 'esperado', 'ficticio'];

mkdirSync('datos', { recursive: true });
const filas = generar();
if (filas.length !== 60) throw new Error('Se esperaban 60 filas y salieron ' + filas.length);
writeFileSync('datos/solicitudes_ficticias.csv', escribirCsv(COLUMNAS, filas), 'utf8');
writeFileSync('datos/solicitudes_fallos.csv', escribirCsv(COLUMNAS, generarFallos()), 'utf8');
const conteo = {};
for (const f of filas) conteo[f.esperado.split(':')[0]] = (conteo[f.esperado.split(':')[0]] || 0) + 1;
console.log('datos/solicitudes_ficticias.csv: ' + filas.length + ' filas', conteo);
console.log('datos/solicitudes_fallos.csv: 7 filas');
