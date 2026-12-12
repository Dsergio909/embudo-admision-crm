// Convierte un modelo escrito en JS (fuente/modelo_*.mjs) en un archivo BPMN 2.0
// con su parte gráfica (BPMNDI). Sin extensiones de ningún proveedor: solo los
// espacios de nombres del estándar (MODEL, BPMNDI, DC, DI y XSI).

export const TAM = {
  tarea: { w: 130, h: 80 },
  evento: { w: 36, h: 36 },
  compuerta: { w: 50, h: 50 }
};

const TAREAS = new Set(['userTask', 'manualTask', 'serviceTask', 'sendTask', 'receiveTask', 'task']);
const EVENTOS = new Set(['startEvent', 'endEvent', 'intermediateCatchEvent', 'intermediateThrowEvent', 'boundaryEvent']);
const COMPUERTAS = new Set(['exclusiveGateway', 'eventBasedGateway', 'parallelGateway']);

// Rejilla
const COLW = 165;          // distancia entre columnas
const X_COL0 = 170;        // centro x de la columna 0
const POOL_X = 40;
const ROTULO = 30;         // franja del nombre de pool y de carril
const ASP_Y = 40;          // pool del aspirante (caja negra)
const ASP_H = 70;
const HUECO = 100;         // espacio entre pools (ahí van los rótulos de los mensajes)

// Medida aproximada del texto (Arial 11 px, el de las etiquetas externas de bpmn-js)
export function anchoTexto(t) {
  let w = 0;
  for (const c of t) {
    if ('mwMW'.includes(c)) w += 9;
    else if (/[A-ZÁÉÍÓÚÑ¿]/.test(c)) w += 7.4;
    else if ('il.,;:\'|!()[]'.includes(c)) w += 3;
    else if ('frtj'.includes(c)) w += 4;
    else if (c === ' ') w += 3.1;
    else w += 6.1;
  }
  return w;
}

export function partirTexto(texto, maximo = 90) {
  const palabras = texto.split(/\s+/);
  const lineas = [];
  let actual = '';
  for (const p of palabras) {
    const prueba = actual ? actual + ' ' + p : p;
    if (anchoTexto(prueba) <= maximo || !actual) actual = prueba;
    else { lineas.push(actual); actual = p; }
  }
  if (actual) lineas.push(actual);
  return lineas;
}

function cajaEtiqueta(texto, maximo = 90) {
  const lineas = partirTexto(texto, maximo);
  const w = Math.ceil(Math.max(...lineas.map(anchoTexto)) * 1.08) + 8;
  return { w, h: lineas.length * 14 + 2 };
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function tamDe(tipo) {
  if (TAREAS.has(tipo)) return TAM.tarea;
  if (EVENTOS.has(tipo)) return TAM.evento;
  if (COMPUERTAS.has(tipo)) return TAM.compuerta;
  throw new Error('Tipo sin tamaño: ' + tipo);
}

export function construir(modelo) {
  // 1) Geometría de pools y carriles
  const nCols = Math.max(...modelo.nodos.map(n => n.col ?? 0)) + 1;
  const poolW = ROTULO * 2 + (X_COL0 - POOL_X - ROTULO * 2) + (nCols - 1) * COLW + 110;
  const pools = {};
  pools.aspirante = { x: POOL_X, y: ASP_Y, w: poolW, h: ASP_H };
  let y = ASP_Y + ASP_H + HUECO;
  const carriles = {};
  for (const c of modelo.carriles) {
    carriles[c.id] = { ...c, x: POOL_X + ROTULO, y, w: poolW - ROTULO, h: c.alto };
    y += c.alto;
  }
  pools.instituto = { x: POOL_X, y: ASP_Y + ASP_H + HUECO, w: poolW, h: y - (ASP_Y + ASP_H + HUECO) };

  const yEn = (carril, fila) => {
    const c = carriles[carril];
    if (!c) throw new Error('Carril desconocido: ' + carril);
    const off = typeof fila === 'number' ? fila : c.filas[fila];
    if (off === undefined) throw new Error(`Fila ${fila} no existe en ${carril}`);
    return c.y + off;
  };

  // 2) Geometría de nodos
  const geo = {};
  for (const n of modelo.nodos) {
    if (n.tipo === 'boundaryEvent') continue;
    const t = tamDe(n.tipo);
    const cx = X_COL0 + n.col * COLW + (n.dx || 0);
    const cy = yEn(n.carril, n.fila ?? 'r0');
    geo[n.id] = { x: cx - t.w / 2, y: cy - t.h / 2, w: t.w, h: t.h, cx, cy };
  }
  for (const n of modelo.nodos.filter(n => n.tipo === 'boundaryEvent')) {
    const h = geo[n.adjunto];
    const t = TAM.evento;
    const cx = h.cx + (n.dx || 0);
    const cy = h.y + h.h;
    geo[n.id] = { x: cx - t.w / 2, y: cy - t.h / 2, w: t.w, h: t.h, cx, cy };
  }
  const nodoPorId = Object.fromEntries(modelo.nodos.map(n => [n.id, n]));

  // Etiquetas de nodos (eventos debajo, compuertas encima)
  for (const n of modelo.nodos) {
    const g = geo[n.id];
    if (EVENTOS.has(n.tipo)) {
      const c = cajaEtiqueta(n.nombre);
      const lx = n.etiqueta?.lado === 'derecha' ? g.x + g.w + 4 : g.cx - c.w / 2;
      const ly = n.etiqueta?.lado === 'derecha' ? g.y + g.h - 4 : g.y + g.h + 6;
      g.etiqueta = { x: Math.round(lx), y: Math.round(ly), w: c.w, h: c.h };
    } else if (COMPUERTAS.has(n.tipo) && n.nombre) {
      const c = cajaEtiqueta(n.nombre, 110);
      g.etiqueta = { x: Math.round(g.cx - c.w / 2), y: Math.round(g.y - 6 - c.h), w: c.w, h: c.h };
    }
  }

  // 3) Rutas de los flujos de secuencia
  const borde = (id, lado, d = 0) => {
    const g = geo[id];
    switch (lado) {
      case 'der': return [g.x + g.w, g.cy + d];
      case 'izq': return [g.x, g.cy + d];
      case 'arr': return [g.cx + d, g.y];
      case 'aba': return [g.cx + d, g.y + g.h];
    }
    throw new Error('lado ' + lado);
  };
  const flujos = modelo.flujos.map((f, i) => ({ id: f.id || `Flujo_${String(i + 1).padStart(2, '0')}`, ...f }));
  for (const f of flujos) {
    const s = geo[f.de], t = geo[f.a];
    if (!s || !t) throw new Error(`Flujo con nodo desconocido: ${f.de} -> ${f.a}`);
    const r = f.ruta || 'h';
    let pts;
    if (r === 'h') {
      if (Math.abs(s.cy - t.cy) > 0.5) throw new Error(`Ruta h no recta: ${f.de} -> ${f.a}`);
      pts = [borde(f.de, 'der'), borde(f.a, 'izq')];
    } else if (r === 'vh') {
      const sal = t.cy > s.cy ? 'aba' : 'arr';
      const p0 = borde(f.de, sal);
      pts = [p0, [p0[0], t.cy], borde(f.a, 'izq')];
    } else if (r === 'hv') {
      const ent = t.cy > s.cy ? 'arr' : 'aba';
      const p0 = borde(f.de, 'der');
      const pe = borde(f.a, ent);
      pts = [p0, [pe[0], p0[1]], pe];
    } else if (r === 'v') {
      if (Math.abs(s.cx - t.cx) > 0.5) throw new Error(`Ruta v no recta: ${f.de} -> ${f.a}`);
      pts = t.cy > s.cy ? [borde(f.de, 'aba'), borde(f.a, 'arr')] : [borde(f.de, 'arr'), borde(f.a, 'aba')];
    } else if (r.canal !== undefined) {
      const yc = yEn(r.carril, r.canal);
      const p0 = borde(f.de, r.salida, r.dxs || 0);
      if (r.entrada === 'izq' && Math.abs(yc - t.cy) < 0.5) {
        pts = [p0, [p0[0], yc], borde(f.a, 'izq')];
      } else if (r.entrada === 'izq') {
        // baja/sube al canal, corre y entra por la izquierda a la altura del destino
        const xm = t.x - (r.antes || 30);
        pts = [p0, [p0[0], yc], [xm, yc], [xm, t.cy], borde(f.a, 'izq')];
      } else {
        const pe = borde(f.a, r.entrada, r.dxt || 0);
        pts = [p0, [p0[0], yc], [pe[0], yc], pe];
      }
    } else if (r.puntos) {
      pts = r.puntos;
    } else throw new Error('Ruta desconocida');
    f.puntos = pts.map(([x, y]) => [Math.round(x), Math.round(y)]);
    if (f.nombre) {
      const c = cajaEtiqueta(f.nombre, 90);
      const [x0, y0] = f.puntos[0], [x1, y1] = f.puntos[1];
      let lx, ly;
      if (y1 === y0) { lx = x0 + 14; ly = y0 - 4 - c.h; }       // sale horizontal: encima, después de la marca
      else if (y1 > y0) { lx = x0 + 6; ly = y0 + 14; }           // baja: a la derecha, después de la marca
      else { lx = x0 + 6; ly = y0 - 4 - c.h; }                    // sube: a la derecha
      if (f.etiqueta) { lx += f.etiqueta.dx || 0; ly += f.etiqueta.dy || 0; }
      f.caja = { x: Math.round(lx), y: Math.round(ly), w: c.w, h: c.h };
    }
  }

  // 4) Flujos de mensaje (verticales entre el pool del aspirante y el nodo)
  const aspAbajo = pools.aspirante.y + pools.aspirante.h;
  const mensajesFlujo = (modelo.flujosMensaje || []).map(m => {
    const nodo = m.de === 'aspirante' ? m.a : m.de;
    const g = geo[nodo];
    const x = Math.round(g.cx + (m.dx || 0));
    const yNodo = g.y;
    const pts = m.de === 'aspirante' ? [[x, aspAbajo], [x, yNodo]] : [[x, yNodo], [x, aspAbajo]];
    const nombre = m.nombre;
    const c = cajaEtiqueta(nombre, 130);
    const caja = { x: x + 6, y: aspAbajo + 10, w: c.w, h: c.h };
    return { ...m, puntos: pts, caja };
  });

  // 5) XML
  const pid = modelo.idProceso;
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push('<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"' +
    ` id="Definiciones_${modelo.clave}" targetNamespace="https://ejemplo.test/bpmn/admision" exporter="fuente/construir_bpmn.mjs (bpmn-moddle para validar)" exporterVersion="1.0">`);
  for (const m of modelo.mensajes || []) out.push(`  <bpmn:message id="${m.id}" name="${esc(m.nombre)}" />`);
  for (const e of modelo.errores || []) out.push(`  <bpmn:error id="${e.id}" name="${esc(e.nombre)}" errorCode="${esc(e.codigo)}" />`);

  out.push(`  <bpmn:collaboration id="Colaboracion_${modelo.clave}">`);
  if (modelo.documentacion) out.push(`    <bpmn:documentation>${esc(modelo.documentacion)}</bpmn:documentation>`);
  out.push(`    <bpmn:participant id="Participante_aspirante" name="${esc(modelo.nombreAspirante)}" />`);
  out.push(`    <bpmn:participant id="Participante_instituto" name="${esc(modelo.nombrePool)}" processRef="${pid}" />`);
  for (const m of mensajesFlujo) {
    const src = m.de === 'aspirante' ? 'Participante_aspirante' : m.de;
    const tgt = m.a === 'aspirante' ? 'Participante_aspirante' : m.a;
    out.push(`    <bpmn:messageFlow id="${m.id}" name="${esc(m.nombre)}" sourceRef="${src}" targetRef="${tgt}" />`);
  }
  out.push('  </bpmn:collaboration>');

  out.push(`  <bpmn:process id="${pid}" name="${esc(modelo.nombreProceso)}" isExecutable="false">`);
  out.push(`    <bpmn:laneSet id="Carriles_${modelo.clave}">`);
  for (const c of modelo.carriles) {
    out.push(`      <bpmn:lane id="${c.id}" name="${esc(c.nombre)}">`);
    for (const n of modelo.nodos.filter(n => n.carril === c.id || (n.tipo === 'boundaryEvent' && nodoPorId[n.adjunto].carril === c.id))) {
      out.push(`        <bpmn:flowNodeRef>${n.id}</bpmn:flowNodeRef>`);
    }
    out.push('      </bpmn:lane>');
  }
  out.push('    </bpmn:laneSet>');

  const entradas = id => flujos.filter(f => f.a === id).map(f => f.id);
  const salidas = id => flujos.filter(f => f.de === id).map(f => f.id);
  for (const n of modelo.nodos) {
    const attrs = [`id="${n.id}"`, `name="${esc(n.nombre)}"`];
    if (n.tipo === 'boundaryEvent') attrs.push(`attachedToRef="${n.adjunto}"`, 'cancelActivity="true"');
    if (n.tipo === 'sendTask' || n.tipo === 'receiveTask') attrs.push(`messageRef="${n.mensaje}"`);
    const porDefecto = flujos.find(f => f.de === n.id && f.defecto);
    if (porDefecto) attrs.push(`default="${porDefecto.id}"`);
    out.push(`    <bpmn:${n.tipo} ${attrs.join(' ')}>`);
    if (n.doc) out.push(`      <bpmn:documentation>${esc(n.doc)}</bpmn:documentation>`);
    for (const e of entradas(n.id)) out.push(`      <bpmn:incoming>${e}</bpmn:incoming>`);
    for (const s of salidas(n.id)) out.push(`      <bpmn:outgoing>${s}</bpmn:outgoing>`);
    if (n.evento === 'message') out.push(`      <bpmn:messageEventDefinition id="Def_${n.id}" messageRef="${n.mensaje}" />`);
    if (n.evento === 'timer') {
      if (n.ciclo) out.push(`      <bpmn:timerEventDefinition id="Def_${n.id}"><bpmn:timeCycle xsi:type="bpmn:tFormalExpression">${esc(n.ciclo)}</bpmn:timeCycle></bpmn:timerEventDefinition>`);
      else out.push(`      <bpmn:timerEventDefinition id="Def_${n.id}" />`);
    }
    if (n.evento === 'error') out.push(`      <bpmn:errorEventDefinition id="Def_${n.id}" errorRef="${n.error}" />`);
    out.push(`    </bpmn:${n.tipo}>`);
  }
  for (const f of flujos) {
    const attrs = [`id="${f.id}"`];
    if (f.nombre) attrs.push(`name="${esc(f.nombre)}"`);
    attrs.push(`sourceRef="${f.de}"`, `targetRef="${f.a}"`);
    if (f.condicion) {
      out.push(`    <bpmn:sequenceFlow ${attrs.join(' ')}>`);
      out.push(`      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${esc(f.condicion)}</bpmn:conditionExpression>`);
      out.push('    </bpmn:sequenceFlow>');
    } else out.push(`    <bpmn:sequenceFlow ${attrs.join(' ')} />`);
  }
  out.push('  </bpmn:process>');

  // BPMNDI
  const b = (o) => `<dc:Bounds x="${Math.round(o.x)}" y="${Math.round(o.y)}" width="${Math.round(o.w)}" height="${Math.round(o.h)}" />`;
  out.push(`  <bpmndi:BPMNDiagram id="Diagrama_${modelo.clave}" name="${esc(modelo.nombreProceso)}">`);
  out.push(`    <bpmndi:BPMNPlane id="Plano_${modelo.clave}" bpmnElement="Colaboracion_${modelo.clave}">`);
  out.push(`      <bpmndi:BPMNShape id="Participante_aspirante_di" bpmnElement="Participante_aspirante" isHorizontal="true">${b(pools.aspirante)}</bpmndi:BPMNShape>`);
  out.push(`      <bpmndi:BPMNShape id="Participante_instituto_di" bpmnElement="Participante_instituto" isHorizontal="true">${b(pools.instituto)}</bpmndi:BPMNShape>`);
  for (const c of modelo.carriles) out.push(`      <bpmndi:BPMNShape id="${c.id}_di" bpmnElement="${c.id}" isHorizontal="true">${b(carriles[c.id])}</bpmndi:BPMNShape>`);
  for (const n of modelo.nodos) {
    const g = geo[n.id];
    const extra = n.tipo === 'exclusiveGateway' ? ' isMarkerVisible="true"' : '';
    const lab = g.etiqueta ? `<bpmndi:BPMNLabel>${b(g.etiqueta)}</bpmndi:BPMNLabel>` : '';
    out.push(`      <bpmndi:BPMNShape id="${n.id}_di" bpmnElement="${n.id}"${extra}>${b(g)}${lab}</bpmndi:BPMNShape>`);
  }
  for (const f of flujos) {
    const wps = f.puntos.map(([x, y]) => `<di:waypoint x="${x}" y="${y}" />`).join('');
    const lab = f.caja ? `<bpmndi:BPMNLabel>${b(f.caja)}</bpmndi:BPMNLabel>` : '';
    out.push(`      <bpmndi:BPMNEdge id="${f.id}_di" bpmnElement="${f.id}">${wps}${lab}</bpmndi:BPMNEdge>`);
  }
  for (const m of mensajesFlujo) {
    const wps = m.puntos.map(([x, y]) => `<di:waypoint x="${x}" y="${y}" />`).join('');
    out.push(`      <bpmndi:BPMNEdge id="${m.id}_di" bpmnElement="${m.id}">${wps}<bpmndi:BPMNLabel>${b(m.caja)}</bpmndi:BPMNLabel></bpmndi:BPMNEdge>`);
  }
  out.push('    </bpmndi:BPMNPlane>');
  out.push('  </bpmndi:BPMNDiagram>');
  out.push('</bpmn:definitions>');
  return out.join('\n') + '\n';
}
