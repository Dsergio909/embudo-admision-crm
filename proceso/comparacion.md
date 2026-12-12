# Comparación antes y después

Generado por `scripts/comparar.mjs` a partir de `admision_antes.bpmn` y `admision_despues.bpmn`. No se edita a mano: se regenera con `npm test`.

Solo hay conteos de los diagramas. El caso es ficticio y no hay mediciones, así que no hay tiempos, porcentajes de ahorro ni dinero.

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

## Puntos donde puede perderse una solicitud

- Antes: Solicitud perdida sin respuesta; Solicitud olvidada
- Después: Negocio quieto tras 2 recordatorios

## Tareas que siguen en manos de personas

- Antes: Copiar los datos a la hoja de Excel; Revisar a ojo si ya estaba registrado; Actualizar la fila que ya existía; Pedir por correo los datos faltantes; Completar la fila en Excel; Revisar cupos en la hoja de cohortes; Avisar por correo que no hay cupo; Escribir correo para agendar; Agendar la entrevista; Entrevistar al aspirante; Decidir la admisión; Comunicar la decisión por correo; Anotar el resultado en Excel
- Después: Revisar la solicitud y su motivo; Escribir al aspirante el siguiente paso; Agendar la entrevista; Entrevistar al aspirante; Decidir la admisión; Comunicar la decisión por correo

## Qué cuenta cada fila

- **Tareas hechas por personas**: Tareas en los carriles de personas (Asesor, Coordinación): de usuario, manuales y envíos que escribe una persona.
- **de ellas, de usuario**: Tareas de usuario (userTask): una persona trabaja en un programa (Excel, correo, CRM).
- **de ellas, manuales**: Tareas manuales (manualTask): una persona sin programa (la entrevista).
- **de ellas, correos escritos a mano**: Tareas de envío (sendTask) en carriles de personas: correos escritos a mano.
- **Tareas de servicio (las hace el sistema)**: Tareas de servicio (serviceTask): las hace el sistema.
- **Correos automáticos**: Tareas de envío (sendTask) en el carril Sistema: correos automáticos.
- **Traspasos entre carriles**: Flujos de secuencia cuyo origen y destino están en carriles distintos.
- **Compuertas de decisión en carriles de personas**: Compuertas exclusivas que dividen el flujo, en carriles de personas.
- **Compuertas de decisión en el carril Sistema**: Compuertas exclusivas que dividen el flujo, en el carril Sistema.
- **Compuertas que solo unen caminos**: Compuertas exclusivas que solo unen caminos.
- **Esperas por el aspirante (compuerta de eventos)**: Compuertas basadas en eventos (esperar lo que pase primero).
- **Temporizadores**: Eventos de temporizador (de inicio o intermedios).
- **Mensajes con el aspirante**: Flujos de mensaje entre el aspirante y el instituto.
- **Rutas de excepción con evento de error**: Eventos de error de borde (ruta de excepción para lo inválido).
- **Puntos donde puede perderse una solicitud**: Fines a los que se llega desde un temporizador sin que nadie actúe antes: la solicitud se queda sin respuesta.
