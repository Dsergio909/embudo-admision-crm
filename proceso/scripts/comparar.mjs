// Tabla de cambios calculada a partir de los dos .bpmn (nada escrito a mano).
// Solo conteos que salen de los diagramas: el caso es ficticio y no hay tiempos
// ni costos medidos, así que aquí no hay horas, porcentajes de ahorro ni dinero.
// Salida: comparacion.json y comparacion.md
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BpmnModdle } from 'bpmn-moddle';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const moddle = new BpmnModdle();
const CARRIL_SISTEMA = 'Carril_sistema';

const DEFINICIONES = {
  tareas_personas: 'Tareas en los carriles de personas (Asesor, Coordinación): de usuario, manuales y envíos que escribe una persona.',
  tareas_usuario: 'Tareas de usuario (userTask): una persona trabaja en un programa (Excel, correo, CRM).',
  tareas_manuales: 'Tareas manuales (manualTask): una persona sin programa (la entrevista).',
  envios_personas: 'Tareas de envío (sendTask) en carriles de personas: correos escritos a mano.',
  tareas_servicio: 'Tareas de servicio (serviceTask): las hace el sistema.',
  envios_sistema: 'Tareas de envío (sendTask) en el carril Sistema: correos automáticos.',
  traspasos_carriles: 'Flujos de secuencia cuyo origen y destino están en carriles distintos.',
  decisiones_personas: 'Compuertas exclusivas que dividen el flujo, en carriles de personas.',
  decisiones_sistema: 'Compuertas exclusivas que dividen el flujo, en el carril Sistema.',
  uniones: 'Compuertas exclusivas que solo unen caminos.',
  esperas_eventos: 'Compuertas basadas en eventos (esperar lo que pase primero).',
  temporizadores: 'Eventos de temporizador (de inicio o intermedios).',
  mensajes_aspirante: 'Flujos de mensaje entre el aspirante y el instituto.',
  rutas_excepcion: 'Eventos de error de borde (ruta de excepción para lo inválido).',
  puntos_perdida: 'Fines a los que se llega desde un temporizador sin que nadie actúe antes: la solicitud se queda sin respuesta.'
};

const es = (e, t) => e.$instanceOf(t);

async function contar(archivo) {
  const { rootElement: defs } = await moddle.fromXML(readFileSync(join(raiz, archivo), 'utf8'));
  const proceso = defs.rootElements.find(e => es(e, 'bpmn:Process'));
  const colab = defs.rootElements.find(e => es(e, 'bpmn:Collaboration'));
  const carrilDe = new Map();
  for (const ls of proceso.laneSets || []) for (const l of ls.lanes || []) for (const n of l.flowNodeRef || []) carrilDe.set(n, l);
  const nodos = proceso.flowElements.filter(e => es(e, 'bpmn:FlowNode'));
  const flujos = proceso.flowElements.filter(e => es(e, 'bpmn:SequenceFlow'));
  const enSistema = n => carrilDe.get(n)?.id === CARRIL_SISTEMA;
  const tipo = t => nodos.filter(n => n.$type === t);

  const persona = nodos.filter(n => es(n, 'bpmn:Activity') && !enSistema(n));
  const divergentes = tipo('bpmn:ExclusiveGateway').filter(g => (g.outgoing || []).length > 1);
  const timers = nodos.filter(n => (n.eventDefinitions || []).some(d => es(d, 'bpmn:TimerEventDefinition')));

  // Puntos de pérdida: desde cada fin se camina hacia atrás solo por compuertas;
  // si se llega a un temporizador antes que a una actividad, ese fin es una pérdida.
  const esTimer = n => es(n, 'bpmn:IntermediateCatchEvent') && (n.eventDefinitions || []).some(d => es(d, 'bpmn:TimerEventDefinition'));
  const perdidas = tipo('bpmn:EndEvent').filter(fin => {
    const vistos = new Set(); const pila = [fin];
    while (pila.length) {
      const n = pila.pop();
      for (const f of n.incoming || []) {
        const p = f.sourceRef;
        if (vistos.has(p)) continue; vistos.add(p);
        if (esTimer(p)) return true;
        if (es(p, 'bpmn:Gateway')) pila.push(p);
      }
    }
    return false;
  });

  return {
    tareas_personas: persona.length,
    tareas_usuario: persona.filter(n => es(n, 'bpmn:UserTask')).length,
    tareas_manuales: persona.filter(n => es(n, 'bpmn:ManualTask')).length,
    envios_personas: persona.filter(n => es(n, 'bpmn:SendTask')).length,
    tareas_servicio: tipo('bpmn:ServiceTask').length,
    envios_sistema: tipo('bpmn:SendTask').filter(enSistema).length,
    traspasos_carriles: flujos.filter(f => carrilDe.get(f.sourceRef) !== carrilDe.get(f.targetRef)).length,
    decisiones_personas: divergentes.filter(g => !enSistema(g)).length,
    decisiones_sistema: divergentes.filter(enSistema).length,
    uniones: tipo('bpmn:ExclusiveGateway').filter(g => (g.outgoing || []).length === 1).length,
    esperas_eventos: tipo('bpmn:EventBasedGateway').length,
    temporizadores: timers.length,
    mensajes_aspirante: (colab.messageFlows || []).length,
    rutas_excepcion: tipo('bpmn:BoundaryEvent').filter(n => (n.eventDefinitions || []).some(d => es(d, 'bpmn:ErrorEventDefinition'))).length,
    puntos_perdida: perdidas.length,
    _detalle: {
      tareas_personas: persona.map(n => n.name),
      puntos_perdida: perdidas.map(n => n.name),
      decisiones_personas: divergentes.filter(g => !enSistema(g)).map(g => g.name),
      decisiones_sistema: divergentes.filter(enSistema).map(g => g.name)
    }
  };
}

const ETIQUETAS = {
  tareas_personas: 'Tareas hechas por personas',
  tareas_usuario: '  de ellas, de usuario',
  tareas_manuales: '  de ellas, manuales',
  envios_personas: '  de ellas, correos escritos a mano',
  tareas_servicio: 'Tareas de servicio (las hace el sistema)',
  envios_sistema: 'Correos automáticos',
  traspasos_carriles: 'Traspasos entre carriles',
  decisiones_personas: 'Compuertas de decisión en carriles de personas',
  decisiones_sistema: 'Compuertas de decisión en el carril Sistema',
  uniones: 'Compuertas que solo unen caminos',
  esperas_eventos: 'Esperas por el aspirante (compuerta de eventos)',
  temporizadores: 'Temporizadores',
  mensajes_aspirante: 'Mensajes con el aspirante',
  rutas_excepcion: 'Rutas de excepción con evento de error',
  puntos_perdida: 'Puntos donde puede perderse una solicitud'
};

const antes = await contar('admision_antes.bpmn');
const despues = await contar('admision_despues.bpmn');
const claves = Object.keys(ETIQUETAS);
const json = {
  nota: 'Conteos calculados por scripts/comparar.mjs a partir de los dos .bpmn. Caso ficticio: no hay tiempos, porcentajes ni costos medidos.',
  definiciones: DEFINICIONES,
  antes: Object.fromEntries(claves.map(k => [k, antes[k]])),
  despues: Object.fromEntries(claves.map(k => [k, despues[k]])),
  detalle: { antes: antes._detalle, despues: despues._detalle }
};
writeFileSync(join(raiz, 'comparacion.json'), JSON.stringify(json, null, 2) + '\n');

const fila = k => {
  const d = despues[k] - antes[k];
  return `| ${ETIQUETAS[k].trim().startsWith('de ellas') ? '&nbsp;&nbsp;' + ETIQUETAS[k].trim() : ETIQUETAS[k]} | ${antes[k]} | ${despues[k]} | ${d > 0 ? '+' + d : d} |`;
};
const md = [
  '# Comparación antes y después',
  '',
  'Generado por `scripts/comparar.mjs` a partir de `admision_antes.bpmn` y `admision_despues.bpmn`. No se edita a mano: se regenera con `npm test`.',
  '',
  'Solo hay conteos de los diagramas. El caso es ficticio y no hay mediciones, así que no hay tiempos, porcentajes de ahorro ni dinero.',
  '',
  '| Qué se cuenta | Antes | Después | Diferencia |',
  '|---|---:|---:|---:|',
  ...claves.map(fila),
  '',
  '## Puntos donde puede perderse una solicitud',
  '',
  `- Antes: ${antes._detalle.puntos_perdida.join('; ') || 'ninguno'}`,
  `- Después: ${despues._detalle.puntos_perdida.join('; ') || 'ninguno'}`,
  '',
  '## Tareas que siguen en manos de personas',
  '',
  `- Antes: ${antes._detalle.tareas_personas.join('; ')}`,
  `- Después: ${despues._detalle.tareas_personas.join('; ')}`,
  '',
  '## Qué cuenta cada fila',
  '',
  ...claves.map(k => `- **${ETIQUETAS[k].trim()}**: ${DEFINICIONES[k]}`),
  ''
].join('\n');
writeFileSync(join(raiz, 'comparacion.md'), md);

// La misma tabla va dentro del README, entre sus dos marcas.
const tabla = ['| Qué se cuenta | Antes | Después | Diferencia |', '|---|---:|---:|---:|', ...claves.map(fila)].join('\n');
const rutaReadme = join(raiz, 'README.md');
const readme = readFileSync(rutaReadme, 'utf8');
const marcas = /<!-- tabla:inicio -->[^]*?<!-- tabla:fin -->/;
if (!marcas.test(readme)) { console.error('README.md no tiene las marcas de la tabla'); process.exit(1); }
writeFileSync(rutaReadme, readme.replace(marcas, `<!-- tabla:inicio -->\n${tabla}\n<!-- tabla:fin -->`));
console.log('Tabla de cambios (antes -> después):');
for (const k of claves) console.log(`  ${ETIQUETAS[k].padEnd(50)} ${String(antes[k]).padStart(3)} -> ${String(despues[k]).padStart(3)}`);
