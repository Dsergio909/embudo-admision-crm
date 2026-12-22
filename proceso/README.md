# Mapa del proceso en BPMN 2.0: antes y después

El mismo proceso de admisión dibujado dos veces: como se hace a mano y como queda con la automatización de este repositorio. El instituto es ficticio y no hay datos reales.

## Qué muestra cada diagrama

**`admision_antes.bpmn`**: la solicitud del formulario llega como correo. El asesor la copia a una hoja de Excel, revisa a ojo si la persona ya estaba, pide por correo lo que falta y escribe para agendar la entrevista. Coordinación revisa los cupos en otra hoja. Los recordatorios dependen de que alguien se acuerde. Están dibujadas las fallas: el duplicado que no se nota, la solicitud incompleta que nadie vuelve a pedir y la que se olvida.

![Antes](imagenes/admision_antes.png)

**`admision_despues.bpmn`**: el carril Sistema son los flujos de n8n contra el CRM y Airtable, en el mismo orden que `scripts/construir_flujos.mjs`. Normaliza y valida; lo inválido sale por un evento de error a una cola de revisión con el motivo escrito y no entra al CRM. Califica (A, B o C) y revisa el cupo; sin cupo también va a la cola. El diagrama no muestra lo que agregué el 22-dic-2026: antes de decir «sin cupo» se descuentan los que están en «No continúa» (retirados y no admitidos), y si uno de ellos vuelve a pedir cupo, va a la cola. Busca el contacto por correo (lo crea o lo actualiza), crea el negocio en «Solicitud recibida» solo si no existía, lo refleja en Airtable (una fila por solicitud) y manda la confirmación hasta que sale una vez (queda marcada en Airtable solo después de enviarla). Si un negocio pasa más de 3 días en una etapa abierta, sale un recordatorio, máximo 2 por negocio. Aparte corren el resumen diario (8:00) y el informe de indicadores (8:30). Las personas hacen lo que pide criterio: revisar la cola, escribir el siguiente paso, entrevistar y decidir.

![Después](imagenes/admision_despues.png)

En los dos hay un pool (en BPMN, el recuadro de cada participante) para el aspirante (caja negra, se comunica por flujos de mensaje) y un pool del instituto con carriles. El antes no tiene carril Sistema porque ahí nada se hace solo. Si la imagen completa queda muy ancha, en `imagenes/` está cada diagrama partido en dos (`_parte1` y `_parte2`) y en SVG.

## Cómo abrirlo

- **bpmn.io**: entrar a demo.bpmn.io y arrastrar el archivo `.bpmn`.
- **Camunda Modeler**: File, Open File.
- **Bizagi Modeler**: con su opción para importar BPMN 2.0. No se ha probado en Bizagi (ver «Lo que todavía no»).

Los archivos usan solo el estándar BPMN 2.0 de OMG, con la parte gráfica (BPMNDI) completa y sin extensiones de ningún programa.

## Tabla de cambios

La calcula `scripts/comparar.mjs` leyendo los dos `.bpmn`; no está escrita a mano. Son conteos de los diagramas: como el caso es ficticio, no hay tiempos, porcentajes de ahorro ni costos. El detalle y qué cuenta cada fila están en `comparacion.md` y `comparacion.json`.

<!-- tabla:inicio -->
| Qué se cuenta | Antes | Después | Diferencia |
|---|---:|---:|---:|
| Tareas hechas por personas | 13 | 6 | -7 |
| &nbsp;&nbsp;de ellas, de usuario | 8 | 3 | -5 |
| &nbsp;&nbsp;de ellas, manuales | 1 | 1 | 0 |
| &nbsp;&nbsp;de ellas, correos escritos a mano | 4 | 2 | -2 |
| Tareas de servicio (las hace el sistema) | 0 | 13 | +13 |
| Correos automáticos | 0 | 3 | +3 |
| Traspasos entre carriles | 4 | 5 | +1 |
| Compuertas de decisión en carriles de personas | 4 | 0 | -4 |
| Compuertas de decisión en el carril Sistema | 0 | 5 | +5 |
| Compuertas que solo unen caminos | 3 | 4 | +1 |
| Esperas por el aspirante (compuerta de eventos) | 2 | 1 | -1 |
| Temporizadores | 2 | 3 | +1 |
| Mensajes con el aspirante | 7 | 6 | -1 |
| Rutas de excepción con evento de error | 0 | 1 | +1 |
| Puntos donde puede perderse una solicitud | 2 | 1 | -1 |
<!-- tabla:fin -->

## Cómo se validó

Desde la carpeta `proceso` (en la raíz del repo, `npm test` corre otras pruebas):

```
cd proceso
npm ci
npm test
```

`npm test` hace esto y falla si algo no pasa:

1. Comprueba que los `.bpmn` estén al día con su fuente (`fuente/modelo_antes.mjs` y `fuente/modelo_despues.mjs`).
2. `bpmnlint` con la configuración recomendada: 0 errores y 0 advertencias.
3. Valida el XML contra el esquema oficial BPMN 2.0 de OMG (`BPMN20.xsd` y los que importa).
4. Revisión propia (`scripts/revisar_modelo.mjs`): todo nodo con entrada y salida, compuertas con pregunta y ramas rotuladas, ningún elemento sin forma, ninguna forma ni rótulo encima de otro, ninguna flecha por encima de una caja y ningún cruce de flechas.
5. Rompe a propósito copias de un diagrama para comprobar que la revisión propia sí detecta cada falla.
6. Regenera la tabla de cambios.

Las imágenes salen con `npm run imagenes`: usa el visor de bpmn.io dentro de Edge o Chrome sin ventana. Si el navegador está en otra ruta, se indica en la variable `NAVEGADOR`.

## Lo que todavía no

- Se modeló con la biblioteca abierta de bpmn.io (bpmn-moddle y bpmn-js) y se validó con bpmnlint y el esquema de OMG. No se ha abierto en Bizagi Modeler ni en Camunda Modeler.
- El diagrama resume: el fallo técnico de un servicio después de los reintentos también va a la cola de revisión, pero no está dibujado como un segundo evento de error.
- El pago y el paso a «Matriculado» quedan fuera.
- El temporizador del recordatorio está dibujado después de que el asesor escribe, pero en n8n cuenta en todas las etapas abiertas (Solicitud recibida, Contactado y Pago pendiente). Si nadie ha escrito en 3 días, el recordatorio sale igual.
- En n8n el recordatorio y el resumen salen del mismo flujo de las 8:00. En el diagrama el recordatorio se dibuja dentro de la vida de cada solicitud (el temporizador) y el resumen como un proceso aparte, para que se lea mejor.
