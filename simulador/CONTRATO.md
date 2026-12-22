# Contrato del simulador

El simulador imita solo la parte de HubSpot y de Airtable que usan los flujos. Cada comportamiento sale de la documentación oficial, leída el 12 de diciembre de 2026. Lo que la documentación no dice está marcado **SIN CONFIRMAR**: es lo primero que hay que mirar cuando se conecte una cuenta de verdad (fase B).

Las pruebas de `pruebas/simulador.test.mjs` revisan este contrato.

## HubSpot

Fuentes:
- Versiones por fecha y fin del soporte de v3 (septiembre de 2027): https://developers.hubspot.com/docs/api-reference/versioning y https://developers.hubspot.com/docs/api-reference/legacy/migration-guide
- Contactos: https://developers.hubspot.com/docs/api-reference/crm-contacts-v3/guide
- Negocios: https://developers.hubspot.com/docs/api-reference/crm/deals
- Búsqueda: https://developers.hubspot.com/docs/api-reference/search/guide
- Propiedades: https://developers.hubspot.com/docs/api-reference/2026-03/crm/properties/guide
- Pipelines (página marcada 2026-09-beta): https://developers.hubspot.com/docs/api-reference/2026-09-beta/crm/pipelines/guide
- Asociaciones: https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide
- Errores: https://developers.hubspot.com/docs/api-reference/error-handling
- Límites: https://developers.hubspot.com/docs/api-reference/usage-details

| Lo que hace el flujo | Ruta | Lo que responde el simulador |
|---|---|---|
| Crear contacto | `POST /crm/objects/2026-09/contacts` | 201 con `id` y `properties`. 409 si el correo ya existe. |
| Actualizar contacto por correo | `PATCH /crm/objects/2026-09/contacts/{correo}?idProperty=email` | 200, o 404 si no existe. |
| Buscar | `POST /crm/objects/2026-09/{contacts,deals}/search` | Hasta 200 por página, `paging.next.after`, máximo 5 grupos de filtros. Los cambios aparecen con retraso. |
| Leer negocio por clave única | `POST /crm/objects/2026-09/deals/batch/read` con `idProperty` | 200 con `results`; 207 con `errors` si falta alguno. |
| Crear negocio asociado | `POST /crm/objects/2026-09/deals` con `associations` tipo 3 | 201. 400 si la etapa no existe en el pipeline. 409 si la clave única se repite. |
| Mover etapa / anotar recordatorio | `PATCH /crm/objects/2026-09/deals/{id}` | 200. Al cambiar `dealstage` llena `hs_v2_date_entered_<etapa>` y `hs_v2_date_exited_<etapa anterior>`. |
| Propiedades | `GET` y `POST /crm/properties/2026-09/{contacts,deals}` | Valida tipo, opciones y `hasUniqueValue`. |
| Etapas | `GET` y `PUT /crm/pipelines/2026-09/deals/{id}` | Valida `label`, `displayOrder` y `metadata.probability`. |

Errores: cuerpo con `status`, `message`, `correlationId`, `category` y, si aplica, `errors`. El 429 lleva `errorType: RATE_LIMIT` y `policyName`. Sin token o con uno distinto: 401.

Confirmado en la documentación:
- La asociación negocio → contacto usa `associationTypeId` 3 con categoría `HUBSPOT_DEFINED`.
- La búsqueda devuelve máximo 200 por página y avisa que los registros nuevos pueden tardar «unos momentos» en aparecer. Límite de 5 solicitudes por segundo.
- Una propiedad se vuelve única con `hasUniqueValue: true`.
- Límite de la API de HubSpot en las cuentas gratis y Starter (por app): 100 solicitudes cada 10 segundos.

Comprobado contra una cuenta gratis real el 14-dic-2026 (una llamada cada uno):
- `batch/read` por `clave_solicitud` con una clave que no existe responde 207, `results` vacío y un error `OBJECT_NOT_FOUND`. Igual que el simulador.
- **Diferencia conocida con el simulador:** crear un contacto con un correo `@ejemplo.test` responde 400 `VALIDATION_ERROR` con `INVALID_EMAIL` en la propiedad `email`. HubSpot no acepta el dominio `.test`; el simulador sí lo acepta. La atrapó el piloto de la fase B. No se cambió el simulador ni los datos: todos los datos ficticios, las capturas y la prueba completa usan `@ejemplo.test`, y cambiarlos obligaría a rehacerlos sin ganar nada en lo que el simulador prueba (el flujo trata igual cualquier correo bien formado). En su lugar, `scripts/fase_b.mjs`, solo con `--cuentas-reales`, manda cada correo `@ejemplo.test` como `@example.com` (reservado por IANA para ejemplos, RFC 2606; no recibe correo), con una sola función (`correoParaEnviar`) que usan la guarda de correos de prueba, la detección de la solicitud repetida y el cuerpo que va al webhook. Las pruebas están en `pruebas/fase_b.test.mjs`.
- `PATCH /contacts/{correo}?idProperty=email` de un correo que no existe responde 404 con `message: resource not found` y sin `category`.

**SIN CONFIRMAR:**
- El texto exacto del 409 al crear un contacto repetido («Contact already exists. Existing ID: N»). Solo aparece en la comunidad de HubSpot. Por eso el flujo no lee ese texto: si crear falla, actualiza por correo.
- Los nombres internos `hs_v2_date_entered_<id de etapa>` y `hs_v2_date_exited_<id de etapa>`. La base de conocimiento solo dice «Date entered [stage ID]». Antes de la fase B hay que mirar `GET /crm/properties/2026-09/deals` en la cuenta.
- Que la cuenta gratis permita crear la propiedad única `clave_solicitud`.
- Que la cuenta gratis deje cambiar las etapas del pipeline por la API (`PUT`). Si no deja, `preparar_hubspot.mjs` explica cómo mapear las etapas que ya existen en `config/etapas.json`. El `PUT` reemplaza todas las etapas: en el pipeline `default` (el de ventas de una cuenta real) el script no lo hace sin la bandera `--reemplazar-etapas-de-default`.
- Que la cuenta gratis tenga un solo pipeline de negocios. El simulador rechaza el segundo con 403.
- La búsqueda de negocios por etapa con `sorts` por `createdate`, que usa el flujo 01 desde el 22-dic-2026 para descontar a quienes están en «No continúa». Solo ha corrido en el simulador.
- Cuánto tarda de verdad la búsqueda en ver un registro nuevo. El simulador usa 1 segundo en la prueba de punta a punta.

## Airtable

Fuentes:
- Listar registros: https://airtable.com/developers/web/api/list-records
- Crear registros: https://airtable.com/developers/web/api/create-records
- Actualizar varios y upsert (crear o actualizar según un campo clave): https://airtable.com/developers/web/api/update-multiple-records
- Crear tabla: https://airtable.com/developers/web/api/create-table
- Crear campo: https://airtable.com/developers/web/api/create-field
- Esquema de la base: https://airtable.com/developers/web/api/get-base-schema
- Errores: https://airtable.com/developers/web/api/errors
- Límites: https://airtable.com/developers/web/api/rate-limits

| Lo que hace el flujo | Ruta | Lo que responde el simulador |
|---|---|---|
| Listar con fórmula | `GET /v0/{base}/{tabla}?filterByFormula=` | `records` con `id`, `createdTime`, `fields` (sin los campos vacíos), `pageSize` ≤ 100 y `offset`. |
| Crear | `POST /v0/{base}/{tabla}` | Valida nombres y tipos de campo. |
| Upsert (crear o actualizar según un campo clave) | `PATCH /v0/{base}/{tabla}` con `performUpsert.fieldsToMergeOn` | `records`, `createdRecords` y `updatedRecords`. |
| Crear tabla y campo | `POST /v0/meta/bases/{base}/tables` y `.../tables/{id}/fields` | Al crear un enlace, agrega el campo inverso en la otra tabla. |

Errores: `{"error": {"type", "message"}}`. 404 `NOT_FOUND`, 422 `INVALID_REQUEST_UNKNOWN`, `UNKNOWN_FIELD_NAME`, `INVALID_VALUE_FOR_COLUMN` o `INVALID_FILTER_BY_FORMULA`, 429 `RATE_LIMIT_REACHED`, 500 `SERVER_ERROR`, 401 sin token.

Confirmado en la documentación:
- `fieldsToMergeOn` acepta de 1 a 3 campos. Un campo de tipo correo no sirve para eso; por eso `Correo` y `Solicitud` son texto de una línea.
- Límite de 5 solicitudes por segundo por base; tras un 429 hay que esperar 30 segundos antes de que otra solicitud funcione (página de límites, releída el 12-dic-2026).

**SIN CONFIRMAR:**
- El máximo de 10 registros por solicitud. No aparece en las páginas leídas; el simulador lo aplica igual, porque los flujos nunca mandan más de 6.
- El nombre que Airtable le pone al campo inverso de un enlace. El simulador usa el nombre de la tabla y `preparar_airtable.mjs` revisa cómo quedó.
- La fórmula de filtro: el simulador solo entiende `{Campo}`, textos, números, `AND`, `OR`, `NOT`, `LOWER`, `UPPER`, `TRIM`, `TRUE`, `FALSE` y comparaciones. Cualquier otra cosa da 422.

## Lo que el simulador no imita

- OAuth, permisos por alcance y cuentas con varios usuarios.
- Webhooks de HubSpot. El seguimiento lee los negocios cada mañana en vez de esperar avisos.
- El historial completo de cambios de propiedad. Solo guarda la fecha de entrada y de salida de cada etapa.
- Los límites por segundo, salvo cuando una prueba los activa.
- La espera de 30 segundos de Airtable después de un 429. En el simulador, un 429 dura las veces que la prueba lo inyecta. Los flujos reintentan 3 veces cada 2 segundos, y n8n 2.49.9 no deja más de 5 intentos ni más de 5 segundos entre ellos (`getRetryParams` en `n8n-core`), así que no alcanza a esperar 30. Con una espera real, la solicitud tampoco quedaría en `Revision_manual`: esa tabla está en la misma base bloqueada. La persona ve el error y conserva sus datos en el formulario. La prueba de punta a punta lo mide inyectando 429 en todas las llamadas a Airtable (`limite_airtable_429` en `resultados/e2e_ultimo.json`). Revisar en fase B.
