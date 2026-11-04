# Solicitudes de Materiales · Tableros (Google Apps Script)

Web App que gestiona el flujo **lineal**

```
Solicitud → PMO → T&D → Costos → Liberación PMO → Operaciones Portuarias* → Planificación → Producción → Codificación → Operaciones
```

- **Liberación PMO**: con el OK de T&D y Costos, la solicitud vuelve al PMO, que revisa la factibilidad,
  agrega el **Empaquetado** (obligatorio) y la libera.
- \* **Operaciones Portuarias** (hoja `Exportacion`) valida el PAK; sólo si el *Destino* incluye Exportación.
- **Planificación** visualiza la solicitud y da *OK*, *Pendiente* o *Rechazado*.

Todo se registra en la planilla *Tableros*.

## Archivos

| Archivo | Contenido |
|---|---|
| `Catalogos.gs` | Catálogos de búsqueda de las preguntas del PMO (Familia, Espesor, Ancho, Largo, Diseño, Textura, Acabado). |
| `Code.gs` | Lógica de servidor: validación contra **Reglas**, creación de carpetas/archivo de factibilidad, cambios de estado, correos. |
| `Index.html` | Estructura de la página (línea de tiempo arriba). |
| `Styles.html` | Diseño (CSS). |
| `JavaScript.html` | Lógica de la interfaz. |
| `appsscript.json` | Manifiesto (zona horaria, Web App). |

## Instalación

1. Abrir la planilla → **Extensiones → Apps Script**.
2. Crear los archivos `Catalogos.gs`, `Code.gs`, `Index.html`, `Styles.html` y `JavaScript.html` con el contenido de esta carpeta
   (en el editor: *Configuración del proyecto → Mostrar archivo de manifiesto* para pegar `appsscript.json`).
3. Ejecutar una vez la función **`configurarHojas`** desde el editor y aceptar los permisos
   (crea encabezados faltantes y la hoja `Historial`; no sobrescribe los encabezados existentes).
4. **Implementar → Nueva implementación → Aplicación web**
   - Ejecutar como: **Usuario que accede a la aplicación web**
   - Quién tiene acceso: **Cualquier usuario con cuenta de Google**
   (necesario porque Producción usa una cuenta @gmail.com; con "Ejecutar como: Yo" Google no
   entrega el correo de usuarios fuera de masisa.com).
5. Compartir **como Editor** con todos los responsables (incluida la cuenta gmail):
   la planilla *Tableros* y la carpeta *Factibilidad*.
6. Compartir la URL de la Web App. Cada usuario autoriza los permisos la primera vez que entra.

> Si el administrador de Google Workspace de Masisa bloquea compartir con cuentas externas,
> Producción debe usar una cuenta @masisa.com.
>
> Si ya existía una implementación, usar **Gestionar implementaciones → Editar → Nueva versión**
> para mantener la misma URL.

## Reglas de negocio

- **Validación del material** (hoja `Reglas`): Material = columna **A** (Descripción),
  Tipo de material = columna **E**, Subfamilia = columna **F**. La combinación debe existir en una
  misma fila; si no coincide (p. ej. descripción correcta con un tipo que no le corresponde)
  la solicitud **no se guarda**. Se valida en la interfaz (listas en cascada) y nuevamente en el servidor.
  Si se modifica `Reglas`, ejecutar `refrescarCatalogo` (o esperar 10 min de caché).
- **Número de solicitud** correlativo: `SOL-0001`, `SOL-0002`, …
- **Solicitud del PMO**: datos generales (proyecto, solicitante, destino, *¿Requiere embalaje especial?*) y
  **uno o más códigos** (hasta 20, botones *＋ Agregar código*, *⧉ Duplicar* y *✕ Quitar*). Cada código tiene
  su material (Reglas) y *Familia, Sustrato, Espesor, Ancho, Largo, Diseño, Textura, Acabado, Tipo de Producto*
  y *Empaquetado* (`PREGUNTAS_PMO`). Los códigos se guardan en la hoja `Codigos` (una fila por código) y en
  el archivo de la carpeta como una matriz *Código 1, Código 2…* (igual que los "Formato" de la planilla).
  - **Familia, Sustrato y Acabado salen de la hoja Reglas** según el material de cada código: Familia =
    columnas C–D, Acabado = columnas J–K (sólo los acabados de ese material), Sustrato según el tipo de
    material (Z1xx = PB, Z8xx = MDP, Z2xx = MDF).
  - Espesor, Ancho, Largo y Diseño se buscan en `Catalogos.gs`. El Empaquetado es opcional al crear y
    **obligatorio para cada código** en la Liberación PMO.
- **Archivos y fotos**: el PMO (al crear/editar o en cualquier momento), T&D (al responder la factibilidad
  o en su etapa) y Costos (en su etapa) pueden adjuntar **uno o más archivos** (se pueden elegir varias
  veces y se acumulan; cada uno se puede quitar antes de guardar), de hasta 20 MB cada uno. Se guardan en
  `<carpeta del proyecto>/Adjuntos`, se registran en la hoja `Adjuntos` y se ven en la tarjeta de la
  solicitud en todas las áreas (las fotos con miniatura).
- **Destino del producto**: combo con checkboxes *Nacional* y *Exportación* (una o ambas). Si incluye
  Exportación se agrega Operaciones Portuarias. Se guarda en la columna *Destino* de `Solicitudes PMO`.
- **Factibilidad técnica (T&D)**: cuando el PMO aprueba, la solicitud pasa a T&D, que la selecciona y usa
  *📝 Responder factibilidad* para contestar la hoja *Planilla factibilidad téc. V1*
  (`PREGUNTAS_FACTIBILIDAD`, secciones Factibilidad técnica y Valor agregado). Puede actualizarla mientras
  no apruebe, y **no puede aprobar T&D sin haberla respondido**. Las preguntas dependientes (pigmento,
  aditivo, coproducto, cuáles embalajes) sólo aparecen si la pregunta madre es *SI*; si no, quedan *N/A*.
- **Archivo de factibilidad**: un Google Sheet `Factibilidad SOL-XXXX - <Proyecto>` en
  `Carpeta Factibilidad / <Solicitante> / <Proyecto>` con **dos pestañas**: *Solicitud PMO* y
  *Factibilidad T&D* (esta última dice "Pendiente de respuesta de T&D" hasta que T&D responda).
  Se reescribe cada vez que el PMO edita o T&D responde.
- **Hojas de respuestas en la planilla** (una fila por solicitud, una columna por pregunta):
  `Respuestas PMO` (preguntas del PMO) y `Factibilidad` (respuestas de T&D, con
  *Respondida por (T&D)* y *Fecha respuesta (T&D)*).
  - *Pendiente*: los campos en amarillo de la hoja de factibilidad (Tipo de material, Familia, Subfamilia,
    Emisión, Terminación, 1 o 2 caras, Diseño, Espesor, Ancho, Largo) se buscarán en catálogos más adelante.
- **Hojas**: la solicitud se guarda en `Solicitudes PMO` (al final: *Exportación*, *Destino* y
  *Requiere embalaje especial*); cada etapa escribe su fila en `T&D`, `Costos`, `Liberacion PMO`,
  `Exportacion`, `Planificacion`, `Produccion`, `Codificacion` y `Operaciones` (se crean solas si faltan);
  los códigos en `Codigos`, los adjuntos en `Adjuntos` y todos los movimientos en `Historial`.
- **Permisos por etapa** (`ETAPAS` en `Code.gs`):

  | Etapa | Responsable |
  |---|---|
  | PMO (crea, aprueba y libera) | jose.ortiz@masisa.com |
  | T&D (responde la factibilidad) | **por definir** |
  | Costos | giovanna.espinoza@masisa.com |
  | Operaciones Portuarias (si es exportación) | **por definir** |
  | Planificación | codificacion.corporativa@masisa.com |
  | Producción | ignacio.ortiznavarrete@gmail.com |
  | Codificación | codificacion.corporativa@masisa.com |
  | Operaciones | ramiro.gonzalez@masisa.com |

  Sólo el responsable puede cambiar el estado (*Pendiente, En revisión, Aprobado, Rechazado*) y
  comentar, y sólo cuando la solicitud está en su etapa. Al **aprobar** pasa a la siguiente etapa
  y se envía un correo al siguiente responsable; **rechazar** exige comentario.
- **Rol Administrador** (`CONFIG.ADMINS`, hoy `giovanna.espinoza@masisa.com`): puede crear,
  editar y aprobar/rechazar en todas las etapas para probar el flujo. Se ve con la etiqueta
  *Administrador* en la cabecera. Quitar el correo de `ADMINS` cuando termine la prueba.
- **Edición por el PMO**: en cualquier etapa (incluso rechazada o finalizada) el PMO puede usar
  *✎ Editar solicitud* para cambiar proyecto, solicitante, material, exportación/producción y
  factibilidad (se valida igual que al crear). Si la solicitud ya había pasado la aprobación del PMO,
  **vuelve a T&D**: esa etapa queda *Pendiente* y las
  posteriores quedan *Reiniciado* hasta que el flujo las alcance de nuevo. El archivo de factibilidad
  se reescribe (y se mueve si cambió solicitante/proyecto), y el cambio queda en `Historial`.
- **Griffing**: la columna y la hoja ya existen; se integrará más adelante
  (los archivos podrán guardarse en la misma carpeta `<Solicitante>/<Proyecto>`).
