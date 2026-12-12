// Escribe admision_antes.bpmn y admision_despues.bpmn a partir de los modelos.
// Con --comprobar no escribe: falla si los .bpmn guardados no coinciden con los modelos.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { construir } from './construir_bpmn.mjs';
import antes from './modelo_antes.mjs';
import despues from './modelo_despues.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const comprobar = process.argv.includes('--comprobar');
let mal = 0;
for (const [archivo, modelo] of [['admision_antes.bpmn', antes], ['admision_despues.bpmn', despues]]) {
  const xml = construir(modelo);
  const ruta = join(raiz, archivo);
  if (comprobar) {
    const actual = existsSync(ruta) ? readFileSync(ruta, 'utf8').replace(/\r\n/g, '\n') : '';
    if (actual !== xml) { console.log(`DESACTUALIZADO: ${archivo} no coincide con su modelo (corre npm run construir)`); mal++; }
    else console.log(`al día: ${archivo}`);
  } else {
    writeFileSync(ruta, xml, 'utf8');
    console.log(`escrito: ${archivo}`);
  }
}
process.exit(mal ? 1 : 0);
