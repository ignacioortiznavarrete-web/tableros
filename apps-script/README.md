# Solicitudes de Materiales · Tableros (Google Apps Script)

Web App que gestiona el flujo **lineal**

```
PMO (análisis) → T&D → Costos → Operaciones Portuarias* → Producción → PMO (validación) → Codificación → Operaciones
```

- **PMO** es una sola etapa (un nodo en la línea de tiempo) con dos instancias:
  - *Análisis*: **En análisis**, **Enviar a Factibilidad** (→ T&D), **Enviar a Costos** (→ Costos; T&D queda
    *Omitido*), **Cancelado** (termina la solicitud; exige motivo).
  - *Validación* (2ª instancia, antes de Codificación): **En análisis**, **Solicitar creación códigos**
    (→ Codificación; exige empaquetados completos), **Cancelado**.
- **T&D** registra la factibilidad **de cada código** y marca *Aprobado*: la factibilidad queda **bloqueada**
  (en la app y en el archivo de Drive, cuyas pestañas quedan protegidas: sólo el PMO y la app las editan) y
  la solicitud **vuelve al PMO**, que da **Aprobado PMO** (pasa a Costos) o **Devuelto por PMO** (con
  comentario; la factibilidad se desbloquea para corregirla). T&D no puede aprobar sin registrar todos los códigos.
- **Costos** marca **Enviar a PMO**: la solicitud vuelve al PMO, que da **Aprobado PMO** (avanza) o
  **Devuelto por PMO** (exige comentario). Tras enviar, Costos ya no puede cambiar su estado ni adjuntar.
- \* **Operaciones Portuarias** (hoja `Exportacion`) valida el PAK; sólo si el *Destino* incluye Exportación.
  Puede marcar **Propone otro PAK** (con comentario): se avisa al PMO, que corrige el empaquetado con
  *Editar solicitud* sin reiniciar el flujo, y vuelve a revisión de Operaciones Portuarias.
- **Codificación** ve la solicitud en **formato briefing**: un briefing por **tipo de material** (Tipo de material,
  Familia, Subfamilia, Marca, Acabado, 1 o 2 caras, Sustrato, Espesor, Ancho, Largo, Diseño, Textura, Tipo de
  producto, Destino, Empaquetado y piezas). Si el destino es Nacional y Exportación, el briefing sólo lleva lo de
  exportación.
- **Archivo de briefing** (formato de *1_Briefing_Actualizado_Nov_2026*): al pedir la creación de códigos se crea
  **`Briefing <N°> - <Proyecto>`** en la carpeta **Briefing** (`CONFIG.CARPETA_BRIEFING_ID`), dentro de la subcarpeta **`<Nombre del PMO>`** (el PMO que pidió la
  creación, ej. *Jose Ortiz*). El N° es correlativo y queda en la hoja **`Briefings`** y en la columna *N° Briefing*
  de `Solicitudes PMO`. Por cada tipo de material lleva:
  - **Inicio Requerimiento <tipo>**: NÚMERO BRIEFING y AUTORIZA CREACIÓN arriba, los grupos *Datos de ventas 1 / 2,
    Marketing y Tecnología y Desarrollo* y una fila por código con las columnas B..AM de la planilla (tipo de material
    `Z202_MDF_MELAMINICO`, familia, subfamilia, marca, acabado, medidas, color, textura, terminación, paquetes y
    piezas, caras, perfil, contacto, observaciones, densidad, coproductos). Centro, densidad y coproductos vienen de
    la factibilidad de T&D.
  - **Cargar a SAP <tipo>**: los mismos datos en claves (Z202, M, MLI, color `BB`, textura `L`, terminación `M`,
    paquete `EV`…), una columna por posición.
  - Quedan vacíos los datos que la solicitud no pide: País, Organización, Canal, Clase lámina, Extratim, Texto
    comercial y Emisión.
  - Si se vuelve a pedir la creación de la misma solicitud, conserva su N° y el archivo anterior va a la papelera.
- Ya no existen *Liberación PMO* ni *Planificación*: las solicitudes que estaban ahí pasan a PMO (validación)
  y a Producción, respectivamente.
- Una solicitud cancelada se reabre editándola (vuelve a PMO · en análisis).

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
  - **Tipo de Producto** se asigna solo: *Desnudo* (GRUPO C) o según el acabado (ME = Melamínico,
    PI = Pintado, CH = Enchapados, otro = Otro).
  - **Familia, Sustrato y Acabado salen de la hoja Reglas** según el material de cada código: Familia =
    columnas C–D, Acabado = columnas J–K (sólo los acabados de ese material), Sustrato según el tipo de
    material (Z1xx = PB, Z8xx = MDP, Z2xx = MDF).
  - Espesor, Ancho, Largo y Diseño se buscan en `Catalogos.gs`.
  - **Desnudos** (GRUPO = C en la columna L de Reglas) no llevan Diseño ni Textura (quedan *N/A*).
  - **Empaquetados** (al final de cada código): se arman solos según el destino elegido — sólo el bloque
    *Nacional*, sólo *Exportación* o ambos —; en cada bloque se elige el empaquetado (sólo los de ese destino) y la
    **cantidad de piezas**, y se pueden agregar varios. Si el destino es Nacional y Exportación se indican ambos. Son
    opcionales al crear y obligatorios para *Solicitar creación códigos*. **Nacional sólo admite empaquetados
    nacionales (N…) y Exportación sólo de exportación (E…)** (se completan con *Editar solicitud*,
    que en las dos instancias del PMO no reinicia el flujo).
- **Acciones de cada código** (al pie de la tarjeta): ⧉ Duplicar y ✕ Quitar. (Las solicitudes de nuevo diseño y nuevo
  formato se quitaron de la pantalla; el servidor sigue leyendo las que ya existen.)
- **Diseño**: la lista sale de la columna **Tipo** de la planilla *Diseños*
  (`CONFIG.DISENOS_SPREADSHEET_ID`), sin "Desnudo" ni repetidos. Se guarda 10 minutos en caché: después de modificar
  esa planilla, ejecuta `refrescarCatalogo`. Todos los usuarios deben tener acceso de lectura a esa planilla.
- **Especificación especial** (por código, opcional): Densidad, Certificación u Otra; si se elige una, se pide el
  **detalle** (obligatorio). Aparece también en el briefing.
- **Código existente (hoja `BaseDatos`)**: si un código pedido coincide con una fila de BaseDatos en TpMt, Familia,
  Subfamilia, Grupo (Crudo/Recubierto), Acabado, Espesor, Formato (ancho x largo), Color-Diseño-Especie y Textura
  (cuando la fila la tiene), la tarjeta del código muestra **"Este código ya existe"** con el número de material y
  **no se deja guardar** la solicitud. Los textos se comparan sin mayúsculas, tildes, espacios dobles, letras repetidas
  ni "s" final ("Melamina 2 Caras" = "Melamina 2 Cara", "Hidrorresistente" = "Hidroresistente",
  "Lijado/Lijado" = "Lijado"). Origen, Marca, Calidad, Emisión y Centro no se comparan porque la solicitud no los pide.
- **Embalaje especial**: si se marca *Sí*, se abre el campo **Detalle del embalaje especial** (obligatorio). Se guarda en
  la columna *Detalle embalaje especial* de `Solicitudes PMO`, en `Respuestas PMO` y en el archivo.
- **Duplicar un código**: el duplicado queda **al final** y se puede editar todo (diseño/color, medidas,
  empaquetado…) **menos el tipo de material**.
- **🔎 Ver factibilidad**: en cada tarjeta, para todas las áreas (solicitud del PMO + respuesta de T&D).
- **Procesos, tareas, consultas y validaciones**: el PMO las agrega en cada solicitud con fecha y un
  responsable opcional (al que se le avisa por correo). Todas las áreas las ven; las vencidas se marcan en
  rojo; el PMO o el responsable las marcan como hechas. Se guardan en la hoja `Tareas`.
- **Archivos y fotos**: el PMO (al crear/editar o en cualquier momento), T&D (al responder la factibilidad
  o en su etapa) y Costos (en su etapa, desde el mismo panel donde cambia el estado) pueden adjuntar **uno o más archivos** (se pueden elegir varias
  veces y se acumulan; cada uno se puede quitar antes de guardar), de hasta 20 MB cada uno. Se guardan en
  `<carpeta del proyecto>/Adjuntos`, se registran en la hoja `Adjuntos` y se ven en la tarjeta de la
  solicitud en todas las áreas (las fotos con miniatura).
- **Destino del producto**: combo con checkboxes *Nacional* y *Exportación* (una o ambas). Si incluye
  Exportación se agrega Operaciones Portuarias. Se guarda en la columna *Destino* de `Solicitudes PMO`.
- **Factibilidad técnica (T&D)** — **por código**: cuando el PMO la envía a Factibilidad, T&D la selecciona y usa
  *📝 Responder factibilidad* para contestar la hoja *Planilla factibilidad téc. V1*
  (`PREGUNTAS_FACTIBILIDAD`, secciones Factibilidad técnica y Valor agregado). Puede actualizarla mientras
  no apruebe, y **no puede aprobar T&D sin haberla respondido**. Son obligatorias las preguntas de
  **coproducto**, la **Densidad Producto Final** y **¿Requiere Certificaciones?**; el resto es opcional. Las dependientes (pigmento, aditivo, coproducto) sólo aparecen si la
  pregunta madre es *SI*; si no, quedan *N/A*.
- **Archivo de factibilidad**: un Google Sheet `Factibilidad SOL-XXXX - <Proyecto>` en
  `Carpeta Factibilidad / <Solicitante> / <Proyecto>` con **dos pestañas**: *Solicitud PMO* y
  *Factibilidad T&D* (esta última dice "Pendiente de respuesta de T&D" hasta que T&D responda).
  Se reescribe cada vez que el PMO edita o T&D responde.
- **Hojas de respuestas en la planilla** (una fila por solicitud, una columna por pregunta):
  `Respuestas PMO` (preguntas del PMO) y `Factibilidad` (respuestas de T&D, **una fila por código**, con
  *Respondida por (T&D)* y *Fecha respuesta (T&D)*).
  - *Pendiente*: los campos en amarillo de la hoja de factibilidad (Tipo de material, Familia, Subfamilia,
    Emisión, Terminación, 1 o 2 caras, Diseño, Espesor, Ancho, Largo) se buscarán en catálogos más adelante.
- **Hojas**: la solicitud se guarda en `Solicitudes PMO` (al final: *Exportación*, *Destino* y
  *Requiere embalaje especial*); cada etapa escribe su fila en `T&D`, `Costos`, `Liberacion PMO`,
  `Exportacion`, `Planificacion`, `Produccion`, `Codificacion` y `Operaciones` (se crean solas si faltan);
  los códigos en `Codigos`, las tareas en `Tareas`, los adjuntos en `Adjuntos` y todos los movimientos en `Historial`.
- **Permisos por etapa** (`ETAPAS` en `Code.gs`):

  | Etapa | Responsable |
  |---|---|
  | PMO (crea, analiza y valida) | jose.ortiz@masisa.com |
  | T&D (responde la factibilidad) | **por definir** |
  | Costos | giovanna.espinoza@masisa.com |
  | Operaciones Portuarias (si es exportación) | **por definir** |
  | Producción | ignacio.ortiznavarrete@gmail.com |
  | Codificación | codificacion.corporativa@masisa.com |
  | Operaciones | ramiro.gonzalez@masisa.com |

  Sólo el responsable puede cambiar el estado (PMO: los suyos; el resto: *Pendiente, En revisión, Aprobado,
  Rechazado*) y comentar, y sólo cuando la solicitud está en su etapa. Al **aprobar** pasa a la siguiente etapa
  y se envía un correo al siguiente responsable; **rechazar** exige comentario.
- **Rol Administrador** (`CONFIG.ADMINS`, hoy `giovanna.espinoza@masisa.com`): puede crear,
  editar y aprobar/rechazar en todas las etapas para probar el flujo. Se ve con la etiqueta
  *Administrador* en la cabecera. Quitar el correo de `ADMINS` cuando termine la prueba.
- **Edición por el PMO**: en cualquier etapa el PMO puede usar *✎ Editar solicitud* (datos generales, códigos,
  empaquetados). En sus dos instancias (análisis y validación) no reinicia el flujo; en cualquier otra etapa,
  o si estaba cancelada, la solicitud **vuelve a PMO (en análisis)** y las etapas siguientes quedan
  *Reiniciado*. El archivo se reescribe (y se mueve si cambió solicitante/proyecto) y el cambio queda en `Historial`.
- **Griffing**: la columna y la hoja ya existen; se integrará más adelante
  (los archivos podrán guardarse en la misma carpeta `<Solicitante>/<Proyecto>`).
