// Valida cada .bpmn contra el esquema oficial BPMN 2.0 de OMG (BPMN20.xsd y los
// que importa: Semantic, BPMNDI, DC y DI). Los .xsd vienen dentro de bpmn-moddle.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { validateXML } = require('xmllint-wasm');
const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirXsd = join(dirname(require.resolve('bpmn-moddle/package.json')), 'resources', 'bpmn', 'xsd');
const leer = n => ({ fileName: n, contents: readFileSync(join(dirXsd, n), 'utf8') });

let fallas = 0;
for (const archivo of ['admision_antes.bpmn', 'admision_despues.bpmn']) {
  const r = await validateXML({
    xml: [{ fileName: archivo, contents: readFileSync(join(raiz, archivo), 'utf8') }],
    schema: [leer('BPMN20.xsd')],
    preload: ['Semantic.xsd', 'BPMNDI.xsd', 'DC.xsd', 'DI.xsd'].map(leer)
  });
  if (r.valid) console.log(`XSD OK: ${archivo} es válido contra BPMN20.xsd (OMG)`);
  else {
    fallas++;
    console.log(`XSD ERROR: ${archivo}`);
    for (const e of r.errors) console.log('  ' + (e.rawMessage || e.message));
  }
}
process.exit(fallas ? 1 : 0);
