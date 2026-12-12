// Prueba que la revisión propia sí detecta fallas: rompe a propósito una copia en
// memoria de cada diagrama y exige que el revisor lo note. Si el revisor dejara
// pasar alguna, esta prueba falla.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { revisar } from './revisar_modelo.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const antes = readFileSync(join(raiz, 'admision_antes.bpmn'), 'utf8');

const casos = [
  {
    nombre: 'forma encima de otra',
    xml: antes.replace(/(<bpmndi:BPMNShape id="Tarea_revisar_ojo_di"[^>]*><dc:Bounds )x="\d+"/, '$1x="350"'),
    espera: /forma encima/
  },
  {
    nombre: 'elemento sin forma en BPMNDI',
    xml: antes.replace(/<bpmndi:BPMNShape id="Tarea_copiar_di".*?<\/bpmndi:BPMNShape>/, ''),
    espera: /Tarea_copiar: no tiene forma/
  },
  {
    nombre: 'rama sin rótulo',
    xml: antes.replace('name="No, o no se nota" ', ''),
    espera: /no tiene rótulo/
  },
  {
    nombre: 'nodo sin salida',
    xml: antes.replace('<bpmn:outgoing>Flujo_02</bpmn:outgoing>', ''),
    espera: /Tarea_copiar: no tiene flujo de salida/
  },
  {
    nombre: 'tarea sin verbo en infinitivo',
    xml: antes.replace('name="Copiar los datos a la hoja de Excel"', 'name="Datos a la hoja de Excel"'),
    espera: /infinitivo/
  }
];

let fallas = 0;
for (const c of casos) {
  if (c.xml === antes) { console.log(`PRUEBA MAL ARMADA: ${c.nombre} (no cambió nada)`); fallas++; continue; }
  const r = await revisar('copia rota', c.xml);
  const ok = r.errores.some(e => c.espera.test(e));
  console.log(`${ok ? 'detecta' : 'NO DETECTA'}: ${c.nombre}`);
  if (!ok) fallas++;
}
process.exit(fallas ? 1 : 0);
