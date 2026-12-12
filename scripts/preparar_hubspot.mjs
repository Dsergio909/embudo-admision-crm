// Prepara la cuenta de HubSpot (o el simulador): propiedades personalizadas y etapas del pipeline.
// Se puede correr varias veces: lo que ya existe no se vuelve a crear.
// Uso: node scripts/preparar_hubspot.mjs   (lee .env)
//      node scripts/preparar_hubspot.mjs --reemplazar-etapas-de-default   (solo en una cuenta nueva o en el simulador)
import { readFileSync } from 'node:fs';
import { cargarEntorno, clienteApi, pausa } from './lib/api.mjs';

cargarEntorno();
const llamar = clienteApi();
const V = '2026-09';
const BANDERA_DEFAULT = '--reemplazar-etapas-de-default';
const config = JSON.parse(readFileSync(new URL('../config/etapas.json', import.meta.url), 'utf8'));

// Máximo 5 propiedades propias en contacto y 3 en negocio (diseño para el plan gratis).
const PROPIEDADES = {
  contacts: [
    { name: 'calificacion', label: 'Calificación de admisión', type: 'enumeration', fieldType: 'select', groupName: 'contactinformation', description: 'A, B o C según las reglas de src/reglas.js', options: ['A', 'B', 'C'].map((v, i) => ({ label: v, value: v, displayOrder: i, hidden: false })) },
    { name: 'puntos_calificacion', label: 'Puntos de calificación', type: 'number', fieldType: 'number', groupName: 'contactinformation' },
    { name: 'cohorte_interes', label: 'Cohorte de interés', type: 'string', fieldType: 'text', groupName: 'contactinformation' },
    { name: 'fecha_autorizacion_datos', label: 'Fecha de autorización de datos', type: 'date', fieldType: 'date', groupName: 'contactinformation' },
    { name: 'perfil', label: 'Perfil del aspirante', type: 'string', fieldType: 'textarea', groupName: 'contactinformation' },
  ],
  deals: [
    { name: 'clave_solicitud', label: 'Clave de la solicitud', type: 'string', fieldType: 'text', groupName: 'dealinformation', hasUniqueValue: true, description: 'correo|COHORTE. Evita negocios duplicados.' },
    { name: 'recordatorios_enviados', label: 'Recordatorios enviados', type: 'number', fieldType: 'number', groupName: 'dealinformation' },
    { name: 'ultimo_recordatorio', label: 'Último recordatorio', type: 'date', fieldType: 'date', groupName: 'dealinformation' },
  ],
};

async function propiedades() {
  for (const [tipo, lista] of Object.entries(PROPIEDADES)) {
    const r = await llamar('hubspot', 'GET', '/crm/properties/' + V + '/' + tipo);
    if (r.estado !== 200) throw new Error('No pude leer las propiedades de ' + tipo + ': ' + r.estado + ' ' + JSON.stringify(r.datos));
    const existentes = new Set((r.datos.results || []).map((p) => p.name));
    for (const p of lista) {
      if (existentes.has(p.name)) { console.log('  ya existe ' + tipo + '.' + p.name); continue; }
      const c = await llamar('hubspot', 'POST', '/crm/properties/' + V + '/' + tipo, p);
      if (c.estado !== 201 && c.estado !== 200) throw new Error('No pude crear ' + tipo + '.' + p.name + ': ' + c.estado + ' ' + JSON.stringify(c.datos));
      console.log('  creada ' + tipo + '.' + p.name);
      await pausa(150);
    }
  }
}

async function pipeline() {
  const id = process.env.HUBSPOT_PIPELINE_ID || 'default';
  const r = await llamar('hubspot', 'GET', '/crm/pipelines/' + V + '/deals/' + id);
  if (r.estado !== 200) throw new Error('No encontré el pipeline ' + id + ': ' + r.estado + ' ' + JSON.stringify(r.datos));
  const actuales = new Set(r.datos.stages.map((s) => s.id));
  const faltan = config.etapas.filter((e) => !actuales.has(e.hubspot_id));
  if (!faltan.length) {
    console.log('  el pipeline ' + id + ' ya tiene las ' + config.etapas.length + ' etapas');
    return;
  }
  // El PUT reemplaza TODAS las etapas del pipeline. En una cuenta real, «default» es el pipeline de ventas:
  // no se toca salvo que se pida a propósito (cuenta nueva, solo para esta demo).
  if (id === 'default' && !process.argv.includes(BANDERA_DEFAULT)) {
    console.log('  No toqué el pipeline «default»: el PUT reemplazaría sus ' + r.datos.stages.length + ' etapas (' + r.datos.stages.map((s) => s.label).join(', ') + ').');
    console.log('  Si la cuenta es nueva y solo es para esta demo, corre: node scripts/preparar_hubspot.mjs ' + BANDERA_DEFAULT);
    console.log('  Si no, crea en HubSpot un pipeline «' + config.pipeline_nombre + '» (Configuración > Objetos > Negocios > Pipelines),');
    console.log('  pon su id en HUBSPOT_PIPELINE_ID del .env y vuelve a correr este script.');
    process.exitCode = 1;
    return;
  }
  const cuerpo = {
    label: config.pipeline_nombre,
    displayOrder: 0,
    stages: config.etapas.map((e, i) => ({ label: e.nombre, displayOrder: i, stageId: e.hubspot_id, metadata: { probability: e.probabilidad } })),
  };
  const p = await llamar('hubspot', 'PUT', '/crm/pipelines/' + V + '/deals/' + id, cuerpo);
  if (p.estado !== 200) {
    console.log('  No pude reemplazar las etapas (' + p.estado + '): ' + JSON.stringify(p.datos));
    console.log('  Plan B: en HubSpot, abre Configuración > Objetos > Negocios > Pipelines, crea las etapas a mano');
    console.log('  y copia el id interno de cada una en "hubspot_id" de config/etapas.json. Luego: npm run construir.');
    process.exitCode = 1;
    return;
  }
  const ids = p.datos.stages.map((s) => s.id);
  const distintos = config.etapas.filter((e) => !ids.includes(e.hubspot_id));
  if (distintos.length) {
    console.log('  HubSpot asignó otros ids a las etapas: ' + JSON.stringify(p.datos.stages.map((s) => [s.label, s.id])));
    console.log('  Copia esos ids en "hubspot_id" de config/etapas.json y corre npm run construir.');
    process.exitCode = 1;
    return;
  }
  console.log('  etapas del pipeline ' + id + ' listas: ' + ids.join(', '));
}

console.log('Propiedades:');
await propiedades();
console.log('Pipeline:');
await pipeline();
