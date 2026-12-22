# Embudo de admisión con CRM

![Pruebas](https://github.com/Dsergio909/embudo-admision-crm/actions/workflows/pruebas.yml/badge.svg)

**Demostración con datos ficticios.** El Instituto Alcaraván no existe y todas las personas, correos y celulares son inventados.

Armé el proceso de admisión de un instituto de cursos cortos: una persona llena la ficha, la solicitud entra sola al CRM y a una base de datos y le llega un correo. Lo que no puede entrar queda en una cola, con su motivo, para que alguien lo revise. Lo hice con **n8n** (automatización), **HubSpot** (CRM), **Airtable** (base de datos) y **Node**. Todo corre en tu computador contra un simulador de HubSpot y Airtable, sin cuentas.

> **En 30 segundos:** mandé 60 solicitudes ficticias al mismo webhook que usa el formulario y las 60 terminaron donde debían: 38 entraron al CRM, 16 quedaron en revisión con su motivo y 6 duplicadas no crearon nada nuevo. Las mandé todas otra vez y no se duplicó ningún contacto, negocio ni correo; la cola de revisión sí pasó de 16 a 19 filas, porque las 3 sin autorización se guardan sin datos y no hay cómo saber que son las mismas. Con 8 fallos de las API metidos a propósito no se perdió ninguna. Y cada cifra del informe la recalculo aparte: 46 de 46 dan igual.
>
> Eso fue contra el simulador. El 14-dic-2026 también corrió contra **cuentas reales de HubSpot y Airtable** con 12 solicitudes ficticias: 7 entraron al CRM, 4 quedaron en revisión y 1 era repetida. El cuadre comparó 20 cifras con 0 diferencias. El detalle está en [Fase B](#fase-b-cuentas-reales).

![Antes: la hoja de Excel llevada a mano](docs/capturas/00_antes_hoja_manual.png)

## El problema

Las solicitudes llegan por un formulario y alguien las copia a mano a una hoja de Excel. Cada quien escribe distinto, hay repetidas y nadie sabe a quién ya se llamó. La hoja de arriba es un ejemplo generado con los mismos datos ficticios: así se ve después de unas semanas.

## Qué hace

**1. Entrada (`workflows/01_entrada.json`).** El formulario manda la solicitud a un webhook de n8n, que es una dirección que recibe datos. n8n la valida, la normaliza y la califica con puntos visibles (A, B o C). Si todo está bien:
- crea o actualiza el contacto en HubSpot (sin duplicar por correo),
- crea un negocio en el pipeline «Admisiones» (pipeline: el embudo de etapas por las que pasa cada solicitud en HubSpot), asociado al contacto,
- copia al aspirante en Airtable,
- y manda el correo de confirmación con el número de solicitud.

Si falta algo, la cohorte ya no tiene cupos o la persona no autorizó el uso de sus datos, la solicitud va a la tabla `Revision_manual` de Airtable con el motivo escrito. Sin autorización no se guarda ningún dato personal en HubSpot ni en Airtable, y n8n no guarda esas ejecuciones en su historial. Ojo: el archivo de la base de n8n puede conservar restos hasta que se compacta (abajo, en «Qué probé»). Lo que se pierde es el diagnóstico paso a paso en n8n; si algo falla, el rastro es la fila de la cola, con el nodo y el mensaje del error.

**2. Seguimiento (`workflows/02_seguimiento.json`).** Todos los días a las 8:00 revisa los negocios abiertos. Si uno lleva más de 3 días quieto en su etapa, le manda un recordatorio a la persona: máximo 2 y nunca dos el mismo día. Antes de enviar, vuelve a leer el negocio y aparta el día en HubSpot, así una segunda corrida ese día no lo repite. El recordatorio se cuenta solo cuando el correo salió: si el envío falla, se libera el día y la siguiente corrida lo intenta otra vez. También le manda al equipo un resumen, uno por día, que queda pendiente hasta que el correo sale.

**3. Reporte (`workflows/03_reporte.json`).** A las 8:30 cuenta cuántos negocios hay en cada etapa, cuántos llegaron a cada una, la conversión entre etapas y la mediana de días en cada etapa. Lo guarda en Airtable y arma un informe en HTML.

```mermaid
flowchart LR
    F[Formulario] -->|POST| E[n8n 01 Entrada]
    E --> V{¿Completa, autorizada y con cupo?}
    V -->|sí| H[HubSpot: contacto y negocio]
    H --> A[Airtable: Aspirantes]
    A --> C[Correo de confirmación]
    V -->|no| R[Airtable: Revision_manual]
    S[n8n 02 Seguimiento, 8:00] --> Q[HubSpot: negocios quietos]
    Q --> RC[Recordatorio, máximo 2]
    S --> RE[Resumen diario al equipo]
    P[n8n 03 Reporte, 8:30] --> I[Airtable: Indicadores e informe HTML]
```

## Capturas

| | |
|---|---|
| ![Formulario vacío](docs/capturas/01_formulario_vacio.png) | ![Formulario con errores](docs/capturas/02_formulario_con_errores.png) |
| Formulario: secciones numeradas, como una ficha de papel | Cada error aparece junto a su campo y en un resumen con enlaces |
| ![Constancia](docs/capturas/03_confirmacion.png) | ![Correo de confirmación](docs/capturas/09_correo_confirmacion.png) |
| La constancia que ve la persona al enviar | El correo que le llega (lo recibe un servidor de correo local) |
| ![Informe del embudo](docs/capturas/08_informe.png) | ![Formulario en celular](docs/capturas/04_formulario_celular.png) |
| El informe del embudo con los datos de la prueba | El formulario en un celular de 390 px |

Los tres flujos en n8n (las imágenes van al doble de resolución). El flujo 01 es largo y va en cuatro partes: la validación, el cupo y la cola de revisión; el contacto en HubSpot y las respuestas de revisión y de error; el negocio y Airtable; y la confirmación y la respuesta.

![Flujo 01 Entrada, primera parte](docs/capturas/05_n8n_01_entrada.png)
![Flujo 01 Entrada, segunda parte](docs/capturas/05_n8n_01_entrada_2.png)
![Flujo 01 Entrada, tercera parte](docs/capturas/05_n8n_01_entrada_3.png)
![Flujo 01 Entrada, cuarta parte](docs/capturas/05_n8n_01_entrada_4.png)
![Flujo 02 Seguimiento](docs/capturas/06_n8n_02_seguimiento.png)
![Flujo 03 Reporte](docs/capturas/07_n8n_03_reporte.png)

El mismo proceso dibujado en BPMN 2.0, antes y después de automatizarlo, está en [proceso/](proceso/README.md). Así queda el después:

![Proceso de admisión después de automatizarlo (BPMN)](proceso/imagenes/admision_despues.png)

## Cómo correrlo

Necesitas **Node 24** y Git; para `npm run capturas`, también Edge o Chrome. No hay que instalar paquetes en la raíz del repo (no tiene dependencias; solo `proceso/` tiene las suyas, con `npm ci`), y n8n lo baja `npx` en su caché, sin instalar nada global. Esa caché sí ocupa espacio: con la caché de npm vacía, la primera prueba completa dejó unos 3,4 GB (3.399 MB, medido en mi PC; en Windows la caché vive en `C:`).

```bash
git clone https://github.com/Dsergio909/embudo-admision-crm.git
cd embudo-admision-crm
npm test          # 80 pruebas, tarda unos segundos
npm run e2e       # la prueba completa con n8n de verdad
```

Ojo con el tiempo: la primera vez `npx` descarga n8n 2.49.9 y, con la caché vacía, la prueba completa tardó unos 8 minutos en mi PC (n8n quedó listo a los 389 segundos). Después, `npm run e2e` depende de qué tan ocupado esté el PC: el 14-dic-2026 tardó 245 segundos; el 22-dic-2026, con el procesador al 100 % por otros programas, llegó a 767, y la última tardó 335 segundos (`resultados/e2e_ultimo.json`).

Para usar el formulario a mano:

```bash
npm run demo
```

Abre `http://127.0.0.1:5711/formulario/`. Los correos quedan en `correo/bandeja/` y el estado del CRM simulado se ve en `http://127.0.0.1:5710/__sim/estado`. `Ctrl+C` apaga todo.

Puertos que usa: 5680 (n8n), 5700 (proceso interno de n8n), 5710 (simulador), 5711 (formulario), 5712 (intermediario de la fase B) y 5725 (correo local). Si alguno está ocupado, el script avisa y no arranca.

## Fase B: cuentas reales

> Los flujos que corrieron aquí son los del 14-dic-2026. El 22-dic-2026 les agregué qué hacer con quien queda en «No continúa» (abajo, en «Algunas decisiones»). **Eso se probó solo en el simulador.**

**Contra las cuentas reales corrieron, el 14-dic-2026, dos pilotos de una solicitud (el primero falló y el segundo pasó) y después la tanda de 11 solicitudes con seguimiento, reporte y cuadre, que pasó.** El 14-dic-2026, el primer piloto con S004 (válida, se esperaba «nueva») quedó en revisión como error técnico. La causa: HubSpot responde 400 `VALIDATION_ERROR` / `INVALID_EMAIL` al crear un contacto con un correo `@ejemplo.test`; el simulador sí lo aceptaba. Es una diferencia entre el simulador y la API real, y la atrapó el piloto. El flujo hizo lo que tenía que hacer con ese fallo: reintentó, intentó actualizar por correo (404, porque el contacto no existe) y dejó la solicitud en `Revision_manual` con el detalle del error. No se creó ningún contacto ni negocio.

No cambié los datos ficticios ni el simulador (todo lo demás del repo usa `@ejemplo.test`). Con `--cuentas-reales`, `fase_b.mjs` manda cada correo `@ejemplo.test` como `@example.com`, un dominio reservado para ejemplos (RFC 2606) que no recibe correo; contra el simulador lo manda tal cual. La diferencia quedó anotada en [simulador/CONTRATO.md](simulador/CONTRATO.md). Con ese cambio, el segundo piloto con S004 (el mismo día) pasó: camino «nueva», como se esperaba, 4 llamadas a HubSpot y 4 a Airtable sin ninguna respuesta fuera de 2xx, y 1 correo de confirmación en el receptor local, a `@example.com`. Con la revisión previa de la cuenta, la corrida gastó 7 llamadas de HubSpot y 6 de Airtable (`resultados/fase_b_2026-12-14.json`, corrida 2).

Luego corrió la tanda S001 a S012 sin S004, que ya estaba en la cuenta por el piloto (`--excepto S004`), con seguimiento, reporte y cuadre (`resultados/fase_b_2026-12-14.json`, corrida 3). La repetida de la tanda, S009, es la misma persona que S005, que sí iba en la tanda, así que lo esperado no cambió:
- 11 solicitudes: 6 nuevas, 4 a revisión y 1 repetida, las 11 como se esperaba.
- 33 llamadas a HubSpot y 37 a Airtable, con las de la revisión previa; ninguna respuesta fuera de 2xx y ningún `DELETE`. Cada solicitud gastó lo que dice la tabla de abajo (nueva 4 y 4, repetida 3 y 3, a revisión 0 y 1). El intermediario solo habló con `api.hubapi.com` y `api.airtable.com`.
- 7 correos en el receptor local, todos a dominio reservado: 6 confirmaciones y 1 resumen al equipo.
- Seguimiento: 0 recordatorios (todos los negocios se crearon ese día). Reporte: 7 negocios en el pipeline (los 6 de la tanda y el del piloto), todos en «Solicitud recibida». Cuadre por la API: 20 cifras comparadas, 0 diferencias.

Después leí las cuentas, solo para contar lo de prueba: 7 negocios con clave `@example.com`, cada uno con 1 contacto asociado; 7 contactos `@example.com`, con `fecha_autorizacion_datos` guardada como `2026-12-14`; en Airtable, 7 filas en `Aspirantes`, 5 en `Revision_manual` (las 4 de la tanda y la del primer piloto), 1 en `Resumenes` y 5 en `Indicadores`. Esa lectura la hice con un script de solo lectura que no está en el repo, así que esas cifras no se pueden volver a comprobar desde `resultados/`.

Una diferencia que salió en la tanda: el seguimiento contó 6 negocios abiertos y el reporte, unos segundos después, 7. Contra el simulador los dos dieron 7. Lo más probable es que la búsqueda de HubSpot tarde unos segundos en ver un negocio recién creado (el último se creó poco antes del seguimiento); no lo comprobé. En el uso normal no cambia nada, porque un negocio creado ese día no pide recordatorio.

Lo mismo había corrido antes completo contra el simulador (cifras abajo).

En esa revisión también comprobé, con una lectura, que `batch/read` responde 207 con `results` vacío cuando la clave del negocio no existe, igual que el simulador.

`scripts/fase_b.mjs` manda unas pocas solicitudes ficticias de `datos/solicitudes_ficticias.csv` a las cuentas de `.env`. Sin `--cuentas-reales` no hace nada; con `--simulador` corre igual contra el simulador local, para probarlo. En orden:

```bash
npm run preparar:airtable                                            # tablas, campos y las 4 cohortes
npm run preparar:hubspot                                             # propiedades; sin bandera no toca las etapas de «default»
npm run fase-b -- --cuentas-reales --solicitudes S004                # piloto de 1
npm run fase-b -- --cuentas-reales --tanda S001-S012 --excepto S004  # la tanda, sin repetir el piloto
npm run fase-b -- --cuentas-reales --seguimiento --reporte           # flujos 02 y 03, una vez cada uno
npm run cuadre:real -- --cuentas-reales                              # cuadre, solo lecturas
```

Si el pipeline es `default`, `preparar:hubspot` no cambia sus etapas sin `--reemplazar-etapas-de-default`, y esa bandera reemplaza todas las etapas del pipeline de ventas por las 5 del embudo. Hay que decidirlo antes. `fase-b` no prepara nada: antes de mandar, lee (sin escribir) que existan las etapas de `config/etapas.json`, las 8 propiedades, las 5 tablas con sus campos y las 4 cohortes. Si falta algo, se detiene y dice qué comando correr. Esa revisión gasta 3 llamadas de HubSpot y 2 de Airtable.

Lo que cuida:
- Como mucho 15 solicitudes por corrida con cuentas reales.
- Solo correos `@ejemplo.test` en las solicitudes. Con `--cuentas-reales` cada uno sale como `@example.com` (ver arriba por qué); contra el simulador sale tal cual. El remitente y el buzón del equipo tienen que ser de un dominio reservado para pruebas. El correo va solo al receptor local (`127.0.0.1:5725`): si `SMTP_HOST` no es de esta máquina, no arranca.
- Todas las llamadas de n8n pasan por un intermediario (proxy) local en el puerto 5712. Las cuenta una por una, reintentos incluidos, y rechaza cualquier `DELETE`: nada se borra en las cuentas.
- Una solicitud a la vez, y n8n con una sola ejecución a la vez. Los flujos 02 y 03 no corren por horario mientras dura la fase B.
- Apaga n8n, el receptor y el intermediario al terminar, también si algo falla.
- Escribe el resumen en `resultados/fase_b_<fecha>.json` (contra el simulador, `fase_b_simulador_<fecha>.json`). Por cada solicitud anota el código de respuesta, el camino (nueva, repetida, sin cupo, solicitud cerrada o revisión manual) y las llamadas a cada API. De cada respuesta que no fue 2xx anota el método, la ruta sin datos de la cuenta, el código, y la `category` y el `message` del error con los correos tapados; nunca cabeceras ni lo que se envió. Las claves, la base de Airtable y los números largos salen enmascarados, y no imprime variables de entorno.

Llamadas por solicitud, sin reintentos, contadas en `workflows/01_entrada.json`: nueva, 4 de Airtable y 4 de HubSpot (5 y 6 si toma el cupo de alguien que quedó en «No continúa»); repetida, 3 y 3; sin cupo, 3 y 2 (4 y 2 si alguien de esa cohorte quedó en «No continúa»); a revisión por datos, 1 y 0; quien estaba en «No continúa» y vuelve, 3 y 3. En el simulador medí la nueva con cupo libre, la repetida y la revisión por datos, y dieron eso; las demás no las medí. Cada nodo reintenta hasta 3 veces y cada intento cuenta. El plan gratis de Airtable da 1.000 llamadas al mes, según la información que tengo; no lo he confirmado en su página.

Contra el simulador, el 14-dic-2026, con n8n 2.49.9 (`resultados/fase_b_simulador_2026-12-14.json`):
- Piloto con S004: entró como nueva, con 4 llamadas a HubSpot y 4 a Airtable, y 1 correo de confirmación.
- Tanda S001 a S012, con seguimiento, reporte y cuadre: 7 nuevas, 4 a revisión y 1 repetida, las 12 como se esperaba. En total, 37 llamadas a HubSpot y 41 a Airtable, con las de la revisión previa. 7 confirmaciones y 1 resumen al equipo. El cuadre comparó 20 cifras con 0 diferencias y dio lo mismo que `npm run cuadre`.
- En las tres corridas de ese archivo, el intermediario solo habló con `127.0.0.1` y no rechazó ningún `DELETE`.

## Qué probé y cómo

Todo sale de `resultados/e2e_ultimo.json` y `resultados/formulario_a_mano.json`, que los escriben las pruebas. La última prueba completa (`npm run e2e`) es del 22-dic-2026, con el código del commit e4c59f8, que ya incluye lo de quien queda en «No continúa». Con n8n 2.49.9: 60 de 60 filas como se esperaba y 46 cifras comparadas con 0 diferencias. Esa prueba es contra el simulador local, no contra cuentas reales.

**Las 60 solicitudes.** `datos/solicitudes_ficticias.csv` trae 60 filas en formato español (punto y coma y fechas dd/mm/aaaa, como sale de Excel) y una columna `esperado` con lo que debe pasar con cada una. La prueba las manda una por una por el webhook y revisa la respuesta, HubSpot, Airtable y la bandeja de correo:
- 38 nuevas: 38 contactos, 38 negocios asociados, 38 filas en Airtable y 38 correos.
- 16 a revisión: 3 sin cupo, 4 con correo malo, 4 con celular malo, 3 sin autorización, 1 sin ciudad y 1 sin nombres. Ninguna entró al CRM.
- 6 duplicadas (el mismo correo con mayúsculas o espacios): no crearon nada.
- Resultado: 60 de 60 como se esperaba.

**Mandarlo todo otra vez.** Las 60 filas de nuevo: siguen 38 contactos, 38 negocios y 38 correos. En revisión quedan 19: las 3 sin autorización vuelven a entrar como filas nuevas, porque sin datos no hay cómo saber que es la misma persona.

**Nada personal en n8n, con una condición.** Después de esas dos tandas, el historial de n8n no tiene ninguna ejecución del flujo de entrada ni ningún correo de las 3 solicitudes sin autorización. Pero n8n sí escribe la ejecución mientras corre y luego la borra, y SQLite no borra los bytes: buscando byte por byte, con n8n andando, el correo, el celular o los apellidos de esas personas sí aparecen en el archivo de la base. Al final, la prueba apaga n8n, compacta la base (`VACUUM`) y vuelve a buscar: no queda ninguno.

**Dos envíos al mismo tiempo.** La misma solicitud dos veces a la vez deja 1 contacto y 1 negocio. n8n atiende una solicitud a la vez, así que el segundo envío corre cuando el primero ya terminó. La búsqueda de contactos de HubSpot tarda en ver lo nuevo (el simulador la atrasa 1 segundo a propósito): el segundo envío no encuentra el contacto, choca con el correo, que HubSpot no deja repetir, y lo actualiza. El negocio sí lo encuentra, porque lo lee directo por su clave de solicitud, sin esa demora. La clave única del negocio queda de respaldo por si algún día corrieran dos a la vez; ese choque está probado solo contra el simulador (`pruebas/simulador.test.mjs`), no pasando por n8n.

**Fallos de las API.** Metí 8 fallos: 4 por límite de velocidad (429), 3 errores del servidor (500) y 1 que no responde. Las 5 solicitudes de esa prueba entraron completas. Con un fallo que no se arregla solo, la solicitud quedó en `Revision_manual` como error técnico, y cuando HubSpot volvió, entró normal.

**Seguimiento.** Moví 66 veces negocios de etapa con fechas fijas, como haría el equipo, y corrí el seguimiento 8 veces en 6 días distintos, dos de ellas repetidas el mismo día. Salieron 66 recordatorios para 33 negocios: máximo 2 por negocio, ninguno repetido el mismo día y el contador de HubSpot cuadra con los correos. La prueba calcula por su cuenta cuántos tocaban cada día, con otro código, y dieron iguales. Llegaron 6 resúmenes al equipo, uno por día.

**Cuadre del informe.** `scripts/cuadre.mjs` recalcula los indicadores con otro código, directo del estado del CRM simulado. Comparé 46 cifras del informe y de Airtable contra ese recálculo: 0 diferencias. De Airtable solo comparo lo que Airtable guarda; si falta la fila de una etapa, cuenta como diferencia. Las cifras del informe (por ejemplo, 80,0 % de conversión a «Contactado») salen de movimientos inventados: sirven para probar el cálculo, no dicen nada de un instituto real.

**Casos borde.** Después del informe, la prueba hace 9 cosas que antes se le escapaban: la misma persona en otra cohorte (queda un negocio y una fila de Airtable en cada una, y la primera no pierde su cupo), dos personas que piden el último cupo al mismo tiempo (entra una y la otra va a revisión), Airtable que falla justo después de crear el negocio (la solicitud queda en revisión y, al reenviarla, entra y le llega la confirmación), un duplicado con otra ciudad (se actualiza en HubSpot y en Airtable), lo mismo de Airtable pero con otra persona que toma el último cupo antes del reenvío (la primera entra igual, porque ya tenía negocio), el correo de confirmación que no sale (al reenviar, sale una sola vez), el correo que falla en el seguimiento (el recordatorio no se cuenta, el resumen queda pendiente y los dos salen en la corrida siguiente), alguien que se retira de una cohorte llena (entra una persona más, y solo una) y esa misma persona que se inscribe otra vez (va a revisión con su motivo, sin otro negocio ni otro correo). Resultado: 9 de 9 casos borde como se esperaba.

**El formulario a mano.** `npm run capturas` usa el formulario en Edge sin ventana con teclado y clics simulados: el orden del Tab, cada error, los enlaces del resumen, las opciones con flechas y Espacio, recargar la página, enviar dos veces y quedarse sin conexión. 35 de 35 controles como se esperaba.

**Pruebas unitarias.** `npm test` corre 80 pruebas: reglas de validación, seguimiento, cuadre, el contrato del simulador, las guardas de la fase B, que los JSON de n8n estén al día con el código de `src/` y que las cifras de este README salgan de `resultados/`. En GitHub Actions corren solas en Linux en cada envío, junto con las de `proceso/`. La prueba completa no corre sola: se lanza a mano desde la pestaña Actions porque baja n8n cada vez, y por eso en las corridas automáticas sale como omitida.

## Cómo está armado

| Carpeta | Qué tiene |
|---|---|
| `src/` | Las reglas: validar, normalizar, calificar, decidir recordatorios, calcular indicadores y las plantillas de correo |
| `workflows/` | Los 3 flujos de n8n. Los genera `scripts/construir_flujos.mjs` copiando `src/` dentro de cada nodo de código |
| `simulador/` | El simulador de HubSpot y Airtable, con [CONTRATO.md](simulador/CONTRATO.md): qué sale de la documentación oficial y qué está sin confirmar |
| `formulario/`, `recursos/` | El formulario, su estilo y la fuente Public Sans (licencia OFL) |
| `scripts/` | Preparar HubSpot y Airtable, la prueba completa, el cuadre, la fase B, la demo y las capturas |
| `datos/` | Las solicitudes ficticias con el resultado esperado |
| `config/` | Etapas del embudo, días para recordar y cohortes con sus cupos |
| `pruebas/` | Las pruebas de `npm test` |
| `proceso/` | El proceso dibujado en BPMN 2.0, antes y después, con sus propias pruebas (`cd proceso`, `npm ci` y `npm test`) |
| `revision/` | Un script para que un modelo local de Ollama revise el repo como segunda opinión (necesita Python 3.12, Ollama y una GPU NVIDIA libre) |

Algunas decisiones:
- **Las reglas viven en `src/`, no dentro de n8n.** Así se prueban con `npm test` y los flujos se regeneran. Una prueba falla si alguien cambia un nodo a mano.
- **El CRM es la fuente de verdad.** Airtable es una copia para el equipo y para los indicadores.
- **Uso la versión 2026-09 de las API de HubSpot**, no la v3, porque HubSpot anunció que la v3 deja de tener soporte en septiembre de 2027.
- **Si algo falla, la solicitud no se pierde:** queda en revisión con el motivo y la persona ve en pantalla que una persona la va a revisar. Si la vuelve a mandar y ya entra, le llega su confirmación.
- **n8n atiende una solicitud a la vez** (`N8N_CONCURRENCY_PRODUCTION_LIMIT=1`). Airtable no tiene transacciones: sin eso, dos personas que piden el último cupo al mismo tiempo lo verían libre y entrarían las dos.
- **En Airtable hay una fila por solicitud** (correo y cohorte), igual que el negocio en HubSpot. Si alguien se inscribe en dos cohortes, ocupa un cupo en cada una.
- **Quien queda en «No continúa» deja libre su cupo.** A esa etapa de HubSpot pasa el equipo a quien se retira y a quien no fue admitido, y el flujo trata a los dos igual. Su fila sigue en Airtable, así que la cohorte puede mostrar más inscritos que cupos: al revisar el cupo, el flujo los descuenta. Si esa persona se inscribe otra vez, va a la cola con el motivo «Ya había una solicitud cerrada para esta cohorte» y alguien decide si le vuelve a abrir el negocio. Antes esa persona seguía ocupando el cupo y, si volvía, recibía «Ya teníamos tu solicitud» sin que nadie se enterara. Lo cambié el 22-dic-2026, después de la corrida con cuentas reales, y se probó solo en el simulador.

## Lo que todavía no

- **Con cuentas reales solo corrió una tanda corta, en un solo día** (ver «Fase B»): 13 envíos entre los pilotos y la tanda, de 12 solicitudes distintas (una se envió dos veces, una vez en cada piloto). No han corrido contra las cuentas reales el camino «sin cupo», un recordatorio de verdad (necesita negocios con más de 3 días quietos), el cambio de etapa a mano ni las conversiones y medianas del reporte (todo quedó en la primera etapa). Lo armé leyendo la documentación oficial, pero hay cosas que la documentación no dice y están marcadas como sin confirmar en [simulador/CONTRATO.md](simulador/CONTRATO.md). Por ejemplo, el nombre exacto de las propiedades con la fecha de entrada a cada etapa, o si el plan gratis de HubSpot deja crear una propiedad única.
- **El cupo que se libera no se ofrece solo.** Lo toma la siguiente persona que mande la ficha. A quien ya estaba en la cola por «sin cupo» hay que avisarle a mano. El flujo mira los 200 negocios más nuevos que estén en «No continúa»: si faltara alguno, la solicitud va a revisión, no entra de más.
- **El webhook no tiene protección contra spam.** Cualquiera que conozca la dirección puede mandar solicitudes. Para publicarlo haría falta un captcha o un límite por dirección.
- **La cola de revisión no se cierra sola.** Si una solicitud falló y luego entró bien, su fila en `Revision_manual` sigue como pendiente.
- **Un correo que falla se reintenta, pero no solo.** El recordatorio vuelve a salir en la siguiente corrida y el resumen en otra corrida del mismo día. La confirmación queda pendiente en Airtable y sale cuando la persona reenvía la ficha; mientras tanto ve que su solicitud quedó en revisión, aunque ya está en el CRM. Si el correo sale pero falla la anotación de después, la persona puede recibir ese correo dos veces: preferí eso a que no le llegue.
- **El límite de Airtable no está simulado completo, y los flujos no lo aguantan.** Airtable pide esperar 30 segundos después de un 429 y n8n deja esperar como mucho 5 segundos entre intentos (y 5 intentos); los flujos reintentan 3 veces cada 2 segundos. Con un 429 de verdad, la solicitud iría a la cola de revisión, pero la cola está en la misma base de Airtable, que sigue bloqueada: tampoco queda guardada ahí. La persona ve «No pudimos registrar la solicitud» y sus datos siguen en el formulario para reenviarla. El simulador no imita esa espera.
- **Si Airtable falla justo después de crear el negocio y otra persona toma el último cupo antes de que la primera reenvíe,** al reenviar se le repara su fila (el CRM manda) y la cohorte queda con un inscrito de más, a la vista en Airtable.
- **El recordatorio sale en cualquier etapa abierta,** también en «Solicitud recibida», aunque nadie del equipo haya escrito todavía. Y el máximo de 2 es por negocio, no por etapa.
- **La prueba completa solo la he corrido en Windows.** En GitHub Actions las pruebas unitarias y las de `proceso/` corren en Linux en cada envío; el e2e allá solo se lanza a mano y no lo he lanzado: en Linux está sin comprobar.
- **Los diagramas BPMN no se han abierto en Bizagi ni en Camunda.** Se validaron con bpmnlint y con el esquema oficial de OMG.
- **La base de n8n guarda restos hasta que se compacta.** En la prueba la compacto con n8n apagado. En producción habría que hacerlo con regularidad, o activar `DB_SQLITE_VACUUM_ON_STARTUP`, que n8n trae para compactar al arrancar (no lo probé), o usar otra base de datos con el disco cifrado.
- **El seguimiento lee los negocios una vez al día.** No usa los avisos en tiempo real de HubSpot.
- **Los flujos diarios leen de a 20 negocios por página y como mucho 50 páginas.** Con más de 1.000 negocios en el pipeline (o más de 1.000 abiertos, en el seguimiento), el flujo se detiene con un error que lo dice (no sigue con menos) y hay que subir `limit` y `maxRequests` en `scripts/construir_flujos.mjs`.
- **No sé cuántas llamadas a Airtable aguanta una cuenta gratis.** Sin reintentos, cada solicitud nueva que entra usa 4 llamadas (5 si toma un cupo que quedó libre) y los flujos diarios hasta 3 al día. El tope de llamadas del plan gratis no lo he confirmado.
- **n8n por npm ya no es la forma recomendada.** Al bajarlo, npm avisa que el paquete está marcado como obsoleto desde la versión 3, que solo recibe arreglos de seguridad y que se use la imagen oficial de Docker. Aquí uso la 2.49.9 por npx porque corre sin instalar nada.

## Sobre cómo lo hice

El código lo escribió Claude (IA) conmigo. Yo definí el proceso, las reglas y qué se tenía que probar, y revisé los resultados y las capturas. Las pruebas están para que nada de esto dependa de creerme.

## Licencia

Código: [MIT](LICENSE). La fuente Public Sans va con su propia licencia: [recursos/fuentes/OFL.txt](recursos/fuentes/OFL.txt).
