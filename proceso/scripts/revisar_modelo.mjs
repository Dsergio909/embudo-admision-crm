// Revisión propia de los dos .bpmn (además de bpmnlint). Lee los archivos con
// bpmn-moddle, no con el código que los generó, y comprueba:
//  1. todo nodo tiene entrada y salida (salvo inicios sin entrada y fines sin salida)
//  2. toda compuerta divergente tiene pregunta y ramas rotuladas
//  3. ningún elemento sin forma en BPMNDI
//  4. ninguna forma ni rótulo encima de otro
//  5. ninguna flecha pasa por encima de una forma o de un rótulo ajeno, y ninguna flecha cruza otra
//  6. cada nodo está en un solo carril y dentro de su franja
//  7. tareas con verbo en infinitivo; eventos y tareas con nombre
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BpmnModdle } from 'bpmn-moddle';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const moddle = new BpmnModdle();

const esTipo = (e, t) => e.$instanceOf(t);
const rect = b => ({ x: b.x, y: b.y, w: b.width, h: b.height });
const seCruzanRect = (a, b, m = 0) =>
  a.x + m < b.x + b.w && b.x + m < a.x + a.w && a.y + m < b.y + b.h && b.y + m < a.y + a.h;

function segmentoTocaRect([x1, y1], [x2, y2], r, m = 2) {
  // segmentos ortogonales u oblicuos: muestreo fino, suficiente para la rejilla usada
  const R = { x: r.x + m, y: r.y + m, w: r.w - 2 * m, h: r.h - 2 * m };
  const n = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 2));
  for (let i = 0; i <= n; i++) {
    const x = x1 + (x2 - x1) * i / n, y = y1 + (y2 - y1) * i / n;
    if (x > R.x && x < R.x + R.w && y > R.y && y < R.y + R.h) return true;
  }
  return false;
}

function cruce(a1, a2, b1, b2) {
  // cruce propio (en el interior de ambos segmentos) o tramo compartido
  const d = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = d(b1, b2, a1), d2 = d(b1, b2, a2), d3 = d(a1, a2, b1), d4 = d(a1, a2, b2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 'cruce';
  if (d1 === 0 && d2 === 0) {
    // colineales: ¿se solapan en más de un punto?
    const eje = a1[0] === a2[0] ? 1 : 0;
    const [amin, amax] = [Math.min(a1[eje], a2[eje]), Math.max(a1[eje], a2[eje])];
    const [bmin, bmax] = [Math.min(b1[eje], b2[eje]), Math.max(b1[eje], b2[eje])];
    if (Math.min(amax, bmax) - Math.max(amin, bmin) > 1) return 'tramo compartido';
  }
  return null;
}

export async function revisar(archivo, xmlDado) {
  const xml = xmlDado ?? readFileSync(join(raiz, archivo), 'utf8');
  const { rootElement: defs, warnings } = await moddle.fromXML(xml);
  const errores = [];
  const err = m => errores.push(m);
  for (const w of warnings) err('lectura: ' + w.message);

  const colab = defs.rootElements.find(e => esTipo(e, 'bpmn:Collaboration'));
  const procesos = defs.rootElements.filter(e => esTipo(e, 'bpmn:Process'));
  const di = new Map();
  for (const d of defs.diagrams) for (const pe of d.plane.planeElement) di.set(pe.bpmnElement, pe);

  const nodos = [], flujos = [];
  for (const p of procesos) for (const fe of p.flowElements || []) {
    if (esTipo(fe, 'bpmn:SequenceFlow')) flujos.push(fe); else if (esTipo(fe, 'bpmn:FlowNode')) nodos.push(fe);
  }
  const carriles = procesos.flatMap(p => (p.laneSets || []).flatMap(ls => ls.lanes || []));
  const participantes = colab ? colab.participants : [];
  const mensajes = colab ? (colab.messageFlows || []) : [];

  // 1. entradas y salidas
  for (const n of nodos) {
    const ent = (n.incoming || []).length, sal = (n.outgoing || []).length;
    const inicio = esTipo(n, 'bpmn:StartEvent') || esTipo(n, 'bpmn:BoundaryEvent');
    const fin = esTipo(n, 'bpmn:EndEvent');
    if (!inicio && ent === 0) err(`${n.id}: no tiene flujo de entrada`);
    if (!fin && sal === 0) err(`${n.id}: no tiene flujo de salida`);
    if (inicio && ent > 0) err(`${n.id}: un inicio no debe tener entrada`);
    if (fin && sal > 0) err(`${n.id}: un fin no debe tener salida`);
  }
  // 2. compuertas divergentes
  for (const g of nodos.filter(n => esTipo(n, 'bpmn:Gateway'))) {
    const sal = g.outgoing || [];
    if (sal.length > 1 && esTipo(g, 'bpmn:ExclusiveGateway')) {
      if (!(g.name || '').trim().endsWith('?')) err(`${g.id}: compuerta divergente sin pregunta`);
      for (const f of sal) if (!(f.name || '').trim()) err(`${g.id}: la rama ${f.id} no tiene rótulo`);
    }
    if (sal.length > 1 && (g.incoming || []).length > 1) err(`${g.id}: une y divide a la vez`);
  }
  // 3. formas en BPMNDI
  for (const e of [...nodos, ...flujos, ...carriles, ...participantes, ...mensajes]) {
    if (!di.has(e)) err(`${e.id}: no tiene forma en BPMNDI`);
  }
  // 4. formas y rótulos encimados
  const formas = nodos.filter(n => di.has(n)).map(n => ({ id: n.id, el: n, r: rect(di.get(n).bounds) }));
  for (let i = 0; i < formas.length; i++) for (let j = i + 1; j < formas.length; j++) {
    const a = formas[i], b = formas[j];
    if (a.el.attachedToRef === b.el || b.el.attachedToRef === a.el) continue;
    if (seCruzanRect(a.r, b.r, -10)) err(`forma encima o pegada: ${a.id} y ${b.id}`);
  }
  const rotulos = [];
  for (const [el, d] of di) if (d.label && d.label.bounds) rotulos.push({ id: el.id, el, r: rect(d.label.bounds) });
  for (let i = 0; i < rotulos.length; i++) {
    for (let j = i + 1; j < rotulos.length; j++) {
      if (seCruzanRect(rotulos[i].r, rotulos[j].r, -2)) err(`rótulos encimados: ${rotulos[i].id} y ${rotulos[j].id}`);
    }
    for (const f of formas) if (f.el !== rotulos[i].el && seCruzanRect(rotulos[i].r, f.r, -2)) err(`rótulo de ${rotulos[i].id} encima de ${f.id}`);
  }
  const pools = participantes.filter(p => di.has(p)).map(p => ({ id: p.id, r: rect(di.get(p).bounds) }));
  for (let i = 0; i < pools.length; i++) for (let j = i + 1; j < pools.length; j++) {
    if (seCruzanRect(pools[i].r, pools[j].r)) err(`pools encimados: ${pools[i].id} y ${pools[j].id}`);
  }
  // rótulos dentro del lienzo de su pool o en el hueco entre pools (no fuera del dibujo)
  const minX = Math.min(...pools.map(p => p.r.x)), maxX = Math.max(...pools.map(p => p.r.x + p.r.w));
  for (const r of rotulos) if (r.r.x < minX || r.r.x + r.r.w > maxX) err(`rótulo de ${r.id} se sale del dibujo`);

  // 5. flechas sobre formas, sobre rótulos y cruces
  const aristas = [...flujos, ...mensajes].filter(f => di.has(f)).map(f => ({
    f, pts: di.get(f).waypoint.map(w => [w.x, w.y])
  }));
  for (const { f, pts } of aristas) {
    const extremos = new Set([f.sourceRef, f.targetRef]);
    if (f.sourceRef && f.sourceRef.attachedToRef) extremos.add(f.sourceRef.attachedToRef);
    for (let k = 0; k < pts.length - 1; k++) {
      for (const s of formas) {
        if (extremos.has(s.el)) continue;
        if (segmentoTocaRect(pts[k], pts[k + 1], s.r)) err(`flecha ${f.id} pasa por encima de ${s.id}`);
      }
      for (const r of rotulos) {
        if (r.el === f) continue;
        if (segmentoTocaRect(pts[k], pts[k + 1], r.r, 0)) err(`flecha ${f.id} pasa por encima del rótulo de ${r.id}`);
      }
    }
  }
  let cruces = 0;
  for (let i = 0; i < aristas.length; i++) for (let j = i + 1; j < aristas.length; j++) {
    const A = aristas[i], B = aristas[j];
    for (let a = 0; a < A.pts.length - 1; a++) for (let b = 0; b < B.pts.length - 1; b++) {
      const c = cruce(A.pts[a], A.pts[a + 1], B.pts[b], B.pts[b + 1]);
      if (c) { cruces++; err(`${c} entre ${A.f.id} y ${B.f.id}`); }
    }
  }
  // 6. carriles
  for (const n of nodos) {
    const en = carriles.filter(l => (l.flowNodeRef || []).includes(n));
    if (en.length !== 1) { err(`${n.id}: está en ${en.length} carriles`); continue; }
    const rl = rect(di.get(en[0]).bounds), rn = di.has(n) ? rect(di.get(n).bounds) : null;
    if (rn && !esTipo(n, 'bpmn:BoundaryEvent') &&
      !(rn.x >= rl.x && rn.y >= rl.y && rn.x + rn.w <= rl.x + rl.w && rn.y + rn.h <= rl.y + rl.h)) {
      err(`${n.id}: su forma se sale del carril ${en[0].id}`);
    }
  }
  // 7. nombres
  for (const n of nodos) {
    if (esTipo(n, 'bpmn:Activity')) {
      const v = (n.name || '').trim().split(/\s+/)[0].toLowerCase();
      if (!/(ar|er|ir)$/.test(v)) err(`${n.id}: la tarea no empieza con verbo en infinitivo («${n.name}»)`);
    }
    if ((esTipo(n, 'bpmn:Activity') || esTipo(n, 'bpmn:Event')) && !(n.name || '').trim()) err(`${n.id}: sin nombre`);
  }
  return { archivo, errores, cruces, nodos: nodos.length, flujos: flujos.length, mensajes: mensajes.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let total = 0;
  for (const a of ['admision_antes.bpmn', 'admision_despues.bpmn']) {
    const r = await revisar(a);
    total += r.errores.length;
    console.log(`Revisión propia ${a}: ${r.nodos} nodos, ${r.flujos} flujos de secuencia, ${r.mensajes} flujos de mensaje, ${r.errores.length} problemas`);
    for (const e of r.errores) console.log('  - ' + e);
  }
  process.exit(total ? 1 : 0);
}
