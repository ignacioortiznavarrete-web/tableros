/**
 * ============================================================================
 *  Tableros · Flujo de Solicitudes de Materiales
 * ----------------------------------------------------------------------------
 *  PMO (análisis) → T&D → Costos → Operaciones Portuarias* → Producción →
 *  PMO (validación) → Codificación → Operaciones
 *
 *     PMO (análisis):   En análisis · Enviar a Factibilidad (→ T&D) · Enviar a Costos (omite T&D) · Cancelado
 *     PMO (validación): En análisis · Solicitar creación códigos (→ Codificación) · Cancelado
 *     *  Operaciones Portuarias (valida el PAK) sólo si el destino incluye Exportación.
 *
 *  - El material se valida contra la hoja "Reglas":
 *        Columna A = Descripción (Material)
 *        Columna E = Tipo Material (PT)
 *        Columna F = Subfamilia
 *    La combinación debe existir en una misma fila; si no, no se guarda.
 *  - Se crea en Drive:  <Carpeta Factibilidad>/<Solicitante>/<Proyecto>/…
 *    (las carpetas se reutilizan si ya existen).
 *  - Cada etapa sólo puede ser modificada por su(s) correo(s) responsable(s).
 * ============================================================================
 */

const CONFIG = {
  SPREADSHEET_ID: '15CthLu7g7xMfp6KNg8veRVQQS0sah7QRbRCpoSEOoLo',
  // Carpeta "Factibilidad"
  CARPETA_FACTIBILIDAD_ID: '1_TUpugpBYRbKoWwu9znBkMCNmc4b9aPG',
  // Carpeta "Briefing": dentro se crea una carpeta por PMO con sus briefings
  CARPETA_BRIEFING_ID: '1DEHaQKMmbigOfQgMbHaGp6CTjGjc0ymA',
  // Planilla "Diseños": la columna "Tipo" alimenta la lista de Diseño del PMO
  DISENOS_SPREADSHEET_ID: '184knY_5_zweDarfvDP_uYHh2bQzp9Juv3b1Qcn6cjs4',
  PREFIJO_SOLICITUD: 'SOL-',
  NOTIFICAR_POR_CORREO: true,
  ZONA_HORARIA: 'America/Santiago',
  REGLAS_PRIMERA_FILA: 4,          // fila donde empiezan los datos en "Reglas"
  HOJAS: {
    SOLICITUDES: 'Solicitudes PMO',
    REGLAS: 'Reglas',
    FACTIBILIDAD: 'Factibilidad',        // respuestas de T&D
    RESPUESTAS_PMO: 'Respuestas PMO',     // respuestas del PMO
    HISTORIAL: 'Historial',
    ADJUNTOS: 'Adjuntos',
    BRIEFINGS: 'Briefings',               // registro de briefings (N° correlativo, PMO, archivo)
    CODIGOS: 'Codigos',                   // una fila por código solicitado
    TAREAS: 'Tareas',                     // procesos, tareas, consultas y validaciones con fecha
    FORMATOS: 'Formatos nuevos',          // ancho x largo de las solicitudes de nuevo formato
    BASE_DATOS: 'BaseDatos'               // códigos existentes (si un código pedido coincide, no se deja guardar)
  },
  // Rol Administrador: puede crear, editar y cambiar el estado en TODAS las etapas
  // (útil para probar el flujo completo). Quitar el correo al pasar a producción.
  ADMINS: ['giovanna.espinoza@masisa.com']
};

/** Estados de las etapas que requieren el visto bueno del PMO (T&D y Costos). */
/** Costos: "Enviar a PMO" y el PMO da el "Aprobado PMO" (o lo devuelve). */
const ESTADOS_COSTOS = ['Pendiente', 'En revisión', 'Enviar a PMO', 'Rechazado', 'Aprobado PMO', 'Devuelto por PMO'];
const ACCIONES_COSTOS = {
  'Enviar a PMO': { tipo: 'listo' },                                    // Costos terminó: espera al PMO
  'Aprobado': { tipo: 'listo' },                                        // (versión anterior)
  'Aprobado PMO': { tipo: 'aprobar', rol: 'PMO', requiereEstado: ['Enviar a PMO', 'Aprobado'] },
  'Devuelto por PMO': { tipo: 'pendiente', rol: 'PMO', requiereEstado: ['Enviar a PMO', 'Aprobado'], requiereComentario: true }
};

/** T&D: registra la factibilidad, marca "Aprobado" (se bloquea) y vuelve al PMO, que da el "Aprobado PMO". */
const ESTADOS_TYD = ['Pendiente', 'En revisión', 'Aprobado', 'Rechazado', 'Aprobado PMO', 'Devuelto por PMO'];
const ACCIONES_TYD = {
  'Aprobado': { tipo: 'listo' },
  'Aprobado PMO': { tipo: 'aprobar', rol: 'PMO', requiereEstado: ['Aprobado'] },
  'Devuelto por PMO': { tipo: 'pendiente', rol: 'PMO', requiereEstado: ['Aprobado'], requiereComentario: true }
};

/** Operaciones Portuarias puede proponer otro PAK (vuelve al PMO para corregir el empaquetado). */
const ESTADOS_OP_PORT = ['Pendiente', 'En revisión', 'Aprobado', 'Propone otro PAK', 'Rechazado'];
const ACCIONES_OP_PORT = {
  'Propone otro PAK': { tipo: 'pendiente', requiereComentario: true, avisarPmo: true }
};

/**
 * Etapas del flujo en orden.
 *  - emails:    quienes pueden cambiar el estado de la etapa.
 *  - paso:      etapas con el mismo paso corren en paralelo y deben aprobarse
 *               todas para avanzar (hoy el flujo es lineal: un paso por etapa).
 *  - condicion: la etapa sólo aplica si la solicitud marcó esa opción.
 *  - estados:   (opcional) estados permitidos; el primero es el inicial.
 *  - acciones:  (opcional) qué hace cada estado: 'aprobar' (avanza; `saltarA` salta a ese paso),
 *               'cancelar' (termina la solicitud), 'listo' (el área terminó y espera al PMO).
 *               `rol`: sólo ese rol puede elegir el estado; `requiereEstado`: estado previo necesario.
 *               Sin acción: 'Aprobado' avanza, 'Rechazado' rechaza.
 *  - vista:     (opcional) se muestra dentro de la vista de otra etapa (2ª instancia del PMO).
 */
const ETAPAS = [
  { id: 'PMO',            nombre: 'PMO',                    emails: ['jose.ortiz@masisa.com'],               hoja: null,            paso: 'PMO',
    estados: ['En análisis', 'Enviar a Factibilidad', 'Enviar a Costos', 'Cancelado'],
    acciones: { 'Enviar a Factibilidad': { tipo: 'aprobar' },
                'Enviar a Costos': { tipo: 'aprobar', saltarA: 'COSTOS' },
                'Cancelado': { tipo: 'cancelar' } } },
  // T&D ("Aprobado") y Costos ("Enviar a PMO") vuelven al PMO, que da el "Aprobado PMO" para avanzar
  { id: 'TYD',            nombre: 'T&D',                    emails: [/* TODO: correo responsable T&D */],    hoja: 'T&D',           paso: 'TYD',
    estados: ESTADOS_TYD, acciones: ACCIONES_TYD },
  { id: 'COSTOS',         nombre: 'Costos',                 emails: ['giovanna.espinoza@masisa.com'],        hoja: 'Costos',        paso: 'COSTOS',
    estados: ESTADOS_COSTOS, acciones: ACCIONES_COSTOS },
  { id: 'OP_PORTUARIAS',  nombre: 'Operaciones Portuarias', emails: [/* TODO: correo Op. Portuarias */],     hoja: 'Exportacion',   paso: 'OP_PORTUARIAS', condicion: 'exportacion',
    estados: ESTADOS_OP_PORT, acciones: ACCIONES_OP_PORT },
  { id: 'PRODUCCION',     nombre: 'Producción',             emails: ['ignacio.ortiznavarrete@gmail.com'],    hoja: 'Produccion',    paso: 'PRODUCCION' },
  // 2ª instancia del PMO: valida todo y solicita la creación de los códigos (se ve en la misma vista PMO)
  { id: 'PMO_VALIDACION', nombre: 'PMO · Validación',       emails: ['jose.ortiz@masisa.com'],               hoja: 'PMO Validacion', paso: 'PMO_VALIDACION', vista: 'PMO',
    estados: ['En análisis', 'Solicitar creación códigos', 'Cancelado'],
    acciones: { 'Solicitar creación códigos': { tipo: 'aprobar', requiereEmpaquetados: true },
                'Cancelado': { tipo: 'cancelar' } } },
  { id: 'CODIFICACION',   nombre: 'Codificación',           emails: ['codificacion.corporativa@masisa.com'], hoja: 'Codificacion',  paso: 'CODIFICACION' },
  { id: 'OPERACIONES',    nombre: 'Operaciones',            emails: ['ramiro.gonzalez@masisa.com'],          hoja: 'Operaciones',   paso: 'OPERACIONES' }
];

/** Pasos de versiones anteriores y dónde quedan hoy. */
const PASOS_LEGADO = { LIBERACION_PMO: 'PMO_VALIDACION', PLANIFICACION: 'PRODUCCION' };

/** Paso terminal de una solicitud cancelada por el PMO. */
const PASO_CANCELADA = 'CANCELADA';

/** Etapas que pueden adjuntar archivos y fotos (el PMO en cualquier momento; el resto en su etapa). */
const ETAPAS_ADJUNTOS = ['PMO', 'TYD', 'COSTOS'];
const MAX_ADJUNTO_MB = 20;

/** Nombre a mostrar para pasos con más de una etapa (hoy el flujo es lineal). */
const NOMBRE_PASO = {};

/** Paso usado cuando Costos y T&D eran paralelos; se resuelve a TYD o COSTOS. */
const PASO_LEGADO_LIBERACIONES = 'LIBERACIONES';

/** Opciones de "Destino del producto" (se puede marcar una o ambas). */
const DESTINOS = ['Nacional', 'Exportación'];

const ESTADOS = ['Pendiente', 'En revisión', 'Aprobado', 'Rechazado'];

const SI_NO = ['SI', 'NO'];

/** Encabezados extra en la hoja Factibilidad para la respuesta de T&D. */
const ENC_TYD_POR = 'Respondida por (T&D)';
const ENC_TYD_FECHA = 'Fecha respuesta (T&D)';

/**
 * Preguntas que responde el PMO POR CADA CÓDIGO solicitado (hoja "PMO" de la planilla).
 * Una solicitud puede pedir varios códigos (hasta MAX_CODIGOS), cada uno con su material.
 *   tipo 'lista' = búsqueda en un catálogo de Catalogos.gs (`catalogo`); el valor debe existir en él.
 */
const S_PMO = 'Solicitud PMO';
const PREGUNTAS_PMO = [
  // Familia, Sustrato y Acabado se toman de la hoja Reglas según el material elegido (`derivado`)
  { id: 'familia',         seccion: S_PMO, texto: 'Familia',      tipo: 'derivado', requerida: true },
  { id: 'sustrato',        seccion: S_PMO, texto: 'Sustrato',     tipo: 'derivado', requerida: true },
  { id: 'espesor',         seccion: S_PMO, texto: 'Espesor (mm)', tipo: 'lista',  catalogo: 'espesor', requerida: true },
  { id: 'ancho',           seccion: S_PMO, texto: 'Ancho (mm)',   tipo: 'lista',  catalogo: 'ancho',   requerida: true },
  { id: 'largo',           seccion: S_PMO, texto: 'Largo (mm)',   tipo: 'lista',  catalogo: 'largo',   requerida: true },
  // Diseño y Textura no aplican a los desnudos (GRUPO "C" en la columna L de Reglas)
  { id: 'diseno',          seccion: S_PMO, texto: 'Diseño= Aplica en Desnudos y Recubiertos (Melaminas, Pintados y Enchapados)',
    tipo: 'lista', catalogo: 'diseno', requerida: true, soloRecubiertos: true },
  // Nuevo diseño: además del nombre (campo Diseño, libre) se pide Línea MKT y Marca del diseño
  { id: 'lineaMkt',        seccion: S_PMO, texto: 'Línea MKT (nuevo diseño)', tipo: 'select', requerida: true,
    opciones: ['Ceniza', 'Cálido'], soloTipo: 'Nuevo diseño', soloRecubiertos: true },
  { id: 'marcaDiseno',     seccion: S_PMO, texto: 'Marca (nuevo diseño)', tipo: 'select', requerida: true,
    opciones: ['Diseño', 'Color', 'Blanco'], soloTipo: 'Nuevo diseño', soloRecubiertos: true },
  { id: 'textura',         seccion: S_PMO, texto: 'Textura= Aplica solo para Melaminas',
    tipo: 'select', catalogo: 'textura', requerida: true, soloRecubiertos: true },
  { id: 'acabado',         seccion: S_PMO, texto: 'Acabado= Aplica en Desnudos y Recubiertos (Melaminas, Pintados y Enchapados)',
    tipo: 'acabado', requerida: true },
  // Tipo de Producto se asigna solo: desnudo (GRUPO C) o según el acabado (ME = Melamínico, PI = Pintado, CH = Enchapados)
  { id: 'tipoProductoPmo', seccion: S_PMO, texto: 'Tipo de Producto', tipo: 'derivado', requerida: true,
    opciones: ['Enchapados', 'Desnudo', 'Madera', 'Melamínico', 'Melamínico/Pigmentado', 'Molduras', 'Pigmentado',
               'Pintado', 'Pintado/Pigmentado', 'Otro'] },
  // Especificación especial (opcional); si se elige una, se pide el detalle
  { id: 'especificacion',  seccion: S_PMO, texto: 'Especificación especial', tipo: 'select', requerida: false,
    opciones: ['Densidad', 'Certificación', 'Otra'] },
  { id: 'especificacionDetalle', seccion: S_PMO, texto: 'Detalle de la especificación especial', tipo: 'textarea',
    requerida: true, depende: { id: 'especificacion', valor: '*' } }
];
// Los empaquetados (varios por código: destino + empaquetado + cantidad de piezas) se manejan aparte.

/** Opciones de una pregunta: las propias o las de su catálogo. */
function opcionesDe_(p) {
  if (p.catalogo === 'diseno' && !p.opciones) return disenos_();
  const base = p.opciones || (p.catalogo ? CATALOGOS[p.catalogo] : null) || [];
  // Ancho y Largo: el catálogo más las medidas de "Formatos nuevos"
  if (p.catalogo === 'ancho' || p.catalogo === 'largo') {
    const extra = formatosNuevos_()[p.catalogo].filter(function (x) { return base.indexOf(x) < 0; });
    return extra.length ? base.concat(extra) : base;
  }
  return base;
}

let _disenos = null;

/**
 * Diseños: columna "Tipo" de la planilla "Diseños" (CONFIG.DISENOS_SPREADSHEET_ID), sin "Desnudo" y sin repetidos.
 * Se guarda 10 minutos en caché (ejecuta refrescarCatalogo para leerla de nuevo). Si no se puede abrir la planilla,
 * se usa la lista de Catalogos.gs.
 */
function disenos_() {
  if (_disenos) return _disenos;
  const cache = CacheService.getScriptCache();
  const enCache = cache.get('disenos_v1');
  if (enCache) return (_disenos = JSON.parse(enCache));
  const lista = [], abrev = {};
  try {
    const valores = SpreadsheetApp.openById(CONFIG.DISENOS_SPREADSHEET_ID).getSheets()[0].getDataRange().getValues();
    const enc = (valores[0] || []).map(norm_);
    const col = enc.indexOf('TIPO'), colAb = enc.indexOf('ABREVIADO');
    if (col < 0) throw new Error('la planilla Diseños no tiene la columna "Tipo"');
    valores.slice(1).forEach(function (r) {
      const t = limpiar_(r[col]);
      if (t && colAb >= 0 && limpiar_(r[colAb])) abrev[normTxt_(t)] = limpiar_(r[colAb]);
      if (t && norm_(t) !== 'DESNUDO' && lista.indexOf(t) < 0) lista.push(t);
    });
  } catch (e) {
    console.warn('No se pudo leer la planilla de Diseños: ' + e.message);
    _abrevDisenos = {};
    return (_disenos = CATALOGOS.diseno.slice());
  }
  cache.put('disenos_v1', JSON.stringify(lista), 600);
  cache.put('disenos_abrev_v1', JSON.stringify(abrev), 600);
  _abrevDisenos = abrev;
  return (_disenos = lista);
}

let _abrevDisenos = null;

/** Abreviatura de cada diseño (columna "Abreviado" de la planilla Diseños): { texto normalizado: 'BB' }. */
function abreviaturasDiseno_() {
  if (_abrevDisenos) return _abrevDisenos;
  const enCache = CacheService.getScriptCache().get('disenos_abrev_v1');
  if (enCache) return (_abrevDisenos = JSON.parse(enCache));
  _disenos = null;
  disenos_();
  return _abrevDisenos || {};
}

// Las columnas C y D (Ancho, Largo) alimentan el catálogo; el resto son los datos del formato.
const ENC_FORMATOS = ['Solicitud', 'Código', 'Ancho (mm)', 'Largo (mm)', 'Formato (hoja)', 'Fecha', 'Estado',
  'Proyecto', 'Solicitante', 'Material', 'Tipo Material', 'Subfamilia', 'Espesor (mm)', 'Familia', 'Sustrato', 'Acabado',
  'Diseño', 'Destino', 'Empaquetados'];
let _formatos = null;

/** Medidas registradas en "Formatos nuevos": { ancho: [...], largo: [...] } (se lee una vez por ejecución). */
function formatosNuevos_() {
  if (_formatos) return _formatos;
  _formatos = { ancho: [], largo: [] };
  const sh = ss_().getSheetByName(CONFIG.HOJAS.FORMATOS);
  if (!sh || sh.getLastRow() < 2) return _formatos;
  sh.getRange(2, 3, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
    const a = limpiar_(r[0]), l = limpiar_(r[1]);
    if (a && _formatos.ancho.indexOf(a) < 0) _formatos.ancho.push(a);
    if (l && _formatos.largo.indexOf(l) < 0) _formatos.largo.push(l);
  });
  return _formatos;
}

/** Registra los formatos (una fila por código: ancho x largo de la hoja y sus datos) de una solicitud de nuevo formato. */
function registrarFormatos_(numero, codigos, fecha, v) {
  const sh = hoja_(CONFIG.HOJAS.FORMATOS, ENC_FORMATOS);
  const n = sh.getLastRow() - 1;
  if (n > 0) {
    const col = sh.getRange(2, 1, n, 1).getValues();
    for (let i = col.length - 1; i >= 0; i--) if (String(col[i][0]).trim() === String(numero)) sh.deleteRow(i + 2);
  }
  v = v || {};
  const filas = codigos.map(function (c) {
    const x = c.valores;
    return [numero, c.item, x.ancho, x.largo, x.ancho + ' x ' + x.largo, fecha, 'Solicitado',
      seguro_(v.proyecto || ''), seguro_(v.solicitante || ''), seguro_(c.material), c.tipo, c.subfamilia, x.espesor || '',
      x.familia || '', x.sustrato || '', x.acabado || '', x.diseno || '', v.destino || '',
      textoEmpaquetados_(c.empaquetados).replace(/\n/g, '; ')];
  });
  if (filas.length) sh.getRange(sh.getLastRow() + 1, 1, filas.length, ENC_FORMATOS.length).setValues(filas);
  _formatos = null;
}

/** Preguntas con sus opciones resueltas (para enviarlas a la interfaz). */
function conOpciones_(preguntas) {
  return preguntas.map(function (p) {
    const x = Object.assign({}, p);
    if (p.tipo === 'select' || p.tipo === 'lista') x.opciones = opcionesDe_(p);
    return x;
  });
}

/**
 * Preguntas de factibilidad que responde T&D: hoja "Planilla factibilidad téc. V1" de
 * 1_Solicitud_Nuevos_Productos_V5.xlsx.
 *   tipo:      'text' | 'number' | 'date' | 'select' | 'textarea'
 *   seccion:   agrupa las preguntas en el formulario y en el archivo.
 *   depende:   la pregunta sólo se muestra/exige si otra tiene ese valor.
 *
 * PENDIENTE (celdas en amarillo de la planilla = se buscarán en catálogos más adelante):
 *   Tipo de material, Familia, Subfamilia, Emisión, Terminación, 1 o 2 caras, Diseño,
 *   Espesor (mm), Ancho (mm), Largo (mm).
 *   Acabado y Marca son "Automático" (se derivan del material).
 *   Tipo de material y Subfamilia ya se capturan hoy con la validación contra "Reglas".
 */
const CENTROS = ['TCP1_Maderas Cabrero', 'TCP5_Tableros Mapal', 'TCP7_Tableros Cabrero'];
const S_TEC = 'Factibilidad técnica';
const S_VA = 'Valor agregado';

// Sólo son obligatorias las preguntas de coproducto; el resto es opcional.
const PREGUNTAS_FACTIBILIDAD = [
  { id: 'inversion',      seccion: S_TEC, texto: '¿Requiere inversión?',                         tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'factible',       seccion: S_TEC, texto: '¿Es factible de fabricar?',                    tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'centro',         seccion: S_TEC, texto: '¿Propuesta de Centro Productivo?',             tipo: 'select', opciones: CENTROS, requerida: false },
  { id: 'loteMinimo',     seccion: S_TEC, texto: '¿Cuál es el Lote mínimo de fabricación?',      tipo: 'text',   requerida: false },
  { id: 'unidad',         seccion: S_TEC, texto: '¿En qué Unidades de medición?',                tipo: 'select', requerida: false,
    opciones: ['M2', 'M3', 'ML', 'Unidades', 'Kit'] },
  { id: 'tiempoDias',     seccion: S_TEC, texto: 'Tiempo estimado de fabricación en días',       tipo: 'number', requerida: false },
  { id: 'densidad',       seccion: S_TEC, texto: 'Densidad Producto Final',                      tipo: 'number', requerida: true },
  { id: 'perdidaVA',      seccion: S_TEC, texto: '¿Hay pérdida en etapa de Valor Agregado?',     tipo: 'text',   requerida: false },
  { id: 'perdidaLaminas', seccion: S_TEC, texto: '¿Informa a Costos % de Pérdida Láminas u otro producto?', tipo: 'text', requerida: false },
  { id: 'comentarios',    seccion: S_TEC, texto: 'Comentarios y especificaciones adicionales (ej. Overlay, laca, etc.)', tipo: 'textarea', requerida: false },
  { id: 'embalajeTexto',  seccion: S_TEC, texto: '¿Tiene especificaciones especiales de Embalaje?', tipo: 'textarea', requerida: false },
  { id: 'certificaciones',seccion: S_TEC, texto: '¿Requiere Certificaciones (especificar)?',     tipo: 'select', requerida: true,
    opciones: ['No requiere', 'Gestión de Calidad', 'Medio Ambientales', 'Maderas Bosques'] },
  { id: 'fechaMuestras',  seccion: S_TEC, texto: 'Fecha de entrega de muestras',                 tipo: 'date',   requerida: false },

  { id: 'centroSustrato', seccion: S_VA, texto: '¿Propuesta de Centro Productivo? (sustrato)',   tipo: 'select', opciones: CENTROS, requerida: false },
  { id: 'resina',         seccion: S_VA, texto: '¿Resina a utilizar (Código)?',                  tipo: 'text',   requerida: false },
  { id: 'pigmento',       seccion: S_VA, texto: '¿Tiene Pigmento?',                              tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'tipoPigmento',   seccion: S_VA, texto: 'Tipo de Pigmento',                              tipo: 'text',   requerida: false,
    depende: { id: 'pigmento', valor: 'SI' } },
  { id: 'aditivo',        seccion: S_VA, texto: '¿Tiene Aditivo Especial? (ej. antihongo)',      tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'tipoAditivo',    seccion: S_VA, texto: 'Tipo de Aditivo',                               tipo: 'text',   requerida: false,
    depende: { id: 'aditivo', valor: 'SI' } },
  { id: 'hr',             seccion: S_VA, texto: '¿Es HR?',                                       tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'pintura',        seccion: S_VA, texto: '¿Tiene Pintura?',                               tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'colorPortafolio',seccion: S_VA, texto: '¿Es Color del Portafolio Masisa?',              tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'colorNuevo',     seccion: S_VA, texto: '¿Es Color completamente nuevo?',                tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'colorHomolog',   seccion: S_VA, texto: '¿Es Color de Homologación?',                    tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'mezclaMadera',   seccion: S_VA, texto: '¿Tiene Mezcla de Madera?',                      tipo: 'select', opciones: SI_NO, requerida: false },
  { id: 'coproducto',     seccion: S_VA, texto: '¿Tiene Coproducto?',                            tipo: 'select', opciones: SI_NO, requerida: true },
  { id: 'coproducto1',    seccion: S_VA, texto: 'Medidas Coproducto 1',                          tipo: 'number', requerida: true,
    depende: { id: 'coproducto', valor: 'SI' } },
  { id: 'coproducto2',    seccion: S_VA, texto: 'Medidas Coproducto 2',                          tipo: 'number', requerida: false,
    depende: { id: 'coproducto', valor: 'SI' } },
  { id: 'coproducto3',    seccion: S_VA, texto: 'Medidas Coproducto 3',                          tipo: 'number', requerida: false,
    depende: { id: 'coproducto', valor: 'SI' } },
  { id: 'destinoCoprod',  seccion: S_VA, texto: 'Destino del Coproducto',                        tipo: 'textarea', requerida: true,
    depende: { id: 'coproducto', valor: 'SI' } },
  { id: 'perdidaSustrato',seccion: S_VA, texto: '¿Informa a Costos % de Pérdida Sustrato?',      tipo: 'number', requerida: false },
  { id: 'embalajeVA',     seccion: S_VA, texto: '¿Tiene especificaciones especiales de Embalaje? (valor agregado)', tipo: 'select',
    opciones: SI_NO, requerida: false }
];

/* ---------- Estructura de columnas ---------- */

const COL_SOL = {
  NUMERO: 1, MATERIAL: 2, FACTIBILIDAD: 3, GRIFFING: 4, ESTADO: 5, SOLICITANTE: 6,
  PROYECTO: 7, TIPO: 8, SUBFAMILIA: 9, FECHA: 10, ETAPA: 11, ESTADO_PMO: 12,
  COMENTARIO_PMO: 13, CORREO: 14, CARPETA: 15, ACTUALIZADO: 16, EXPORTACION: 17, PRODUCCION: 18, DESTINO: 19,
  EMBALAJE: 20, CODIGOS: 21, TIPO_SOL: 22, ORIGEN: 23, BRIEFING: 24, EMBALAJE_DET: 25, BRIEFING_NUM: 26
};
const ENC_SOL = [
  'Numero de solicitud', 'Material', 'Factibilidad', 'Griffing', 'Estado', 'Solicitante',
  'Proyecto', 'Tipo Material', 'Subfamilia', 'Fecha solicitud', 'Etapa actual', 'Estado PMO',
  'Comentario PMO', 'Correo solicitante', 'Carpeta proyecto', 'Última actualización',
  'Exportación', 'Requiere producción', 'Destino', 'Requiere embalaje especial', 'Cantidad de códigos',
  'Tipo de solicitud', 'Solicitud de origen', 'Briefing', 'Detalle embalaje especial', 'N° Briefing'
];

/**
 * Tipos de solicitud. En "Nuevo diseño" el Diseño se escribe libre (no está en el catálogo) y en
 * "Nuevo formato" Ancho y Largo (la hoja) son medidas nuevas en mm; quedan en la hoja "Formatos nuevos".
 */
const TIPOS_SOLICITUD = ['Nuevo código', 'Nuevo diseño', 'Nuevo formato'];
const LIBRES_POR_TIPO = { 'Nuevo diseño': ['diseno'], 'Nuevo formato': ['ancho', 'largo'] };

/** Hoja Codigos: columnas fijas + una por cada pregunta del PMO. */
const ENC_CODIGOS_BASE = ['Solicitud', 'Código', 'Material', 'Tipo Material', 'Subfamilia', 'Empaquetados'];
const MAX_CODIGOS = 20;

const ENC_TAREAS = ['Id', 'Numero de solicitud', 'Tipo', 'Descripción', 'Fecha', 'Responsable', 'Estado',
  'Creada por', 'Creada', 'Cerrada por', 'Cerrada'];
const TIPOS_TAREA = ['Proceso', 'Tarea', 'Consulta', 'Validación'];

const ENC_ADJUNTOS = ['Fecha', 'Numero de solicitud', 'Etapa', 'Nombre', 'Tipo', 'Link', 'Id', 'Usuario'];

const COL_ETAPA = { NUMERO: 1, MATERIAL: 2, FACTIBILIDAD: 3, ESTADO: 4, COMENTARIO: 5, RESPONSABLE: 6, ACTUALIZADO: 7 };
const ENC_ETAPA = ['Numero de solicitud', 'Material', 'Factibilidad', 'Estado', 'Comentario', 'Responsable', 'Última actualización'];

const ENC_HISTORIAL = ['Fecha', 'Numero de solicitud', 'Etapa', 'Estado', 'Comentario', 'Usuario'];

const ETAPA_FINALIZADA = 'FINALIZADA';

/* ============================================================================
 *  Web App
 * ========================================================================== */

function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Solicitudes de Materiales · Tableros')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include(nombre) {
  return HtmlService.createHtmlOutputFromFile(nombre).getContent();
}

/** Datos iniciales para la interfaz. */
function getInicio() {
  const usuario = usuarioActual_();
  return {
    usuario: usuario,
    admin: esAdmin_(usuario),
    roles: ETAPAS.filter(function (e) { return puede_(usuario, e.id); }).map(function (e) { return e.id; }),
    etapas: ETAPAS.map(function (e) {
      const estados = e.estados || ESTADOS;
      return { id: e.id, nombre: e.nombre, emails: e.emails, paso: e.paso, condicion: e.condicion || '',
               estados: estados, vista: e.vista || '',
               acciones: estados.map(function (x) {
                 const a = accionDe_(e, x);
                 return { estado: x, tipo: a.tipo, saltarA: a.saltarA || '', rol: a.rol || '',
                          requiereEstado: a.requiereEstado ? [].concat(a.requiereEstado) : [],
                          requiereComentario: !!a.requiereComentario };
               }) };
    }),
    pasos: pasos_().map(function (p) {
      return { id: p.id, nombre: p.nombre, etapas: p.etapas.map(function (e) { return e.id; }), condicion: p.condicion };
    }),
    estados: ESTADOS,
    maxCodigos: MAX_CODIGOS,
    preguntasPmo: conOpciones_(PREGUNTAS_PMO),
    destinos: DESTINOS,
    tiposSolicitud: TIPOS_SOLICITUD,
    libresPorTipo: LIBRES_POR_TIPO,
    tiposTarea: TIPOS_TAREA,
    empaquetados: CATALOGOS.empaquetado,
    etapasAdjuntos: ETAPAS_ADJUNTOS,
    maxAdjuntoMb: MAX_ADJUNTO_MB,
    preguntas: PREGUNTAS_FACTIBILIDAD,
    catalogo: getCatalogo_(),
    solicitudes: listarSolicitudes_(),
    carpetaRaizUrl: 'https://drive.google.com/drive/folders/' + CONFIG.CARPETA_FACTIBILIDAD_ID
  };
}

function getSolicitudes() {
  usuarioActual_();
  return listarSolicitudes_();
}

/* ============================================================================
 *  Pasos del flujo
 * ========================================================================== */

/** Agrupa las etapas en pasos respetando el orden de ETAPAS. */
function pasos_() {
  const lista = [];
  ETAPAS.forEach(function (e) {
    let p = lista.filter(function (x) { return x.id === e.paso; })[0];
    if (!p) {
      p = { id: e.paso, nombre: NOMBRE_PASO[e.paso] || e.nombre, etapas: [], condicion: e.condicion || '' };
      lista.push(p);
    }
    p.etapas.push(e);
  });
  return lista;
}

function paso_(id) {
  return pasos_().filter(function (p) { return p.id === id; })[0] || null;
}

function aplica_(etapaOPaso, flags) {
  return !etapaOPaso.condicion || !!flags[etapaOPaso.condicion];
}

function flagsFila_(r) {
  return {
    exportacion: esSi_(r[COL_SOL.EXPORTACION - 1]),
    produccion: esSi_(r[COL_SOL.PRODUCCION - 1])
  };
}

function pasoActualFila_(r) {
  const v = String(r[COL_SOL.ETAPA - 1] || '').trim();
  if (PASOS_LEGADO[v]) return PASOS_LEGADO[v];
  if (v !== PASO_LEGADO_LIBERACIONES) return v;
  // Solicitud que quedó en "Liberaciones" (versión paralela): T&D va primero, luego Costos
  const tyd = etapa_('TYD');
  return completado_(tyd, estadoEtapa_(tyd, String(r[COL_SOL.NUMERO - 1]), r)) ? 'COSTOS' : 'TYD';
}

/** Qué hace un estado en una etapa: { tipo: 'aprobar' | 'rechazar' | 'cancelar' | 'pendiente', saltarA? }. */
function accionDe_(etapa, estado) {
  if (etapa.acciones && etapa.acciones[estado]) return etapa.acciones[estado];
  if (estado === 'Aprobado') return { tipo: 'aprobar' };
  if (estado === 'Rechazado') return { tipo: 'rechazar' };
  return { tipo: 'pendiente' };
}

/** La etapa ya cumplió su parte (aprobó, o fue omitida por el PMO). */
function completado_(etapa, estado) {
  return estado === 'Omitido' || accionDe_(etapa, estado).tipo === 'aprobar';
}

function estadoInicial_(etapa) {
  return (etapa.estados || ESTADOS)[0];
}

/** Siguiente paso aplicable después de `pasoId`, o null si es el último. */
function siguientePaso_(pasoId, flags) {
  const lista = pasos_();
  const i = lista.findIndex(function (p) { return p.id === pasoId; });
  for (let j = i + 1; j < lista.length; j++) {
    if (aplica_(lista[j], flags)) return lista[j];
  }
  return null;
}

/* ============================================================================
 *  Crear solicitud
 * ========================================================================== */

function crearSolicitud(datos) {
  const usuario = usuarioActual_();
  if (!puede_(usuario, 'PMO')) {
    throw new Error('Sólo el PMO (' + etapa_('PMO').emails.join(', ') + ') puede ingresar solicitudes.');
  }

  const v = validarDatos_(datos);
  const proyecto = v.proyecto, solicitante = v.solicitante, exportacion = v.exportacion,
        produccion = v.produccion, mat = v.mat, respuestas = v.respuestas;

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = hoja_(CONFIG.HOJAS.SOLICITUDES, ENC_SOL);
    const numero = siguienteNumero_(sh);
    const ahora = new Date();

    const carpeta = carpetaProyecto_(solicitante, proyecto);
    const archivo = crearArchivoFactibilidad_(carpeta, {
      numero: numero, proyecto: proyecto, solicitante: solicitante, correo: usuario,
      fecha: ahora, material: mat, respuestas: respuestasArchivo_(respuestas, null, v.codigos), codigos: v.codigos,
      tipoSolicitud: v.tipoSolicitud, origen: v.origen,
      exportacion: exportacion, embalaje: v.embalaje, embalajeDetalle: v.embalajeDetalle, destino: v.destino
    });

    const fila = new Array(ENC_SOL.length).fill('');
    fila[COL_SOL.NUMERO - 1] = numero;
    fila[COL_SOL.MATERIAL - 1] = seguro_(mat.d);
    fila[COL_SOL.FACTIBILIDAD - 1] = archivo.getUrl();
    fila[COL_SOL.GRIFFING - 1] = '';
    fila[COL_SOL.ESTADO - 1] = 'En PMO';
    fila[COL_SOL.SOLICITANTE - 1] = seguro_(solicitante);
    fila[COL_SOL.PROYECTO - 1] = seguro_(proyecto);
    fila[COL_SOL.TIPO - 1] = mat.t;
    fila[COL_SOL.SUBFAMILIA - 1] = mat.s;
    fila[COL_SOL.FECHA - 1] = ahora;
    fila[COL_SOL.ETAPA - 1] = 'PMO';
    fila[COL_SOL.ESTADO_PMO - 1] = estadoInicial_(etapa_('PMO'));
    fila[COL_SOL.COMENTARIO_PMO - 1] = '';
    fila[COL_SOL.CORREO - 1] = usuario;
    fila[COL_SOL.CARPETA - 1] = carpeta.getUrl();
    fila[COL_SOL.ACTUALIZADO - 1] = ahora;
    fila[COL_SOL.EXPORTACION - 1] = exportacion;
    fila[COL_SOL.DESTINO - 1] = v.destino;
    fila[COL_SOL.EMBALAJE - 1] = v.embalaje;
    fila[COL_SOL.EMBALAJE_DET - 1] = seguro_(v.embalajeDetalle);
    fila[COL_SOL.PRODUCCION - 1] = produccion;
    fila[COL_SOL.CODIGOS - 1] = v.codigos.length;
    fila[COL_SOL.TIPO_SOL - 1] = v.tipoSolicitud;
    fila[COL_SOL.ORIGEN - 1] = v.origen;
    sh.appendRow(fila);

    registrarRespuestasPmo_(numero, respuestas, archivo.getUrl(), ahora);
    registrarCodigos_(numero, v.codigos);
    if (v.tipoSolicitud === 'Nuevo formato') registrarFormatos_(numero, v.codigos, ahora, v);
    registrarHistorial_(numero, 'Solicitud', 'Creada',
      v.tipoSolicitud + (v.origen ? ' (desde ' + v.origen + ')' : '') + ' · Proyecto: ' + proyecto + ' · ' +
      v.codigos.length + ' código(s) · Destino: ' + v.destino +
      ' · Embalaje especial: ' + v.embalaje, usuario, ahora);
    SpreadsheetApp.flush();

    return {
      numero: numero,
      factibilidadUrl: archivo.getUrl(),
      carpetaUrl: carpeta.getUrl(),
      solicitudes: listarSolicitudes_()
    };
  } finally {
    lock.releaseLock();
  }
}

/** Valida los datos del formulario (crear y editar). */
function validarDatos_(datos) {
  datos = datos || {};
  const v = {
    proyecto: limpiar_(datos.proyecto),
    solicitante: limpiar_(datos.solicitante),
    destino: normalizarDestino_(datos.destino),
    embalaje: limpiar_(datos.embalaje),
    embalajeDetalle: String(datos.embalajeDetalle || '').trim(),
    tipoSolicitud: limpiar_(datos.tipoSolicitud) || TIPOS_SOLICITUD[0],
    origen: limpiar_(datos.origen),
    produccion: ''
  };
  if (TIPOS_SOLICITUD.indexOf(v.tipoSolicitud) < 0) throw new Error('Tipo de solicitud no válido: ' + v.tipoSolicitud);
  v.exportacion = v.destino.indexOf('Exportación') >= 0 ? 'Sí' : 'No';
  if (!v.proyecto) throw new Error('Debes indicar el nombre del proyecto.');
  if (!v.solicitante) throw new Error('Debes indicar el nombre del solicitante.');
  if (!v.destino) throw new Error('Selecciona el destino del producto (Nacional, Exportación o ambos).');
  if (['Sí', 'No'].indexOf(v.embalaje) < 0) throw new Error('Indica si la solicitud requiere embalaje especial.');
  if (v.embalaje === 'Sí' && !v.embalajeDetalle) throw new Error('Indica el detalle del embalaje especial que se necesita.');
  if (v.embalaje !== 'Sí') v.embalajeDetalle = '';
  // Códigos solicitados (compatibilidad: un solo material en la raíz de `datos`)
  const lista = Array.isArray(datos.codigos) && datos.codigos.length ? datos.codigos
    : (datos.material ? [{ material: datos.material, tipo: datos.tipo, subfamilia: datos.subfamilia, respuestas: datos.respuestas }] : []);
  if (!lista.length) throw new Error('Agrega al menos un código a la solicitud.');
  if (lista.length > MAX_CODIGOS) throw new Error('Una solicitud admite hasta ' + MAX_CODIGOS + ' códigos.');
  const destinos = v.destino.split(' y ');
  v.codigos = lista.map(function (c, i) {
    return validarCodigo_(c, i + 1, destinos, LIBRES_POR_TIPO[v.tipoSolicitud] || [], v.tipoSolicitud);
  });
  v.mat = validarMaterial_(v.codigos[0].material, v.codigos[0].tipo, v.codigos[0].subfamilia);
  // Respuestas generales del PMO (destino y embalaje especial)
  v.respuestas = conDestino_([], v.destino, v.embalaje, v.embalajeDetalle);
  return v;
}

/** Valida un código: material contra Reglas y preguntas del PMO. Devuelve el código guardable. */
function validarCodigo_(c, n, destinos, libres, tipoSolicitud) {
  c = c || {};
  const etiqueta = 'Código ' + n;
  let mat;
  try {
    mat = validarMaterial_(c.material, c.tipo, c.subfamilia);
  } catch (e) {
    throw new Error(etiqueta + ': ' + e.message);
  }
  // Familia, Sustrato y Acabado deben corresponder al material según Reglas
  const entrada = Object.assign({}, c.respuestas || {});
  entrada.familia = mat.fam;
  entrada.sustrato = sustratoDe_(mat);
  if (mat.acabados.length === 1) entrada.acabado = mat.acabados[0];
  if (mat.acabados.length && entrada.acabado && mat.acabados.indexOf(String(entrada.acabado).trim()) < 0) {
    throw new Error(etiqueta + ': el acabado "' + entrada.acabado + '" no corresponde a ' + mat.d + ' / ' + mat.t + ' / ' +
      mat.s + ' según Reglas. Acabados válidos: ' + mat.acabados.join(', ') + '.');
  }
  entrada.tipoProductoPmo = tipoProductoDe_(mat, entrada.acabado);
  const valores = {};
  validarRespuestas_(PREGUNTAS_PMO, entrada, etiqueta, { desnudo: mat.g === 'C', libres: libres || [], tipoSolicitud: tipoSolicitud })
    .forEach(function (r) { valores[r.id] = r.respuesta; });
  const existentes = codigosExistentes_(mat, valores);
  if (existentes.length) {
    throw new Error(etiqueta + ': el código ya existe en ' + CONFIG.HOJAS.BASE_DATOS + ': ' + existentes.map(function (x) {
      return x.material + ' (' + x.texto + ')';
    }).join(', ') + '. No es necesario solicitarlo.');
  }
  return {
    item: n, material: mat.d, tipo: mat.t, subfamilia: mat.s, valores: valores,
    empaquetados: validarEmpaquetados_(c.empaquetados, destinos, etiqueta)
  };
}

/* ============================================================================
 *  Códigos existentes (hoja BaseDatos)
 *  Un código pedido "ya existe" si en BaseDatos hay una fila que coincide en:
 *  TpMt, Familia, Subfamilia, Grupo (Crudo/Recubierto), Acabado, Espesor,
 *  Formato (ancho x largo), Color-Diseño-Especie y, si la fila la tiene, Textura.
 *  Los textos se comparan sin mayúsculas, tildes, espacios dobles, letras
 *  repetidas ni "s" final ("Melamina 2 Caras" = "Melamina 2 Cara",
 *  "Hidrorresistente" = "Hidroresistente"; "Lijado/Lijado" = "Lijado").
 *  Origen, Marca, Calidad, Emisión y Centro no se comparan: la solicitud no los pide.
 * ========================================================================== */

let _baseDatos = null;

/** Texto comparable: sin tildes, minúsculas, sin espacios dobles, sin letras repetidas ni "s" final por palabra. */
function normTxt_(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\s+/g, ' ').trim().split(' ').map(function (w) {
      return w.replace(/(.)\1+/g, '$1').replace(/s$/, '');
    }).join(' ');
}

/** "Lijado/Lijado" → "lijado"; "Lijado/Sin Lijar" → "lijado sin lijar". */
function normAcabado_(v) {
  const partes = String(v || '').split('/').map(normTxt_).filter(String);
  return partes.every(function (x) { return x === partes[0]; }) ? (partes[0] || '') : partes.join(' ');
}

function numero_(v) {
  const m = String(v == null ? '' : v).replace(',', '.').match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : NaN;
}

/** "ME2 - Melamina 2 Cara" → "Melamina 2 Cara" (despues); "Liso - L" → "Liso" (antes). */
function parteDe_(v, despues) {
  const t = String(v || '');
  const i = t.indexOf(' - ');
  if (i < 0) return t;
  return despues ? t.slice(i + 3) : t.slice(0, i);
}

/** Filas de BaseDatos ya normalizadas (se leen una vez por ejecución). */
function baseDatos_() {
  if (_baseDatos) return _baseDatos;
  _baseDatos = [];
  const sh = ss_().getSheetByName(CONFIG.HOJAS.BASE_DATOS);
  if (!sh || sh.getLastRow() < 2) return _baseDatos;
  const valores = sh.getRange(1, 1, sh.getLastRow(), Math.max(sh.getLastColumn(), 17)).getValues();
  const enc = valores[0].map(normTxt_);
  function col(nombre) { const k = normTxt_(nombre); return enc.findIndex(function (h) { return h && h.indexOf(k) === 0; }); }
  const c = {
    material: col('Material'), texto: col('Texto breve'), tp: col('TpMt'), fam: col('Familia de Producto'),
    sub: col('Subfamilia de Producto'), grupo: col('Grupo de Producto'), acab: col('Acabado de Producto'),
    esp: col('Espesor de Producto'), formato: col('Formato de Producto'), color: col('Color-Diseño'),
    textura: col('Textura de Producto')
  };
  if (c.material < 0 || c.tp < 0 || c.formato < 0) {
    console.warn('La hoja ' + CONFIG.HOJAS.BASE_DATOS + ' no tiene las columnas esperadas.');
    return _baseDatos;
  }
  const vistos = {};
  for (let i = 1; i < valores.length; i++) {
    const r = valores[i];
    const material = limpiar_(r[c.material]);
    if (!material) continue;
    const f = String(r[c.formato] || '').toUpperCase().split('X');
    const fila = {
      material: material, texto: c.texto >= 0 ? limpiar_(r[c.texto]) : '',
      tp: norm_(r[c.tp]), fam: c.fam >= 0 ? normTxt_(r[c.fam]) : '', sub: c.sub >= 0 ? normTxt_(r[c.sub]) : '',
      grupo: c.grupo >= 0 ? normTxt_(r[c.grupo]) : '', acab: c.acab >= 0 ? normAcabado_(r[c.acab]) : '',
      esp: c.esp >= 0 ? numero_(r[c.esp]) : NaN, ancho: numero_(f[0]), largo: numero_(f[1]),
      color: c.color >= 0 ? normTxt_(r[c.color]) : '', textura: c.textura >= 0 ? normTxt_(r[c.textura]) : ''
    };
    // la misma fila se repite por centro (Ce.): basta una
    const k = [fila.material, fila.tp, fila.fam, fila.sub, fila.grupo, fila.acab, fila.esp, fila.ancho, fila.largo,
      fila.color, fila.textura].join('|');
    if (vistos[k]) continue;
    vistos[k] = true;
    _baseDatos.push(fila);
  }
  return _baseDatos;
}

/**
 * Códigos de BaseDatos que coinciden con un código pedido (material de Reglas + respuestas del PMO).
 * Devuelve [{ material, texto }] (sin repetir), o [] si faltan datos para comparar.
 */
function codigosExistentes_(mat, valores) {
  const desnudo = mat.g === 'C';
  const x = {
    tp: norm_(mat.t), fam: normTxt_(parteDe_(mat.fam, true)), sub: normTxt_(mat.sn),
    grupo: desnudo ? 'crudo' : (mat.g === 'R' ? 'recubierto' : ''),
    acab: normAcabado_(parteDe_(valores.acabado, true)), esp: numero_(valores.espesor),
    ancho: numero_(valores.ancho), largo: numero_(valores.largo),
    color: desnudo ? 'desnudo' : normTxt_(parteDe_(valores.diseno, false)),
    textura: desnudo ? '' : normTxt_(parteDe_(valores.textura, false))
  };
  if (!x.tp || isNaN(x.esp) || isNaN(x.ancho) || isNaN(x.largo) || !x.color) return [];
  const encontrados = [];
  baseDatos_().forEach(function (r) {
    if (r.tp !== x.tp || r.esp !== x.esp || r.ancho !== x.ancho || r.largo !== x.largo) return;
    if (r.fam !== x.fam || r.sub !== x.sub || r.acab !== x.acab || r.color !== x.color) return;
    if (x.grupo && ['crudo', 'recubierto'].indexOf(r.grupo) >= 0 && r.grupo !== x.grupo) return;
    if (r.textura && x.textura && r.textura !== x.textura) return;
    if (!encontrados.some(function (e) { return e.material === r.material; })) {
      encontrados.push({ material: r.material, texto: r.texto });
    }
  });
  return encontrados.slice(0, 5);
}

/**
 * Verificación desde el formulario (mientras se completa un código): devuelve los códigos de BaseDatos
 * que coinciden, o [] si aún faltan datos. No lanza errores por datos incompletos.
 */
function verificarCodigoExistente(c) {
  c = c || {};
  let mat;
  try { mat = validarMaterial_(c.material, c.tipo, c.subfamilia); } catch (e) { return []; }
  const v = Object.assign({}, c.respuestas || {});
  if (mat.acabados.length === 1) v.acabado = mat.acabados[0];
  return codigosExistentes_(mat, v);
}

/**
 * Empaquetados de un código: [{ destino, empaquetado, piezas }]. Se pueden indicar varios; cada uno con un
 * destino de la solicitud, un empaquetado del catálogo y una cantidad de piezas. Las filas vacías se ignoran.
 */
function validarEmpaquetados_(lista, destinos, etiqueta) {
  return (Array.isArray(lista) ? lista : []).map(function (e) {
    return { destino: limpiar_(e && e.destino), empaquetado: limpiar_(e && e.empaquetado), piezas: limpiar_(e && e.piezas) };
  }).filter(function (e) { return e.empaquetado || e.piezas; }).map(function (e) {
    if (destinos.indexOf(e.destino) < 0) throw new Error(etiqueta + ': el empaquetado debe indicar un destino de la solicitud (' + destinos.join(' / ') + ').');
    if (CATALOGOS.empaquetado.indexOf(e.empaquetado) < 0) throw new Error(etiqueta + ': elige el empaquetado (' + e.destino + ') del catálogo.');
    if (e.empaquetado.charAt(0) !== (e.destino === 'Exportación' ? 'E' : 'N')) {
      throw new Error(etiqueta + ': el empaquetado ' + e.empaquetado + ' no es de ' + e.destino + '.');
    }
    const n = Number(String(e.piezas).replace(',', '.'));
    if (!(n > 0) || Math.floor(n) !== n) throw new Error(etiqueta + ': la cantidad de piezas (' + e.destino + ') debe ser un número entero mayor que 0.');
    e.piezas = String(n);
    return e;
  });
}

/** Empaquetados como texto, una línea por empaquetado: "Exportación · EV / Exportación Vertical · 50 pzas". */
function textoEmpaquetados_(lista) {
  return (lista || []).map(function (e) { return e.destino + ' · ' + e.empaquetado + ' · ' + e.piezas + ' pzas'; }).join('\n');
}

function leerTextoEmpaquetados_(texto) {
  return String(texto || '').split('\n').map(function (l) { return l.split(' · '); })
    .filter(function (p) { return p.length >= 2 && p[1]; })
    .map(function (p) { return { destino: p[0], empaquetado: p[1], piezas: String(p[2] || '').replace(/\s*pzas?$/, '') }; });
}

/* ============================================================================
 *  Editar solicitud (sólo PMO, en cualquier etapa)
 *  Si la solicitud ya pasó la aprobación del PMO, vuelve a la primera
 *  liberación y se reinician todas las aprobaciones posteriores.
 * ========================================================================== */

function editarSolicitud(numero, datos) {
  const usuario = usuarioActual_();
  if (!puede_(usuario, 'PMO')) {
    throw new Error('Sólo el PMO (' + etapa_('PMO').emails.join(', ') + ') puede editar solicitudes.');
  }
  const v = validarDatos_(datos);

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let destino = null;
  let datosCorreo;
  try {
    const sh = hoja_(CONFIG.HOJAS.SOLICITUDES, ENC_SOL);
    const fila = buscarFila_(sh, numero);
    if (!fila) throw new Error('No existe la solicitud ' + numero);
    const r = sh.getRange(fila, 1, 1, ENC_SOL.length).getValues()[0];
    const ahora = new Date();

    // Cambios (para el historial)
    const antes = {
      Proyecto: r[COL_SOL.PROYECTO - 1], Solicitante: r[COL_SOL.SOLICITANTE - 1],
      'Destino': destinoFila_(r), 'Embalaje especial': r[COL_SOL.EMBALAJE - 1] || '',
      'Detalle embalaje': r[COL_SOL.EMBALAJE_DET - 1] || '',
      'Tipo de solicitud': r[COL_SOL.TIPO_SOL - 1] || TIPOS_SOLICITUD[0]
    };
    const despues = {
      Proyecto: v.proyecto, Solicitante: v.solicitante, 'Destino': v.destino, 'Embalaje especial': v.embalaje,
      'Detalle embalaje': v.embalajeDetalle,
      'Tipo de solicitud': v.tipoSolicitud
    };
    const cambios = Object.keys(antes).filter(function (k) { return String(antes[k]) !== String(despues[k]); })
      .map(function (k) { return k + ': ' + antes[k] + ' → ' + despues[k]; })
      .concat(cambiosCodigos_(codigosSolicitud_(numero, r, leerCodigos_(), leerFactibilidad_()), v.codigos));

    // Archivo y carpeta
    const carpeta = carpetaProyecto_(v.solicitante, v.proyecto);
    const archivo = actualizarArchivoFactibilidad_(r[COL_SOL.FACTIBILIDAD - 1], carpeta, {
      numero: numero, proyecto: v.proyecto, solicitante: v.solicitante, correo: r[COL_SOL.CORREO - 1] || usuario,
      fecha: r[COL_SOL.FECHA - 1], editado: ahora, material: v.mat, codigos: v.codigos,
      tipoSolicitud: v.tipoSolicitud, origen: r[COL_SOL.ORIGEN - 1] || '',
      respuestas: respuestasArchivo_(v.respuestas, leerFactibilidad_()[numero], v.codigos),
      exportacion: v.exportacion, embalaje: v.embalaje, embalajeDetalle: v.embalajeDetalle, destino: v.destino
    });

    // Datos de la solicitud
    r[COL_SOL.MATERIAL - 1] = seguro_(v.mat.d);
    r[COL_SOL.TIPO - 1] = v.mat.t;
    r[COL_SOL.SUBFAMILIA - 1] = v.mat.s;
    r[COL_SOL.SOLICITANTE - 1] = seguro_(v.solicitante);
    r[COL_SOL.PROYECTO - 1] = seguro_(v.proyecto);
    r[COL_SOL.EXPORTACION - 1] = v.exportacion;
    r[COL_SOL.DESTINO - 1] = v.destino;
    r[COL_SOL.EMBALAJE - 1] = v.embalaje;
    r[COL_SOL.EMBALAJE_DET - 1] = seguro_(v.embalajeDetalle);
    r[COL_SOL.CODIGOS - 1] = v.codigos.length;
    r[COL_SOL.TIPO_SOL - 1] = v.tipoSolicitud;
    r[COL_SOL.FACTIBILIDAD - 1] = archivo.getUrl();
    r[COL_SOL.CARPETA - 1] = carpeta.getUrl();
    r[COL_SOL.ACTUALIZADO - 1] = ahora;

    // Reinicio del flujo
    const flags = flagsFila_(r);
    const pasoActual = pasoActualFila_(r);
    const materialTxt = materialResumen_(v.codigos);
    // En sus dos instancias el PMO edita sin reiniciar; en cualquier otro paso (o cancelada) vuelve al análisis del PMO
    const propuestaPak = pasoActual === 'OP_PORTUARIAS' && estadoEtapa_(etapa_('OP_PORTUARIAS'), numero, r) === 'Propone otro PAK';
    if (propuestaPak) {
      // El PMO corrige el empaquetado: vuelve a revisión de Operaciones Portuarias sin reiniciar el flujo
      upsertEtapa_(etapa_('OP_PORTUARIAS'), numero, materialTxt, archivo.getUrl(), 'Pendiente', 'PAK actualizado por el PMO',
        etapa_('OP_PORTUARIAS').emails.join(', '), ahora);
      r[COL_SOL.ESTADO - 1] = 'En Operaciones Portuarias · PAK actualizado';
    } else if (pasoActual !== 'PMO' && pasoActual !== 'PMO_VALIDACION') {
      destino = paso_('PMO');
      r[COL_SOL.ESTADO_PMO - 1] = estadoInicial_(etapa_('PMO'));
      r[COL_SOL.COMENTARIO_PMO - 1] = '';   // el motivo anterior (ej. cancelación) no se arrastra
      r[COL_SOL.ETAPA - 1] = 'PMO';
      r[COL_SOL.ESTADO - 1] = 'En PMO · editada por PMO';
      ETAPAS.forEach(function (e) {
        if (!e.hoja) return;
        if (buscarFila_(hoja_(e.hoja, ENC_ETAPA), numero)) {
          upsertEtapa_(e, numero, materialTxt, archivo.getUrl(), 'Reiniciado', '', '', ahora);
        }
      });
    }
    sh.getRange(fila, 1, 1, ENC_SOL.length).setValues([r]);

    registrarRespuestasPmo_(numero, v.respuestas, archivo.getUrl(), ahora);
    registrarCodigos_(numero, v.codigos);
    if (v.tipoSolicitud === 'Nuevo formato') registrarFormatos_(numero, v.codigos, ahora, v);
    registrarHistorial_(numero, 'PMO', 'Editada',
      (cambios.length ? cambios.join(' · ') : 'Sin cambios') +
      (destino ? ' · Vuelve a ' + destino.nombre : ''), usuario, ahora);
    SpreadsheetApp.flush();

    datosCorreo = {
      numero: numero, proyecto: v.proyecto, material: materialTxt, factUrl: archivo.getUrl(),
      etapa: 'PMO', estado: 'Editada', comentario: cambios.join('\n'), usuario: usuario
    };
  } finally {
    lock.releaseLock();
  }

  return listarSolicitudes_();
}

/* ============================================================================
 *  Respuesta de factibilidad (T&D)
 * ========================================================================== */

function responderFactibilidad(numero, entrada) {
  const usuario = usuarioActual_();
  const tyd = etapa_('TYD');
  if (!puede_(usuario, 'TYD')) {
    throw new Error('Sólo T&D (' + (tyd.emails.join(', ') || 'sin definir') + ') puede responder la factibilidad.');
  }
  entrada = entrada || {};

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = hoja_(CONFIG.HOJAS.SOLICITUDES, ENC_SOL);
    const fila = buscarFila_(sh, numero);
    if (!fila) throw new Error('No existe la solicitud ' + numero);
    const r = sh.getRange(fila, 1, 1, ENC_SOL.length).getValues()[0];
    if (pasoActualFila_(r) !== tyd.paso) {
      throw new Error('La factibilidad sólo se responde cuando la solicitud está en ' + paso_(tyd.paso).nombre + '.');
    }
    const estTyd = estadoEtapa_(tyd, numero, r);
    if (completado_(tyd, estTyd) || accionDe_(tyd, estTyd).tipo === 'listo') {
      throw new Error('T&D ya aprobó la factibilidad de ' + numero + '; no se puede modificar (salvo que el PMO la devuelva).');
    }

    const ahora = new Date();
    const url = r[COL_SOL.FACTIBILIDAD - 1];
    // La factibilidad es por código: entrada = { codigos: { item: { idPregunta: valor } } }
    // (compatibilidad: respuestas sueltas se aplican a todos los códigos)
    const codigos = codigosSolicitud_(numero, r, leerCodigos_(), leerFactibilidad_());
    const porCodigo = codigos.map(function (c) {
      const resp = entrada.codigos ? entrada.codigos[c.item] : entrada;
      if (!resp) throw new Error('Falta la factibilidad del código ' + c.item + '.');
      return { item: c.item, material: c.material, respuestas: validarRespuestas_(PREGUNTAS_FACTIBILIDAD, resp, 'Código ' + c.item) };
    });
    registrarFactibilidadCodigos_(numero, porCodigo, usuario, url, ahora);

    // Reescribe el archivo con la solicitud del PMO + la respuesta de T&D
    const mat = regenerarArchivo_(numero, r);
    if (estadoEtapa_(tyd, numero, r) === 'Pendiente') {
      upsertEtapa_(tyd, numero, textoMaterial_(mat.d, mat.t, mat.s), url, 'En revisión',
        'Factibilidad respondida', usuario, ahora);
    }
    sh.getRange(fila, COL_SOL.ACTUALIZADO).setValue(ahora);
    registrarHistorial_(numero, 'T&D', 'Factibilidad respondida', '', usuario, ahora);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return listarSolicitudes_();
}

/* ============================================================================
 *  Adjuntos (archivos y fotos)
 * ========================================================================== */

/**
 * Sube un archivo a <carpeta del proyecto>/Adjuntos y lo registra en la hoja Adjuntos.
 * archivo = { nombre, tipo, datos (base64) }
 */
function subirAdjunto(numero, etapaId, archivo) {
  const usuario = usuarioActual_();
  const etapa = etapa_(etapaId);
  if (!etapa || ETAPAS_ADJUNTOS.indexOf(etapaId) < 0) throw new Error('No se pueden adjuntar archivos en esta etapa.');
  if (!puede_(usuario, etapaId)) throw new Error('No tienes permiso para adjuntar archivos como ' + etapa.nombre + '.');
  if (!archivo || !archivo.datos || !archivo.nombre) throw new Error('Archivo vacío.');

  const bytes = Utilities.base64Decode(archivo.datos);
  if (bytes.length > MAX_ADJUNTO_MB * 1024 * 1024) {
    throw new Error('"' + archivo.nombre + '" supera el máximo de ' + MAX_ADJUNTO_MB + ' MB.');
  }

  const sh = hoja_(CONFIG.HOJAS.SOLICITUDES, ENC_SOL);
  const fila = buscarFila_(sh, numero);
  if (!fila) throw new Error('No existe la solicitud ' + numero);
  const r = sh.getRange(fila, 1, 1, ENC_SOL.length).getValues()[0];
  if (etapaId !== 'PMO' && pasoActualFila_(r) !== etapa.paso) {
    throw new Error(etapa.nombre + ' sólo puede adjuntar archivos mientras la solicitud está en su etapa.');
  }
  if (etapaId !== 'PMO') {
    const est = estadoEtapa_(etapa, numero, r);
    if (completado_(etapa, est) || accionDe_(etapa, est).tipo === 'listo') {
      throw new Error(etapa.nombre + ' ya envió su información; no se pueden agregar archivos.');
    }
  }

  const m = String(r[COL_SOL.CARPETA - 1] || '').match(/folders\/([-\w]{10,})/);
  const carpetaProyecto = m ? DriveApp.getFolderById(m[1])
    : carpetaProyecto_(r[COL_SOL.SOLICITANTE - 1], r[COL_SOL.PROYECTO - 1]);
  const carpeta = obtenerOCrearCarpeta_(carpetaProyecto, 'Adjuntos');
  const nombre = numero + ' - ' + etapa.nombre.replace(/[&]/g, 'y') + ' - ' + nombreSeguro_(archivo.nombre);
  const file = carpeta.createFile(Utilities.newBlob(bytes, archivo.tipo || 'application/octet-stream', nombre));

  const ahora = new Date();
  hoja_(CONFIG.HOJAS.ADJUNTOS, ENC_ADJUNTOS).appendRow([
    ahora, numero, etapa.nombre, seguro_(archivo.nombre), file.getMimeType(), file.getUrl(), file.getId(), usuario
  ]);
  registrarHistorial_(numero, etapa.nombre, 'Adjuntó archivo', archivo.nombre, usuario, ahora);
  return {
    fecha: fecha_(ahora), etapa: etapa.nombre, nombre: archivo.nombre, tipo: file.getMimeType(),
    url: file.getUrl(), id: file.getId(), usuario: usuario
  };
}

function leerAdjuntos_() {
  const sh = ss_().getSheetByName(CONFIG.HOJAS.ADJUNTOS);
  const mapa = {};
  if (!sh || sh.getLastRow() < 2) return mapa;
  sh.getRange(2, 1, sh.getLastRow() - 1, ENC_ADJUNTOS.length).getValues().forEach(function (r) {
    const num = String(r[1]).trim();
    if (!num) return;
    (mapa[num] = mapa[num] || []).push({
      fecha: fecha_(r[0]), etapa: String(r[2]), nombre: String(r[3]), tipo: String(r[4]),
      url: String(r[5]), id: String(r[6]), usuario: String(r[7])
    });
  });
  return mapa;
}

/* ============================================================================
 *  Tareas del PMO (procesos, tareas, consultas, validaciones con fecha)
 * ========================================================================== */

/** El PMO agrega una tarea con fecha a la solicitud. t = { tipo, descripcion, fecha (yyyy-mm-dd), responsable } */
function agregarTarea(numero, t) {
  const usuario = usuarioActual_();
  if (!puede_(usuario, 'PMO')) throw new Error('Sólo el PMO puede agregar tareas.');
  t = t || {};
  const tipo = limpiar_(t.tipo), desc = String(t.descripcion || '').trim(), fecha = limpiar_(t.fecha);
  const responsable = lower_(t.responsable || '');
  if (TIPOS_TAREA.indexOf(tipo) < 0) throw new Error('Tipo de tarea no válido.');
  if (!desc) throw new Error('Describe la tarea.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Indica la fecha de la tarea.');
  if (responsable && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(responsable)) throw new Error('El responsable debe ser un correo.');
  const sh = hoja_(CONFIG.HOJAS.SOLICITUDES, ENC_SOL);
  const fila = buscarFila_(sh, numero);
  if (!fila) throw new Error('No existe la solicitud ' + numero);

  const ahora = new Date();
  const id = 'T' + ahora.getTime() + Math.floor(Math.random() * 1000);
  hoja_(CONFIG.HOJAS.TAREAS, ENC_TAREAS).appendRow([id, numero, tipo, seguro_(desc), fecha, responsable, 'Pendiente', usuario, ahora, '', '']);
  registrarHistorial_(numero, 'PMO', tipo + ' agregada', desc + ' · ' + fecha + (responsable ? ' · ' + responsable : ''), usuario, ahora);
  if (responsable) {
    const r = sh.getRange(fila, 1, 1, ENC_SOL.length).getValues()[0];
    notificar_([responsable], '[' + numero + '] ' + tipo + ' asignada para el ' + fecha, {
      numero: numero, proyecto: r[COL_SOL.PROYECTO - 1], material: String(r[COL_SOL.MATERIAL - 1]),
      factUrl: r[COL_SOL.FACTIBILIDAD - 1], etapa: tipo, estado: 'Pendiente · ' + fecha, comentario: desc, usuario: usuario
    }, 'El PMO te asignó una <b>' + tipo.toLowerCase() + '</b> con fecha <b>' + fecha + '</b>.');
  }
  return listarSolicitudes_();
}

/** Marca una tarea como Hecha / Pendiente (PMO o su responsable) o la elimina (sólo PMO). */
function actualizarTarea(id, accion) {
  const usuario = usuarioActual_();
  const sh = hoja_(CONFIG.HOJAS.TAREAS, ENC_TAREAS);
  const fila = buscarFila_(sh, id);
  if (!fila) throw new Error('La tarea ya no existe.');
  const r = sh.getRange(fila, 1, 1, ENC_TAREAS.length).getValues()[0];
  const esPmo = puede_(usuario, 'PMO');
  const ahora = new Date();
  if (accion === 'eliminar') {
    if (!esPmo) throw new Error('Sólo el PMO puede eliminar tareas.');
    sh.deleteRow(fila);
    registrarHistorial_(r[1], 'PMO', r[2] + ' eliminada', r[3], usuario, ahora);
  } else if (accion === 'hecha' || accion === 'pendiente') {
    if (!esPmo && lower_(r[5]) !== usuario) throw new Error('Sólo el PMO o el responsable pueden cambiar esta tarea.');
    const hecha = accion === 'hecha';
    sh.getRange(fila, 7, 1, 5).setValues([[hecha ? 'Hecha' : 'Pendiente', r[7], r[8], hecha ? usuario : '', hecha ? ahora : '']]);
    registrarHistorial_(r[1], 'PMO', r[2] + (hecha ? ' cerrada' : ' reabierta'), r[3], usuario, ahora);
  } else {
    throw new Error('Acción no válida.');
  }
  return listarSolicitudes_();
}

function leerTareas_() {
  const sh = ss_().getSheetByName(CONFIG.HOJAS.TAREAS);
  const mapa = {};
  if (!sh || sh.getLastRow() < 2) return mapa;
  sh.getRange(2, 1, sh.getLastRow() - 1, ENC_TAREAS.length).getValues().forEach(function (r) {
    const num = String(r[1]).trim();
    if (!num || !r[0]) return;
    const f = r[4] instanceof Date ? Utilities.formatDate(r[4], CONFIG.ZONA_HORARIA, 'yyyy-MM-dd') : String(r[4]);
    (mapa[num] = mapa[num] || []).push({
      id: String(r[0]), tipo: String(r[2]), descripcion: String(r[3]), fecha: f, responsable: String(r[5]),
      estado: String(r[6]), creadaPor: String(r[7]), cerradaPor: String(r[9]), cerrada: fecha_(r[10])
    });
  });
  Object.keys(mapa).forEach(function (k) { mapa[k].sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; }); });
  return mapa;
}

/* ============================================================================
 *  Cambiar estado de una etapa
 * ========================================================================== */

function actualizarEtapa(numero, etapaId, estado, comentario, extras) {
  extras = extras || {};
  const usuario = usuarioActual_();
  const etapa = etapa_(etapaId);
  if (!etapa) throw new Error('Etapa desconocida: ' + etapaId);

  const accionPrevia = accionDe_(etapa, estado);
  const rolNecesario = accionPrevia.rol || etapaId;
  if (!puede_(usuario, rolNecesario)) {
    throw new Error(accionPrevia.rol ? 'Sólo ' + etapa_(accionPrevia.rol).nombre + ' puede marcar "' + estado + '" en ' + etapa.nombre + '.'
      : 'No tienes permiso para modificar la etapa ' + etapa.nombre + '. Responsable: ' + (etapa.emails.join(', ') || 'sin definir'));
  }
  if ((etapa.estados || ESTADOS).indexOf(estado) < 0) throw new Error('Estado no válido para ' + etapa.nombre + ': ' + estado);
  comentario = String(comentario || '').trim();
  const accion = accionDe_(etapa, estado);
  if ((accion.tipo === 'rechazar' || accion.tipo === 'cancelar' || accion.requiereComentario) && !comentario) {
    throw new Error('Debes dejar un comentario (motivo) para "' + estado + '".');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let siguiente = null;
  let finalizada = false;
  let cancelada = false;
  let esperaPmo = false;
  let datosCorreo;
  try {
    const sh = hoja_(CONFIG.HOJAS.SOLICITUDES, ENC_SOL);
    const fila = buscarFila_(sh, numero);
    if (!fila) throw new Error('No existe la solicitud ' + numero);
    const r = sh.getRange(fila, 1, 1, ENC_SOL.length).getValues()[0];
    const flags = flagsFila_(r);
    const pasoActual = pasoActualFila_(r);

    if (pasoActual === ETAPA_FINALIZADA) throw new Error('La solicitud ' + numero + ' ya está finalizada.');
    if (pasoActual === PASO_CANCELADA) throw new Error('La solicitud ' + numero + ' está cancelada. El PMO puede reabrirla editándola.');
    if (!aplica_(etapa, flags)) throw new Error('La etapa ' + etapa.nombre + ' no aplica a la solicitud ' + numero + '.');
    if (etapa.paso !== pasoActual) {
      const p = paso_(pasoActual);
      throw new Error('La solicitud ' + numero + ' se encuentra en ' + (p ? p.nombre : pasoActual) +
        '. Aún no puedes modificar ' + etapa.nombre + '.');
    }
    if (completado_(etapa, estadoEtapa_(etapa, numero, r))) {
      throw new Error(etapa.nombre + ' ya completó su parte en la solicitud ' + numero + '.');
    }
    const estadoPrevio = estadoEtapa_(etapa, numero, r);
    if (accion.requiereEstado && [].concat(accion.requiereEstado).indexOf(estadoPrevio) < 0) {
      throw new Error('"' + estado + '" sólo se puede marcar cuando ' + etapa.nombre + ' dejó la solicitud en "' +
        [].concat(accion.requiereEstado)[0] + '".');
    }
    // Cuando el área ya envió al PMO, sólo el PMO puede cambiar el estado (no se modifica la info enviada)
    if (accionDe_(etapa, estadoPrevio).tipo === 'listo' && !accion.rol) {
      throw new Error(etapa.nombre + ' ya envió la solicitud al PMO; no se puede modificar hasta que el PMO la devuelva.');
    }
    if (etapa.id === 'TYD' && (accion.tipo === 'aprobar' || accion.tipo === 'listo')) {
      const f = leerFactibilidad_()[numero];
      const faltan = codigosSolicitud_(numero, r, leerCodigos_(), leerFactibilidad_())
        .filter(function (c) { return !factCodigo_(f, c.item); }).map(function (c) { return c.item; });
      if (faltan.length) throw new Error('Antes de aprobar, T&D debe registrar la factibilidad del código ' + faltan.join(', ') + '.');
    }
    if (accion.requiereEmpaquetados) {
      // Cada código debe tener empaquetado y cantidad de piezas para cada destino
      const destinos = destinoFila_(r).split(' y ');
      const faltan = codigosSolicitud_(numero, r, leerCodigos_(), leerFactibilidad_()).filter(function (c) {
        return destinos.some(function (d) {
          return !c.empaquetados.some(function (e) { return e.destino === d && e.empaquetado && Number(e.piezas) > 0; });
        });
      }).map(function (c) { return c.item; });
      if (faltan.length) {
        throw new Error('Antes de solicitar la creación, completa el empaquetado y la cantidad de piezas (' +
          destinos.join(' y ') + ') del código ' + faltan.join(', ') + ' con "Editar solicitud".');
      }
    }

    const ahora = new Date();
    const materialTxt = materialResumen_(codigosSolicitud_(numero, r, leerCodigos_(), leerFactibilidad_()));
    const factUrl = r[COL_SOL.FACTIBILIDAD - 1];

    // Factibilidad: se bloquea cuando T&D la aprueba y se desbloquea si el PMO la devuelve
    if (etapa.id === 'TYD' && accion.tipo === 'listo') protegerArchivo_(factUrl);
    if (etapa.id === 'TYD' && estado === 'Devuelto por PMO') desprotegerArchivo_(factUrl);

    if (etapa.id === 'PMO') {
      sh.getRange(fila, COL_SOL.ESTADO_PMO, 1, 2).setValues([[estado, seguro_(comentario)]]);
      r[COL_SOL.ESTADO_PMO - 1] = estado;
    } else {
      upsertEtapa_(etapa, numero, materialTxt, factUrl, estado, comentario, usuario, ahora);
    }

    // Estado del paso (incluye etapas paralelas)
    const paso = paso_(pasoActual);
    const pendientes = paso.etapas.filter(function (e) {
      return e.id !== etapa.id && !completado_(e, estadoEtapa_(e, numero, r));
    });

    let estadoGlobal;
    let nuevoPaso = pasoActual;
    if (accion.tipo === 'aprobar' && !pendientes.length) {
      siguiente = accion.saltarA ? paso_(accion.saltarA) : siguientePaso_(pasoActual, flags);
      if (accion.saltarA) {
        // Las etapas que se saltan quedan como "Omitido"
        const lista = pasos_();
        const desde = lista.findIndex(function (p) { return p.id === pasoActual; });
        const hasta = lista.findIndex(function (p) { return p.id === accion.saltarA; });
        lista.slice(desde + 1, hasta).forEach(function (p) {
          p.etapas.forEach(function (e) {
            if (e.hoja) upsertEtapa_(e, numero, materialTxt, factUrl, 'Omitido', 'Omitida por ' + etapa.nombre + ' (' + estado + ')', usuario, ahora);
          });
        });
      }
      if (siguiente && siguiente.id === 'CODIFICACION') {
        const b = crearBriefing_(numero, r, usuario);
        if (b.url) {
          sh.getRange(fila, COL_SOL.BRIEFING).setValue(b.url); r[COL_SOL.BRIEFING - 1] = b.url;
          sh.getRange(fila, COL_SOL.BRIEFING_NUM).setValue(b.numero); r[COL_SOL.BRIEFING_NUM - 1] = b.numero;
        }
      }
      if (siguiente) {
        nuevoPaso = siguiente.id;
        siguiente.etapas.forEach(function (e) {
          upsertEtapa_(e, numero, materialTxt, factUrl, estadoInicial_(e), '', e.emails.join(', '), ahora);
        });
        estadoGlobal = 'En ' + siguiente.nombre;
      } else {
        finalizada = true;
        nuevoPaso = ETAPA_FINALIZADA;
        estadoGlobal = 'Finalizada';
      }
    } else if (accion.tipo === 'cancelar') {
      cancelada = true;
      nuevoPaso = PASO_CANCELADA;
      estadoGlobal = 'Cancelada por ' + etapa.nombre;
    } else if (accion.tipo === 'listo') {
      esperaPmo = true;
      estadoGlobal = 'En ' + paso.nombre + ' · esperando Aprobado PMO';
    } else if (accion.tipo === 'rechazar') {
      estadoGlobal = 'Rechazada en ' + etapa.nombre;
    } else if (accion.tipo === 'aprobar') {
      estadoGlobal = 'En ' + paso.nombre + ' · falta ' + pendientes.map(function (e) { return e.nombre; }).join(', ');
    } else {
      estadoGlobal = 'En ' + paso.nombre + (estado !== estadoInicial_(etapa) ? ' · ' + estado : '');
    }

    sh.getRange(fila, COL_SOL.ESTADO).setValue(estadoGlobal);
    sh.getRange(fila, COL_SOL.ETAPA).setValue(nuevoPaso);
    sh.getRange(fila, COL_SOL.ACTUALIZADO).setValue(ahora);
    registrarHistorial_(numero, etapa.nombre, estado, comentario, usuario, ahora);
    SpreadsheetApp.flush();

    datosCorreo = {
      numero: numero,
      proyecto: r[COL_SOL.PROYECTO - 1],
      material: materialTxt,
      factUrl: factUrl,
      etapa: etapa.nombre,
      estado: estado,
      comentario: comentario,
      usuario: usuario,
      correoSolicitante: r[COL_SOL.CORREO - 1],
      estadoGlobal: estadoGlobal
    };
  } finally {
    lock.releaseLock();
  }

  // Notificaciones (fuera del lock)
  if (esperaPmo) {
    notificar_(etapa_('PMO').emails, '[' + numero + '] ' + etapa.nombre + ' aprobó: falta Aprobado PMO', datosCorreo,
      '<b>' + etapa.nombre + '</b> aprobó la solicitud. Revísala y marca <b>Aprobado PMO</b> para que avance, o devuélvela.');
  } else if (accion.avisarPmo) {
    notificar_(etapa_('PMO').emails, '[' + numero + '] ' + etapa.nombre + ': ' + estado, datosCorreo,
      '<b>' + etapa.nombre + '</b> marcó <b>' + estado + '</b>. Revisa el comentario y corrige el empaquetado con "Editar solicitud".');
  } else if (estado === 'Devuelto por PMO') {
    notificar_(etapa.emails, '[' + numero + '] Devuelta por el PMO', datosCorreo,
      'El PMO devolvió la solicitud a <b>' + etapa.nombre + '</b>. Revisa el comentario.');
  } else if (siguiente) {
    const correos = [].concat.apply([], siguiente.etapas.map(function (e) { return e.emails; }));
    notificar_(correos, '[' + numero + '] Solicitud pendiente en ' + siguiente.nombre, datosCorreo,
      'Tienes una solicitud de material pendiente de revisión en <b>' + siguiente.nombre + '</b>.');
  } else if (finalizada || cancelada || accion.tipo === 'rechazar') {
    const destinatarios = etapa_('PMO').emails.concat(datosCorreo.correoSolicitante ? [datosCorreo.correoSolicitante] : []);
    notificar_(destinatarios, '[' + numero + '] ' + datosCorreo.estadoGlobal, datosCorreo,
      finalizada ? 'La solicitud completó todo el flujo y quedó <b>Finalizada</b>.'
        : cancelada ? 'La solicitud fue <b>cancelada</b> por el PMO.'
        : 'La solicitud fue <b>rechazada</b> en la etapa ' + etapa.nombre + '.');
  }

  return listarSolicitudes_();
}

/** Estado actual de una etapa para una solicitud (fila `r` de Solicitudes PMO). */
function estadoEtapa_(etapa, numero, r) {
  if (etapa.id === 'PMO') return String(r[COL_SOL.ESTADO_PMO - 1] || estadoInicial_(etapa));
  const sh = hoja_(etapa.hoja, ENC_ETAPA);
  const fila = buscarFila_(sh, numero);
  return fila ? String(sh.getRange(fila, COL_ETAPA.ESTADO).getValue() || 'Pendiente') : 'Pendiente';
}

/* ============================================================================
 *  Catálogo y validación de material (hoja Reglas)
 * ========================================================================== */


function getCatalogo_() {
  const cache = CacheService.getScriptCache();
  const enCache = cache.get('catalogo_reglas_v4');
  if (enCache) return JSON.parse(enCache);

  const sh = ss_().getSheetByName(CONFIG.HOJAS.REGLAS);
  if (!sh) throw new Error('No existe la hoja "' + CONFIG.HOJAS.REGLAS + '".');
  const ultima = sh.getLastRow();
  if (ultima < CONFIG.REGLAS_PRIMERA_FILA) return [];

  const valores = sh.getRange(CONFIG.REGLAS_PRIMERA_FILA, 1, ultima - CONFIG.REGLAS_PRIMERA_FILA + 1, 12).getValues();
  const vistos = {};
  const lista = [];
  let ultimaDescripcion = '';

  valores.forEach(function (r) {
    let d = limpiar_(r[0]);   // A  Descripción
    const t = limpiar_(r[4]); // E  Tipo Material (PT)
    const s = limpiar_(r[5]); // F  Subfamilia
    const sn = limpiar_(r[6]); // G  Nombre subfamilia
    if (!t) { ultimaDescripcion = ''; return; }   // filas de título de sección
    if (!d) d = ultimaDescripcion;                // celdas combinadas en A
    else ultimaDescripcion = d;
    if (!d) return;
    const famCod = limpiar_(r[2]), famNom = limpiar_(r[3]);              // C, D  Familia
    const acab = [limpiar_(r[9]), limpiar_(r[10])].filter(String).join(' - '); // J, K  Acabado
    const marca = [limpiar_(r[7]), limpiar_(r[8])].filter(String).join(' - ');  // H, I  Marca
    const k = clave_(d, t, s);
    let x = vistos[k];
    if (!x) {
      // g = GRUPO (columna L): "C" desnudo, "R" recubierto
      x = vistos[k] = { d: d, t: t, s: s, sn: sn, fam: [famCod, famNom].filter(String).join(' - '), acabados: [],
                        g: limpiar_(r[11]).toUpperCase(), marcas: {} };
      lista.push(x);
    }
    if (acab && x.acabados.indexOf(acab) < 0) x.acabados.push(acab);
    if (acab && marca && !x.marcas[acab]) x.marcas[acab] = marca;    // marca según el acabado
  });

  cache.put('catalogo_reglas_v4', JSON.stringify(lista), 600);
  return lista;
}

/** Limpia la caché del catálogo (ejecutar si se modifica la hoja Reglas). */
function refrescarCatalogo() {
  CacheService.getScriptCache().remove('catalogo_reglas_v4');
  CacheService.getScriptCache().remove('disenos_v1');
  CacheService.getScriptCache().remove('disenos_abrev_v1');
  _disenos = null;
  _abrevDisenos = null;
  return getCatalogo_().length;
}

function validarMaterial_(material, tipo, subfamilia) {
  const d = limpiar_(material), t = limpiar_(tipo), s = limpiar_(subfamilia);
  if (!d) throw new Error('Debes seleccionar el material (descripción).');
  if (!t) throw new Error('Debes seleccionar el tipo de material.');
  if (!s) throw new Error('Debes seleccionar la subfamilia.');

  const cat = getCatalogo_();
  const porDesc = cat.filter(function (x) { return norm_(x.d) === norm_(d); });
  if (!porDesc.length) {
    throw new Error('El material "' + d + '" no existe en la hoja Reglas.');
  }
  const porTipo = porDesc.filter(function (x) { return norm_(x.t) === norm_(t); });
  if (!porTipo.length) {
    throw new Error('El tipo de material "' + t + '" no corresponde a "' + d + '". Tipos válidos: ' +
      unicos_(porDesc.map(function (x) { return x.t; })).join(', ') + '.');
  }
  const exacto = porTipo.filter(function (x) { return norm_(x.s) === norm_(s); })[0];
  if (!exacto) {
    throw new Error('La subfamilia "' + s + '" no corresponde a "' + d + '" / ' + t + '. Subfamilias válidas: ' +
      unicos_(porTipo.map(function (x) { return x.s; })).join(', ') + '.');
  }
  return exacto;
}

/** `depende.valor` '*' = la otra pregunta tiene cualquier respuesta; si no, debe ser ese valor. */
function cumpleDepende_(dep, valor) {
  const v = String(valor == null ? '' : valor).trim();
  return dep.valor === '*' ? !!v && v !== 'N/A' : v === dep.valor;
}

function validarRespuestas_(preguntas, entrada, etiqueta, ctx) {
  ctx = ctx || {};
  return preguntas.map(function (p) {
    if (p.soloTipo && ctx.tipoSolicitud !== p.soloTipo) {
      return { id: p.id, pregunta: p.texto, respuesta: '', seccion: p.seccion };
    }
    if (p.soloRecubiertos && ctx.desnudo) {
      return { id: p.id, pregunta: p.texto, respuesta: 'N/A', seccion: p.seccion };
    }
    if (p.depende && !cumpleDepende_(p.depende, entrada[p.depende.id])) {
      return { id: p.id, pregunta: p.texto, respuesta: 'N/A', seccion: p.seccion };
    }
    const valor = String(entrada[p.id] == null ? '' : entrada[p.id]).trim();
    if (p.requerida && !valor) throw new Error(etiqueta + ': falta responder "' + p.texto + '".');
    if (valor && p.tipo === 'number' && isNaN(Number(valor.replace(',', '.')))) {
      throw new Error(etiqueta + ': "' + p.texto + '" debe ser numérico.');
    }
    if (valor && (ctx.libres || []).indexOf(p.id) >= 0) {
      // Nuevo diseño / nuevo formato: valor libre (las medidas deben ser números)
      if (['ancho', 'largo'].indexOf(p.id) >= 0 && !(Number(valor.replace(',', '.').replace(/\s*mm$/i, '')) > 0)) {
        throw new Error(etiqueta + ': "' + p.texto + '" debe ser una medida en mm mayor que 0.');
      }
      return { id: p.id, pregunta: p.texto, respuesta: valor, seccion: p.seccion };
    }
    if (valor && (p.tipo === 'select' || p.tipo === 'lista') && opcionesDe_(p).indexOf(valor) < 0) {
      throw new Error(etiqueta + ': "' + valor + '" no es una opción válida en "' + p.texto + '".');
    }
    return { id: p.id, pregunta: p.texto, respuesta: valor, seccion: p.seccion };
  });
}

/* ============================================================================
 *  Drive: carpetas y archivo de factibilidad
 * ========================================================================== */

/** <raíz>/<Solicitante>/<Proyecto>. Reutiliza carpetas existentes. */
function carpetaProyecto_(solicitante, proyecto) {
  const raiz = DriveApp.getFolderById(CONFIG.CARPETA_FACTIBILIDAD_ID);
  const carpetaSolicitante = obtenerOCrearCarpeta_(raiz, nombreSeguro_(solicitante));
  return obtenerOCrearCarpeta_(carpetaSolicitante, nombreSeguro_(proyecto));
}

function obtenerOCrearCarpeta_(padre, nombre) {
  const it = padre.getFolders();
  const buscado = norm_(nombre);
  while (it.hasNext()) {
    const f = it.next();
    if (norm_(f.getName()) === buscado) return f;
  }
  return padre.createFolder(nombre);
}

const TAB_PMO = 'Solicitud PMO';
const TAB_TYD = 'Factibilidad T&D';

function crearArchivoFactibilidad_(carpeta, info) {
  const libro = SpreadsheetApp.create(nombreFactibilidad_(info));
  libro.getSheets()[0].setName(TAB_PMO);
  escribirArchivo_(libro, info);

  const archivo = DriveApp.getFileById(libro.getId());
  archivo.moveTo(carpeta);
  return archivo;
}

/** Reescribe el archivo de factibilidad existente y, si se indica, lo mueve a `carpeta`. */
function actualizarArchivoFactibilidad_(url, carpeta, info) {
  const m = String(url || '').match(/\/d\/([-\w]{20,})/);
  if (!m) return carpeta ? crearArchivoFactibilidad_(carpeta, info) : null;
  const libro = SpreadsheetApp.openById(m[1]);
  // Archivos creados con la versión anterior tenían una sola pestaña "Factibilidad"
  const antigua = libro.getSheetByName('Factibilidad');
  if (antigua && !libro.getSheetByName(TAB_PMO)) antigua.setName(TAB_PMO);
  escribirArchivo_(libro, info);
  libro.rename(nombreFactibilidad_(info));
  const archivo = DriveApp.getFileById(m[1]);
  if (carpeta) archivo.moveTo(carpeta);
  return archivo;
}

/** Escribe las dos pestañas: la solicitud del PMO y la factibilidad de T&D. */
function escribirArchivo_(libro, info) {
  [[TAB_PMO, 'Solicitud PMO', info.respuestas.pmo, matrizPmo_(info.codigos)],
   [TAB_TYD, 'Factibilidad técnica (T&D)', info.respuestas.tyd, info.respuestas.matrizTyd || null]]
    .forEach(function (t) {
      const sh = libro.getSheetByName(t[0]) || libro.insertSheet(t[0]);
      sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
      sh.clear();
      escribirHoja_(sh, t[1], info, t[2], t[3]);
    });
}

/**
 * Respuestas para el archivo: { pmo: [...], tyd: [...] }.
 * `mapa` = respuestas guardadas ({ idPregunta: valor, _tydPor, _tydFecha }).
 */
function respuestasArchivo_(respuestasPmo, mapa, codigos) {
  let tyd, matrizTyd = null;
  const lista = codigos || [];
  if (mapa && mapa._tydPor && lista.some(function (c) { return factCodigo_(mapa, c.item); })) {
    tyd = [
      { pregunta: 'Respondida por', respuesta: mapa._tydPor, seccion: 'Respuesta' },
      { pregunta: 'Fecha respuesta', respuesta: mapa._tydFecha || '', seccion: 'Respuesta' }
    ];
    // Factibilidad por código: una columna por código
    matrizTyd = [['Pregunta'].concat(lista.map(function (c) { return 'Código ' + c.item + ' · ' + c.material; }))]
      .concat(PREGUNTAS_FACTIBILIDAD.map(function (p) {
        return [p.texto].concat(lista.map(function (c) { return seguro_((factCodigo_(mapa, c.item) || {})[p.id] || ''); }));
      }));
  } else {
    tyd = [{ pregunta: 'Estado', respuesta: 'Pendiente de respuesta de T&D', seccion: 'Respuesta' }];
  }
  return { pmo: respuestasPmo.slice(), tyd: tyd, matrizTyd: matrizTyd };
}

/** Matriz de la solicitud del PMO: una columna por código (como los "Formato 1..N" de la planilla). */
function matrizPmo_(codigos) {
  if (!codigos || !codigos.length) return null;
  return [['Dato'].concat(codigos.map(function (c) { return 'Código ' + c.item; })),
    ['Material'].concat(codigos.map(function (c) { return seguro_(c.material); })),
    ['Tipo de material'].concat(codigos.map(function (c) { return c.tipo; })),
    ['Subfamilia'].concat(codigos.map(function (c) { return c.subfamilia; }))]
    .concat(PREGUNTAS_PMO.map(function (p) {
      return [p.texto].concat(codigos.map(function (c) { return seguro_(c.valores[p.id] || ''); }));
    }))
    .concat([['Empaquetados (destino · empaquetado · piezas)'].concat(codigos.map(function (c) {
      return textoEmpaquetados_(c.empaquetados);
    }))]);
}

/** Respuestas del PMO guardadas, en el formato de validarRespuestas_. */
function respuestasPmoGuardadas_(mapa, destino, embalaje, detalle) {
  mapa = mapa || {};
  return conDestino_(PREGUNTAS_PMO.map(function (p) {
    return { id: p.id, pregunta: p.texto, respuesta: mapa[p.id] || '', seccion: p.seccion };
  }), destino, embalaje, detalle);
}

/** Agrega "Destino" y "Embalaje especial" (y su detalle) — se eligen en Datos generales — a las respuestas del PMO. */
function conDestino_(respuestas, destino, embalaje, detalle) {
  return [
    { id: 'destino', pregunta: 'Destino del producto', seccion: S_PMO, respuesta: destino },
    { id: 'embalajeEspecial', pregunta: '¿Requiere embalaje especial?', seccion: S_PMO, respuesta: embalaje || '' },
    { id: 'embalajeDetalle', pregunta: 'Detalle del embalaje especial', seccion: S_PMO, respuesta: detalle || '' }
  ].concat(respuestas);
}

/** Material de la fila con sus datos de Reglas (subfamilia, familia, acabados). */
function materialFila_(r) {
  return getCatalogo_().filter(function (x) {
    return norm_(x.d) === norm_(r[COL_SOL.MATERIAL - 1]) && x.t === r[COL_SOL.TIPO - 1] && x.s === r[COL_SOL.SUBFAMILIA - 1];
  })[0] || { d: r[COL_SOL.MATERIAL - 1], t: r[COL_SOL.TIPO - 1], s: r[COL_SOL.SUBFAMILIA - 1], sn: '', fam: '', acabados: [] };
}

/** Reescribe el archivo de la carpeta con lo guardado (PMO + T&D). Devuelve el material. */
function regenerarArchivo_(numero, r) {
  const todas = leerFactibilidad_();
  const mapa = todas[numero];
  const mat = materialFila_(r);
  const codigos = codigosSolicitud_(numero, r, leerCodigos_(), todas);
  actualizarArchivoFactibilidad_(r[COL_SOL.FACTIBILIDAD - 1], null, {
    numero: numero, proyecto: r[COL_SOL.PROYECTO - 1], solicitante: r[COL_SOL.SOLICITANTE - 1],
    correo: r[COL_SOL.CORREO - 1], fecha: r[COL_SOL.FECHA - 1], material: mat,
    codigos: codigos,
    tipoSolicitud: r[COL_SOL.TIPO_SOL - 1] || TIPOS_SOLICITUD[0], origen: r[COL_SOL.ORIGEN - 1] || '',
    respuestas: respuestasArchivo_(respuestasPmoGuardadas_(mapa, destinoFila_(r), r[COL_SOL.EMBALAJE - 1],
      r[COL_SOL.EMBALAJE_DET - 1]), mapa, codigos),
    exportacion: r[COL_SOL.EXPORTACION - 1] || 'No', embalaje: r[COL_SOL.EMBALAJE - 1] || '',
    embalajeDetalle: r[COL_SOL.EMBALAJE_DET - 1] || '',
    destino: destinoFila_(r)
  });
  return mat;
}

/* ---------- Bloqueo de la factibilidad ---------- */

/**
 * Protege todas las pestañas del archivo de factibilidad: sólo pueden editarlo el PMO y los
 * administradores (la app los usa para regenerarlo). Se llama cuando T&D aprueba.
 */
function protegerArchivo_(url) {
  const m = String(url || '').match(/\/d\/([-\w]{20,})/);
  if (!m) return;
  try {
    const libro = SpreadsheetApp.openById(m[1]);
    const editores = unicos_(etapa_('PMO').emails.concat(CONFIG.ADMINS).map(lower_));
    libro.getSheets().forEach(function (sh) {
      const p = sh.protect().setDescription('Factibilidad aprobada por T&D: sólo lectura');
      p.removeEditors(p.getEditors());
      if (p.canDomainEdit()) p.setDomainEdit(false);
      if (editores.length) p.addEditors(editores);
    });
  } catch (e) {
    console.warn('No se pudo proteger la factibilidad: ' + e);
  }
}

/** Quita la protección (el PMO devolvió la factibilidad a T&D para corregirla). */
function desprotegerArchivo_(url) {
  const m = String(url || '').match(/\/d\/([-\w]{20,})/);
  if (!m) return;
  try {
    SpreadsheetApp.openById(m[1]).getSheets().forEach(function (sh) {
      sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) { p.remove(); });
    });
  } catch (e) {
    console.warn('No se pudo desproteger la factibilidad: ' + e);
  }
}

/* ---------- Briefing para Codificación ---------- */

/* ============================================================================
 *  Briefing (formato "1_Briefing_Actualizado_Nov_2026")
 *  Al pasar a Codificación se crea "Briefing <N°> - <Proyecto>" en la carpeta
 *  <Briefing>/<Nombre del PMO> (CONFIG.CARPETA_BRIEFING_ID). Una pestaña "Inicio Requerimiento <tipo>" por tipo
 *  de material (una fila por código, columnas B..AM como la planilla) y su
 *  "Cargar a SAP <tipo>" (los mismos datos en claves, una columna por posición).
 *  El N° de briefing es correlativo y queda en la hoja "Briefings".
 * ========================================================================== */

const TIPOS_MATERIAL_BRIEFING = {
  Z101: 'AGLOMERADO_DESNUDO', Z102: 'AGLOMERADO_MELAMINICO', Z105: 'AGLOMERADO_ENCHAPADO', Z201: 'MDF_DESNUDO',
  Z202: 'MDF_MELAMINICO', Z204: 'MDF_ENCHAPADO', Z206: 'MDF_RANURADO', Z210: 'MDF_REMANUFACTURADO', Z213: 'MDF_PINTADO',
  Z801: 'MDP_DESNUDO', Z802: 'MDP_RECUBIERTO'
};
// Tipos que llevan textura y terminación (columna Q de la planilla)
const TIPOS_CON_TEXTURA = ['Z102', 'Z202', 'Z802', 'Z206', 'Z210'];
// Terminación según la textura (tabla TEXTURA / TERMINACIÓN de la planilla)
const TERMINACION_POR_TEXTURA = { 'liso': 'Mate', 'satinado': 'Frosty', 'texstone': 'Natural', 'textone': 'Natural',
  'mate basic': 'Mate', 'natural mat': 'Natural' };
const CLAVE_TERMINACION = { 'Mate': 'M', 'Frosty': 'F', 'Natural': 'N', 'Brillo': 'B' };

// Fila 10 de "Inicio Requerimiento", columnas B..AM
const ENC_BRIEFING = ['Correlativo', 'Pais', 'Organización', 'Canal', 'Centro', 'Tipo de Material (PT)', 'Familia',
  'SubFamilia', 'Marca', 'Acabado', 'Espesor', 'Ancho', 'Largo', 'Color Diseño', 'Textura', 'Terminación', 'Tipo Paquete',
  'Cantidad Piezas', 'Tipo Paquete 2da.', 'Cantidad Piezas 2da.', 'Caras', 'Perfil', 'Clase Lámina', 'Extratim',
  'Tipo Paquete', 'Cantidad Piezas', 'Tipo Paquete', 'Cantidad Piezas', 'Tipo Paquete', 'Cantidad Piezas', 'Info Contacto',
  'Observaciones', 'TextoComercial', 'Densidad', 'Emisión', 'Co-Producto 1', 'Co-Producto 2', 'Co-Producto 3'];
// Grupos de la fila 6 (columna inicial y final, 1 = B)
const GRUPOS_BRIEFING = [
  { texto: 'DATOS DE VENTAS 1', desde: 6, hasta: 24, color: '#1f7a63' },
  { texto: 'DATOS DE VENTAS 2', desde: 25, hasta: 32, color: '#2563eb' },
  { texto: 'DATOS MARKETING', desde: 33, hasta: 33, color: '#b45309' },
  { texto: 'DATOS TECNOLOGÍA Y DESARROLLO', desde: 34, hasta: 38, color: '#7c3aed' }
];
// "Cargar a SAP": [rótulo, índice en ENC_BRIEFING (0 = Correlativo), transformación]
const FILAS_SAP = [
  ['Tipo de Material (PT)', 5, function (v) { return String(v).slice(0, 4); }],
  ['Familia', 6, function (v) { return String(v).slice(0, 1); }],
  ['SubFamilia', 7, function (v) { return String(v).slice(0, 3); }],
  ['Marca', 8], ['Acabado', 9], ['Espesor', 10], ['Ancho', 11], ['Largo', 12],
  ['Color Diseño', 'claveColor'], ['Textura', 'claveTextura'], ['Terminación', 'claveTerminacion'],
  ['Tipo Paquete', 16, function (v) { return String(v).slice(0, 2); }], ['Cantidad Piezas', 17],
  ['Tipo Paquete', 18, function (v) { return String(v).slice(0, 2); }], ['Cantidad Piezas 2da.', 19],
  ['Caras', 20], ['Perfil', 21], ['Clase Lámina', 22], ['Extratim', 23],
  ['Tipo Paquete', 24, function (v) { return String(v).slice(0, 2); }], ['Cantidad Piezas', 25],
  ['Tipo Paquete', 26, function (v) { return String(v).slice(0, 2); }], ['Cantidad Piezas', 27],
  ['Tipo Paquete', 28, function (v) { return String(v).slice(0, 2); }], ['Cantidad Piezas', 29],
  ['Info Contacto', 30], ['Observaciones', 31], ['Texto Comercial', 32], ['Densidad', 33], ['Emisión', 34],
  ['Co-Producto 1', 35], ['Co-Producto 2', 36], ['Co-Producto 3', 37]
];
const ENC_BRIEFINGS = ['N° Briefing', 'Solicitud', 'Proyecto', 'PMO', 'Correo PMO', 'Tipos de material', 'Códigos',
  'Fecha', 'Archivo'];

/** "jose.ortiz@masisa.com" → "Jose Ortiz". */
function nombreDeCorreo_(correo) {
  return String(correo || '').split('@')[0].split(/[._-]+/).filter(String).map(function (p) {
    return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
  }).join(' ') || 'PMO';
}

/**
 * Filas del briefing agrupadas por tipo de material: [{ tipo, filas: [[B..AM]], claves: [{...}] }].
 * Con Nacional y Exportación, los empaquetados son sólo los de Exportación.
 */
function filasBriefing_(r, codigos, fact, correoPmo) {
  const destino = destinoFila_(r);
  const soloExpo = destino.indexOf('Exportación') >= 0;
  const cat = getCatalogo_();
  const abrev = abreviaturasDiseno_();
  const embalaje = r[COL_SOL.EMBALAJE - 1] === 'Sí' ? 'Embalaje especial: ' + (r[COL_SOL.EMBALAJE_DET - 1] || 'Sí') : '';
  const grupos = [];
  codigos.forEach(function (c) {
    const mat = cat.filter(function (x) { return norm_(x.d) === norm_(c.material) && x.t === c.tipo && x.s === c.subfamilia; })[0] || {};
    const v = c.valores || {};
    const f = factCodigo_(fact, c.item) || {};
    const desnudo = mat.g === 'C';
    const conTextura = TIPOS_CON_TEXTURA.indexOf(c.tipo) >= 0 && !desnudo;
    const emps = (c.empaquetados || []).filter(function (e) { return !soloExpo || e.destino === 'Exportación'; });
    const paq = function (i) { return emps[i] ? emps[i].empaquetado : ''; };
    const pzs = function (i) { return emps[i] && emps[i].piezas ? emps[i].piezas + ' UN' : ''; };
    const codAcabado = parteDe_(v.acabado, false);
    const textura = conTextura && v.textura && v.textura !== 'N/A' ? parteDe_(v.textura, false) : '';
    const terminacion = textura ? TERMINACION_POR_TEXTURA[normTxt_(textura)] || '' : '';
    const diseno = !desnudo && v.diseno && v.diseno !== 'N/A' ? parteDe_(v.diseno, false) : '';
    const especificacion = v.especificacion && v.especificacion !== 'N/A' ? 'Especificación especial: ' + v.especificacion +
      (v.especificacionDetalle && v.especificacionDetalle !== 'N/A' ? ' (' + v.especificacionDetalle + ')' : '') : '';
    const centro = String(f.centroSustrato || '').split('_')[0];
    const fila = [
      0, '', '', '', centro,
      c.tipo + (TIPOS_MATERIAL_BRIEFING[c.tipo] ? '_' + TIPOS_MATERIAL_BRIEFING[c.tipo] : ''),
      v.familia || mat.fam || '', c.subfamilia + (mat.sn ? ' - ' + mat.sn : ''), (mat.marcas || {})[v.acabado] || '',
      v.acabado || '', v.espesor || '', v.ancho || '', v.largo || '', diseno, textura, terminacion,
      paq(0), pzs(0), paq(1), pzs(1),
      /1$/.test(codAcabado) ? 1 : /2$/.test(codAcabado) ? 2 : '',
      ['Z206', 'Z210'].indexOf(c.tipo) >= 0 ? 'T' : '', '', '',
      paq(2), pzs(2), paq(3), pzs(3), paq(4), pzs(4),
      correoPmo || '', [especificacion, embalaje].filter(String).join(' · '), '',
      f.densidad && f.densidad !== 'N/A' ? f.densidad : '', '',
      [1, 2, 3].map(function (n) { const x = f['coproducto' + n]; return x && x !== 'N/A' ? x : ''; })[0],
      (f.coproducto2 && f.coproducto2 !== 'N/A') ? f.coproducto2 : '',
      (f.coproducto3 && f.coproducto3 !== 'N/A') ? f.coproducto3 : ''
    ];
    const claves = {
      claveColor: diseno ? abrev[normTxt_(diseno)] || '00' : '00',
      claveTextura: textura ? parteDe_(v.textura, true) : '0',
      claveTerminacion: terminacion ? CLAVE_TERMINACION[terminacion] || '0' : '0'
    };
    let g = grupos.filter(function (x) { return x.tipo === c.tipo; })[0];
    if (!g) { g = { tipo: c.tipo, filas: [], claves: [], items: [] }; grupos.push(g); }
    fila[0] = g.filas.length + 1;   // correlativo dentro del tipo
    g.filas.push(fila);
    g.claves.push(claves);
    g.items.push(c.item);
  });
  return grupos;
}

/** N° correlativo del briefing (el mismo si la solicitud ya tenía uno). */
function numeroBriefing_(numero) {
  const sh = hoja_(CONFIG.HOJAS.BRIEFINGS, ENC_BRIEFINGS);
  const n = sh.getLastRow() - 1;
  let max = 0;
  if (n > 0) {
    const datos = sh.getRange(2, 1, n, 2).getValues();
    for (let i = 0; i < datos.length; i++) {
      if (String(datos[i][1]).trim() === String(numero)) return { numero: Number(datos[i][0]), fila: i + 2 };
      max = Math.max(max, Number(datos[i][0]) || 0);
    }
  }
  return { numero: max + 1, fila: 0 };
}

/** Escribe una pestaña "Inicio Requerimiento <tipo>" con el formato de la planilla. */
function escribirInicioRequerimiento_(sh, nBriefing, autoriza, numero, proyecto, g) {
  const N = ENC_BRIEFING.length;   // columnas B..AM
  sh.getRange(2, 2, 2, 5).merge().setValue('NÚMERO BRIEFING').setFontWeight('bold').setBackground('#0f5c4a')
    .setFontColor('#ffffff').setVerticalAlignment('middle');
  sh.getRange(2, 7, 2, 1).merge().setValue(nBriefing).setFontSize(14).setFontWeight('bold').setHorizontalAlignment('center')
    .setVerticalAlignment('middle');
  sh.getRange(2, 8, 2, 1).merge().setValue('AUTORIZA CREACIÓN').setFontWeight('bold').setBackground('#0f5c4a')
    .setFontColor('#ffffff').setVerticalAlignment('middle');
  sh.getRange(2, 9, 2, 1).merge().setValue(autoriza).setFontWeight('bold').setVerticalAlignment('middle');
  sh.getRange(2, 11, 2, 4).setValues([['SOLICITUD', numero, 'PROYECTO', proyecto], ['TIPO MATERIAL', g.tipo, '', '']])
    .setVerticalAlignment('middle');
  GRUPOS_BRIEFING.forEach(function (x) {
    sh.getRange(6, x.desde + 1, 3, x.hasta - x.desde + 1).merge().setValue(x.texto).setFontWeight('bold')
      .setHorizontalAlignment('center').setVerticalAlignment('middle').setBackground(x.color).setFontColor('#ffffff');
  });
  sh.getRange(10, 2, 1, N).setValues([ENC_BRIEFING]).setFontWeight('bold').setBackground('#e2ece9').setWrap(true)
    .setVerticalAlignment('middle');
  const datos = g.filas.map(function (f) { return f.map(function (x) { return seguro_(x); }); });
  const rango = sh.getRange(11, 2, datos.length, N);
  sh.getRange(11, 13, datos.length, 2).setNumberFormat('@');   // Ancho y Largo como texto (0017)
  rango.setValues(datos).setVerticalAlignment('middle');
  sh.getRange(10, 2, datos.length + 1, N).setBorder(true, true, true, true, true, true, '#cbd5e1',
    SpreadsheetApp.BorderStyle.SOLID);
  sh.setFrozenRows(10);
  sh.setColumnWidth(1, 20);
  for (let c = 2; c <= N + 1; c++) sh.setColumnWidth(c, c >= 7 && c <= 11 ? 190 : 120);
}

/** Escribe "Cargar a SAP <tipo>": los mismos datos en claves, una columna por posición (Pos. 1..n). */
function escribirCargarSap_(sh, nBriefing, autoriza, g) {
  sh.getRange(2, 2, 2, 1).merge().setValue('NÚMERO BRIEFING').setFontWeight('bold').setBackground('#0f5c4a')
    .setFontColor('#ffffff');
  sh.getRange(2, 3, 2, 1).merge().setValue(nBriefing).setFontWeight('bold');
  sh.getRange(2, 4, 2, 1).merge().setValue('AUTORIZA CREACIÓN').setFontWeight('bold').setBackground('#0f5c4a')
    .setFontColor('#ffffff');
  sh.getRange(2, 5, 2, 1).merge().setValue(autoriza).setFontWeight('bold');
  const filas = [['DATOS GRILLA VENTAS'].concat(g.filas.map(function (f, i) { return 'Pos. ' + (i + 1); }))]
    .concat(FILAS_SAP.map(function (def) {
      return [def[0]].concat(g.filas.map(function (f, i) {
        if (typeof def[1] === 'string') return g.claves[i][def[1]];
        const v = f[def[1]];
        return seguro_(def[2] ? def[2](v) : v);
      }));
    }));
  sh.getRange(5, 2, filas.length, filas[0].length).setNumberFormat('@').setValues(filas)
    .setBorder(true, true, true, true, true, true, '#cbd5e1', SpreadsheetApp.BorderStyle.SOLID);
  sh.getRange(5, 2, 1, filas[0].length).setFontWeight('bold').setBackground('#e2ece9');
  sh.getRange(5, 2, filas.length, 1).setFontWeight('bold');
  sh.setColumnWidth(2, 200);
}

/**
 * Crea el briefing al pasar a Codificación. Carpeta: <Briefing>/<Nombre del PMO>. Archivo: "Briefing <N°> - <Proyecto>".
 * Devuelve { url, numero } (url vacía si no se pudo crear).
 */
function crearBriefing_(numero, r, correoPmo) {
  try {
    const codigos = codigosSolicitud_(numero, r, leerCodigos_(), leerFactibilidad_());
    const fact = leerFactibilidad_()[numero];
    const grupos = filasBriefing_(r, codigos, fact, correoPmo);
    const reg = numeroBriefing_(numero);
    const proyecto = String(r[COL_SOL.PROYECTO - 1] || '');
    const autoriza = nombreDeCorreo_(correoPmo);
    const libro = SpreadsheetApp.create('Briefing ' + reg.numero + ' - ' + nombreSeguro_(proyecto));
    grupos.forEach(function (g, i) {
      const ini = i === 0 ? libro.getSheets()[0] : libro.insertSheet();
      ini.setName('Inicio Requerimiento ' + g.tipo);
      escribirInicioRequerimiento_(ini, reg.numero, autoriza, numero, proyecto, g);
      escribirCargarSap_(libro.insertSheet('Cargar a SAP ' + g.tipo), reg.numero, autoriza, g);
    });
    const archivo = DriveApp.getFileById(libro.getId());
    const carpeta = obtenerOCrearCarpeta_(DriveApp.getFolderById(CONFIG.CARPETA_BRIEFING_ID), nombreSeguro_(autoriza));
    archivo.moveTo(carpeta);
    // Si la solicitud ya tenía un briefing (se volvió a pedir la creación), el anterior se envía a la papelera
    const previo = String(r[COL_SOL.BRIEFING - 1] || '').match(/\/d\/([-\w]{10,})/);
    if (previo && previo[1] !== libro.getId()) {
      try { DriveApp.getFileById(previo[1]).setTrashed(true); } catch (e) { /* sin acceso: se deja */ }
    }
    const registro = [reg.numero, numero, seguro_(proyecto), autoriza, correoPmo || '',
      grupos.map(function (g) { return g.tipo; }).join(', '), codigos.length, new Date(), archivo.getUrl()];
    const sh = hoja_(CONFIG.HOJAS.BRIEFINGS, ENC_BRIEFINGS);
    if (reg.fila) sh.getRange(reg.fila, 1, 1, registro.length).setValues([registro]);
    else sh.appendRow(registro);
    return { url: archivo.getUrl(), numero: reg.numero };
  } catch (e) {
    console.warn('No se pudo crear el briefing: ' + e);
    return { url: '', numero: '' };
  }
}

/* ---------- Códigos de una solicitud ---------- */

/** Guarda los códigos de una solicitud en la hoja Codigos (reemplaza los anteriores). */
function registrarCodigos_(numero, codigos) {
  const sh = hoja_(CONFIG.HOJAS.CODIGOS, ENC_CODIGOS_BASE);
  // columnas por encabezado (agrega las preguntas que falten)
  const nombres = ENC_CODIGOS_BASE.concat(PREGUNTAS_PMO.map(function (p) { return p.texto; }));
  const ultimaCol = Math.max(sh.getLastColumn(), 1);
  const enc = sh.getRange(1, 1, 1, ultimaCol).getValues()[0].map(limpiar_);
  const faltantes = nombres.filter(function (n) { return enc.indexOf(limpiar_(n)) < 0; });
  if (faltantes.length) {
    if (sh.getMaxColumns() < enc.length + faltantes.length) {
      sh.insertColumnsAfter(sh.getMaxColumns(), enc.length + faltantes.length - sh.getMaxColumns());
    }
    sh.getRange(1, enc.length + 1, 1, faltantes.length).setValues([faltantes]).setFontWeight('bold');
    faltantes.forEach(function (n) { enc.push(limpiar_(n)); });
  }
  // borra las filas previas de la solicitud
  const n = sh.getLastRow() - 1;
  if (n > 0) {
    const col = sh.getRange(2, 1, n, 1).getValues();
    for (let i = col.length - 1; i >= 0; i--) {
      if (String(col[i][0]).trim() === String(numero)) sh.deleteRow(i + 2);
    }
  }
  if (!codigos.length) return;
  const filas = codigos.map(function (c) {
    const fila = new Array(enc.length).fill('');
    const base = [numero, c.item, seguro_(c.material), c.tipo, c.subfamilia, textoEmpaquetados_(c.empaquetados)];
    ENC_CODIGOS_BASE.forEach(function (h, i) { fila[enc.indexOf(limpiar_(h))] = base[i]; });
    PREGUNTAS_PMO.forEach(function (p) { fila[enc.indexOf(limpiar_(p.texto))] = seguro_(c.valores[p.id] || ''); });
    return fila;
  });
  sh.getRange(sh.getLastRow() + 1, 1, filas.length, enc.length).setValues(filas);
}

/** { 'SOL-0001': [ { item, material, tipo, subfamilia, valores: { idPregunta: valor } } ] } */
function leerCodigos_() {
  const sh = ss_().getSheetByName(CONFIG.HOJAS.CODIGOS);
  const mapa = {};
  if (!sh || sh.getLastRow() < 2) return mapa;
  const datos = sh.getRange(1, 1, sh.getLastRow(), Math.max(sh.getLastColumn(), 1)).getValues();
  const enc = datos[0].map(limpiar_);
  const i = function (h) { return enc.indexOf(limpiar_(h)); };
  datos.slice(1).forEach(function (r) {
    const num = String(r[0]).trim();
    if (!num) return;
    const valores = {};
    PREGUNTAS_PMO.forEach(function (p) {
      const k = i(p.texto);
      if (k >= 0) valores[p.id] = String(r[k] == null ? '' : r[k]).replace(/^'/, '');
    });
    // Versión anterior: un solo "Empaquetado" sin destino ni piezas
    let empaquetados = i('Empaquetados') >= 0 ? leerTextoEmpaquetados_(r[i('Empaquetados')]) : [];
    if (!empaquetados.length && i('Empaquetado') >= 0 && r[i('Empaquetado')]) {
      empaquetados = [{ destino: '', empaquetado: String(r[i('Empaquetado')]), piezas: '' }];
    }
    (mapa[num] = mapa[num] || []).push({
      item: Number(r[i('Código')]) || (mapa[num] ? mapa[num].length + 1 : 1),
      material: String(r[i('Material')]), tipo: String(r[i('Tipo Material')]), subfamilia: String(r[i('Subfamilia')]),
      valores: valores, empaquetados: empaquetados
    });
  });
  Object.keys(mapa).forEach(function (k) { mapa[k].sort(function (a, b) { return a.item - b.item; }); });
  return mapa;
}

/** Códigos de una solicitud; las antiguas (sin hoja Codigos) tienen un solo código. */
function codigosSolicitud_(numero, r, mapaCodigos, mapaRespuestas) {
  if (mapaCodigos[numero] && mapaCodigos[numero].length) return mapaCodigos[numero];
  const resp = mapaRespuestas[numero] || {};
  const valores = {};
  PREGUNTAS_PMO.forEach(function (p) { valores[p.id] = resp[p.id] || ''; });
  return [{
    item: 1, material: String(r[COL_SOL.MATERIAL - 1]), tipo: String(r[COL_SOL.TIPO - 1]),
    subfamilia: String(r[COL_SOL.SUBFAMILIA - 1]), valores: valores,
    empaquetados: resp.empaquetado ? [{ destino: '', empaquetado: resp.empaquetado, piezas: '' }] : []
  }];
}

/** Texto corto de los materiales: "MEL MDF 2C · Z202 · MLI (+2 códigos)". */
function materialResumen_(codigos) {
  if (!codigos.length) return '';
  const c = codigos[0];
  return textoMaterial_(c.material, c.tipo, c.subfamilia) + (codigos.length > 1 ? ' (+' + (codigos.length - 1) + ' códigos)' : '');
}

/** Diferencias entre dos listas de códigos (para el historial). */
function cambiosCodigos_(antes, despues) {
  const cambios = [];
  for (let i = 0; i < Math.max(antes.length, despues.length); i++) {
    const a = antes[i], b = despues[i];
    if (!a) { cambios.push('Código ' + (i + 1) + ' agregado: ' + textoMaterial_(b.material, b.tipo, b.subfamilia)); continue; }
    if (!b) { cambios.push('Código ' + (i + 1) + ' eliminado: ' + textoMaterial_(a.material, a.tipo, a.subfamilia)); continue; }
    const ta = textoMaterial_(a.material, a.tipo, a.subfamilia), tb = textoMaterial_(b.material, b.tipo, b.subfamilia);
    if (ta !== tb) cambios.push('Código ' + (i + 1) + ' · Material: ' + ta + ' → ' + tb);
    const ea = textoEmpaquetados_(a.empaquetados), eb = textoEmpaquetados_(b.empaquetados);
    if (ea !== eb) cambios.push('Código ' + (i + 1) + ' · Empaquetados: ' + (ea.replace(/\n/g, '; ') || '—') + ' → ' + (eb.replace(/\n/g, '; ') || '—'));
    PREGUNTAS_PMO.forEach(function (p) {
      if (String(a.valores[p.id] || '') !== String(b.valores[p.id] || '')) {
        cambios.push('Código ' + (i + 1) + ' · ' + p.texto.split('=')[0] + ': ' + (a.valores[p.id] || '—') + ' → ' + (b.valores[p.id] || '—'));
      }
    });
  }
  return cambios;
}

/** Tipo de producto según Reglas: desnudo (GRUPO C) o por el código de acabado. */
function tipoProductoDe_(mat, acabado) {
  if (mat.g === 'C') return 'Desnudo';
  const cod = String(acabado || '').split(' - ')[0].toUpperCase();
  if (/^ME/.test(cod)) return 'Melamínico';
  if (/^PI/.test(cod)) return 'Pintado';
  if (/^CH/.test(cod)) return 'Enchapados';
  return acabado ? 'Otro' : '';
}

/** Sustrato según el tipo de material (PT) de Reglas: Z1xx = PB (aglomerado), Z8xx = MDP, Z2xx = MDF. */
function sustratoDe_(mat) {
  const t = String(mat.t || '').toUpperCase();
  if (/^Z1/.test(t)) return 'PB';
  if (/^Z8/.test(t)) return 'MDP';
  if (/^Z2/.test(t)) return 'MDF';
  return 'OTRO SUSTRATO';
}

/** Destino como texto: "Nacional", "Exportación" o "Nacional y Exportación". */
function normalizarDestino_(valor) {
  const lista = Array.isArray(valor) ? valor.map(limpiar_) : limpiar_(valor).split(/\s*(?:,|\by\b)\s*/);
  const elegidos = DESTINOS.filter(function (d) { return lista.indexOf(d) >= 0; });
  return elegidos.join(' y ');
}

/** Destino guardado en la fila (las solicitudes antiguas sólo tienen la columna Exportación). */
function destinoFila_(r) {
  return String(r[COL_SOL.DESTINO - 1] || '').trim() || (esSi_(r[COL_SOL.EXPORTACION - 1]) ? 'Exportación' : 'Nacional');
}

function nombreFactibilidad_(info) {
  return 'Factibilidad ' + info.numero + ' - ' + nombreSeguro_(info.proyecto);
}

function escribirHoja_(sh, titulo, info, respuestas, matriz) {
  const lista = info.codigos && info.codigos.length ? info.codigos
    : [{ item: 1, material: info.material.d, tipo: info.material.t, subfamilia: info.material.s, valores: {} }];
  const filas = [
    [titulo, ''],
    ['', ''],
    ['Número de solicitud', info.numero],
    ['Proyecto', seguro_(info.proyecto)],
    ['Solicitante', seguro_(info.solicitante)],
    ['Correo', info.correo],
    ['Fecha · Tipo', fecha_(info.fecha) + (info.editado ? ' · editada ' + fecha_(info.editado) : '') +
      ' · ' + (info.tipoSolicitud || TIPOS_SOLICITUD[0]) + (info.origen ? ' (desde ' + info.origen + ')' : '')],
    ['Códigos solicitados', lista.length],
    ['Materiales', lista.map(function (c) { return c.item + '. ' + c.material; }).join('\n')],
    ['Tipo de material / Subfamilia', lista.map(function (c) { return c.item + '. ' + c.tipo + ' / ' + c.subfamilia; }).join('\n')],
    ['Destino', info.destino || (esSi_(info.exportacion) ? 'Exportación' : 'Nacional')],
    ['¿Requiere embalaje especial?', (info.embalaje || '') + (info.embalajeDetalle ? ': ' + info.embalajeDetalle : '')],
    ['', ''],
    ['Pregunta', 'Respuesta']
  ];
  let seccion = '';
  respuestas.forEach(function (r) {
    if (r.seccion && r.seccion !== seccion) {
      seccion = r.seccion;
      filas.push(['▸ ' + seccion.toUpperCase(), '']);
    }
    filas.push([r.pregunta, seguro_(r.respuesta)]);
  });

  // Matriz por código (filas = datos o preguntas, columnas = códigos)
  let filaMatriz = 0;
  if (matriz && matriz.length) {
    filas.push(['', '']);
    filaMatriz = filas.length + 1;
    matriz.forEach(function (f) { filas.push(f.slice()); });
  }
  const ancho = filas.reduce(function (m, f) { return Math.max(m, f.length); }, 2);
  filas.forEach(function (f) { while (f.length < ancho) f.push(''); });

  sh.getRange(1, 1, filas.length, ancho).setValues(filas);
  sh.getRange('A1:B1').merge().setFontSize(16).setFontWeight('bold').setFontColor('#ffffff')
    .setBackground('#0f5c4a').setVerticalAlignment('middle');
  sh.setRowHeight(1, 40);
  const filaPreguntas = 14;   // fila del encabezado "Pregunta / Respuesta"
  sh.getRange(3, 1, filaPreguntas - 4, 1).setFontWeight('bold').setFontColor('#334155');
  sh.getRange(3, 1, filaPreguntas - 4, 2).setBackground('#f1f5f4');
  sh.getRange(filaPreguntas, 1, 1, 2).setFontWeight('bold').setFontColor('#ffffff').setBackground('#1f7a63');
  const finPreguntas = (filaMatriz ? filaMatriz - 2 : filas.length);
  sh.getRange(filaPreguntas, 1, finPreguntas - filaPreguntas + 1, 2).setBorder(true, true, true, true, true, true, '#cbd5e1',
    SpreadsheetApp.BorderStyle.SOLID);
  sh.getRange(1, 1, filas.length, ancho).setWrap(true).setVerticalAlignment('middle');
  if (filaMatriz) {
    sh.getRange(filaMatriz, 1, 1, ancho).setFontWeight('bold').setFontColor('#ffffff').setBackground('#1f7a63');
    sh.getRange(filaMatriz, 1, filas.length - filaMatriz + 1, ancho).setBorder(true, true, true, true, true, true, '#cbd5e1',
      SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange(filaMatriz + 1, 1, filas.length - filaMatriz, 1).setFontWeight('bold').setFontColor('#334155');
    for (let c = 3; c <= ancho; c++) sh.setColumnWidth(c, 220);
  }
  filas.forEach(function (f, i) {
    if (String(f[0]).indexOf('▸ ') === 0) {
      sh.getRange(i + 1, 1, 1, ancho).setFontWeight('bold').setFontColor('#0f5c4a').setBackground('#e6f2ee');
    }
  });
  sh.setColumnWidth(1, 320);
  sh.setColumnWidth(2, 420);
  sh.setFrozenRows(1);
  SpreadsheetApp.flush();
}

/* ============================================================================
 *  Lectura de solicitudes
 * ========================================================================== */

function listarSolicitudes_() {
  const sh = hoja_(CONFIG.HOJAS.SOLICITUDES, ENC_SOL);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const valores = sh.getRange(2, 1, n, ENC_SOL.length).getValues();

  const porEtapa = {};
  ETAPAS.forEach(function (e) { if (e.hoja) porEtapa[e.id] = leerEtapa_(e); });
  const historial = leerHistorial_();
  const respuestas = leerFactibilidad_();
  const adjuntos = leerAdjuntos_();
  const codigos = leerCodigos_();
  const tareas = leerTareas_();
  const pmo = etapa_('PMO');

  return valores
    .filter(function (r) { return String(r[0]).trim() !== ''; })
    .map(function (r) {
      const numero = String(r[COL_SOL.NUMERO - 1]);
      const flags = flagsFila_(r);
      const pasoActual = pasoActualFila_(r);
      return {
        numero: numero,
        material: String(r[COL_SOL.MATERIAL - 1]),
        tipo: String(r[COL_SOL.TIPO - 1]),
        subfamilia: String(r[COL_SOL.SUBFAMILIA - 1]),
        proyecto: String(r[COL_SOL.PROYECTO - 1]),
        solicitante: String(r[COL_SOL.SOLICITANTE - 1]),
        correo: String(r[COL_SOL.CORREO - 1]),
        factibilidadUrl: String(r[COL_SOL.FACTIBILIDAD - 1]),
        griffing: String(r[COL_SOL.GRIFFING - 1]),
        carpetaUrl: String(r[COL_SOL.CARPETA - 1]),
        estado: String(r[COL_SOL.ESTADO - 1]),
        etapaActual: pasoActual,
        exportacion: flags.exportacion,
        destino: destinoFila_(r),
        embalaje: String(r[COL_SOL.EMBALAJE - 1] || ''),
        embalajeDetalle: String(r[COL_SOL.EMBALAJE_DET - 1] || ''),
        tipoSolicitud: String(r[COL_SOL.TIPO_SOL - 1] || TIPOS_SOLICITUD[0]),
        origen: String(r[COL_SOL.ORIGEN - 1] || ''),
        briefingUrl: String(r[COL_SOL.BRIEFING - 1] || ''),
        briefingNum: String(r[COL_SOL.BRIEFING_NUM - 1] || ''),
        tareas: tareas[numero] || [],
        adjuntos: adjuntos[numero] || [],
        codigos: codigosSolicitud_(numero, r, codigos, respuestas),
        produccion: flags.produccion,
        fecha: fecha_(r[COL_SOL.FECHA - 1]),
        actualizado: fecha_(r[COL_SOL.ACTUALIZADO - 1]),
        etapas: ETAPAS.map(function (e) {
          const aplica = aplica_(e, flags);
          let x;
          if (e.id === 'PMO') {
            x = {
              estado: String(r[COL_SOL.ESTADO_PMO - 1] || estadoInicial_(pmo)),
              comentario: String(r[COL_SOL.COMENTARIO_PMO - 1] || ''),
              responsable: pmo.emails.join(', ')
            };
          } else {
            x = porEtapa[e.id][numero] || { estado: '', comentario: '', responsable: '', actualizado: '' };
          }
          // Etapa del paso en curso sin fila aún (p. ej. solicitudes antiguas): Pendiente
          if (!x.estado && aplica && e.paso === pasoActual) x.estado = estadoInicial_(e);
          return {
            id: e.id, estado: x.estado, comentario: x.comentario, responsable: x.responsable,
            actualizado: x.actualizado || '', aplica: aplica
          };
        }),
        historial: historial[numero] || [],
        factibilidad: respuestas[numero] || {},
        // Factibilidad de T&D por código: { item: { idPregunta: valor } }
        factCodigos: (function () {
          const out = {};
          codigosSolicitud_(numero, r, codigos, respuestas).forEach(function (c) {
            const f = factCodigo_(respuestas[numero], c.item);
            if (f) out[c.item] = f;
          });
          return out;
        })(),
        tydRespondida: codigosSolicitud_(numero, r, codigos, respuestas).every(function (c) {
          return !!factCodigo_(respuestas[numero], c.item);
        }),
        tydPor: respuestas[numero] ? respuestas[numero]._tydPor : '',
        tydFecha: respuestas[numero] ? respuestas[numero]._tydFecha : ''
      };
    })
    .reverse();
}

function leerEtapa_(etapa) {
  const sh = hoja_(etapa.hoja, ENC_ETAPA);
  const n = sh.getLastRow() - 1;
  const mapa = {};
  if (n < 1) return mapa;
  sh.getRange(2, 1, n, ENC_ETAPA.length).getValues().forEach(function (r) {
    const num = String(r[COL_ETAPA.NUMERO - 1]).trim();
    if (!num) return;
    mapa[num] = {
      estado: String(r[COL_ETAPA.ESTADO - 1] || ''),
      comentario: String(r[COL_ETAPA.COMENTARIO - 1] || ''),
      responsable: String(r[COL_ETAPA.RESPONSABLE - 1] || ''),
      actualizado: fecha_(r[COL_ETAPA.ACTUALIZADO - 1])
    };
  });
  return mapa;
}

/** Respuestas por solicitud (PMO y T&D): { 'SOL-0001': { idPregunta: valor, _tydPor, _tydFecha } } */
function leerFactibilidad_() {
  const tyd = leerRespuestas_(CONFIG.HOJAS.FACTIBILIDAD, PREGUNTAS_FACTIBILIDAD.concat(PREGUNTAS_PMO), true);
  const pmo = leerRespuestas_(CONFIG.HOJAS.RESPUESTAS_PMO, PREGUNTAS_PMO, false);
  Object.keys(pmo).forEach(function (num) {
    const x = tyd[num] = tyd[num] || { _tydPor: '', _tydFecha: '' };
    Object.keys(pmo[num]).forEach(function (k) { x[k] = pmo[num][k]; });
  });
  return tyd;
}

/** Lee una hoja de respuestas (una fila por solicitud, una columna por pregunta). */
function leerRespuestas_(nombreHoja, preguntas, conTyd) {
  const sh = ss_().getSheetByName(nombreHoja);
  const mapa = {};
  if (!sh || sh.getLastRow() < 2) return mapa;
  const datos = sh.getRange(1, 1, sh.getLastRow(), Math.max(sh.getLastColumn(), 1)).getValues();
  const enc = datos[0].map(limpiar_);
  const iPor = enc.indexOf(limpiar_(ENC_TYD_POR)), iFecha = enc.indexOf(limpiar_(ENC_TYD_FECHA));
  datos.slice(1).forEach(function (r) {
    const num = String(r[0]).trim();
    if (!num) return;
    const x = {};
    if (conTyd) {
      x._tydPor = iPor >= 0 ? String(r[iPor] || '') : '';
      x._tydFecha = iFecha >= 0 ? fecha_(r[iFecha]) : '';
    }
    preguntas.forEach(function (p) {
      const i = enc.indexOf(limpiar_(p.texto));
      if (i < 0) return;
      let val = r[i];
      if (val instanceof Date) {
        val = Utilities.formatDate(val, CONFIG.ZONA_HORARIA, p.tipo === 'date' ? 'yyyy-MM-dd' : 'dd-MM-yyyy');
      }
      x[p.id] = String(val == null ? '' : val).replace(/^'/, '');
    });
    if (conTyd) {
      // Factibilidad por código (filas antiguas sin "Código" aplican a todos: '*')
      const prev = mapa[num];
      const iCod = enc.indexOf(limpiar_('Código'));
      const item = iCod >= 0 && r[iCod] !== '' && r[iCod] != null ? String(Number(r[iCod]) || r[iCod]) : '*';
      x._codigos = prev && prev._codigos ? prev._codigos : {};
      if (x._tydPor) {
        const vals = {};
        PREGUNTAS_FACTIBILIDAD.forEach(function (p) { if (p.id in x) vals[p.id] = x[p.id]; });
        x._codigos[item] = vals;
      }
      if (prev && !x._tydPor) { x._tydPor = prev._tydPor; x._tydFecha = prev._tydFecha; }
    }
    mapa[num] = x;
  });
  return mapa;
}

function leerHistorial_() {
  const sh = hoja_(CONFIG.HOJAS.HISTORIAL, ENC_HISTORIAL);
  const n = sh.getLastRow() - 1;
  const mapa = {};
  if (n < 1) return mapa;
  sh.getRange(2, 1, n, ENC_HISTORIAL.length).getValues().forEach(function (r) {
    const num = String(r[1]);
    (mapa[num] = mapa[num] || []).push({
      fecha: fecha_(r[0]), etapa: String(r[2]), estado: String(r[3]), comentario: String(r[4]), usuario: String(r[5])
    });
  });
  return mapa;
}

/* ============================================================================
 *  Escritura auxiliar
 * ========================================================================== */

function upsertEtapa_(etapa, numero, materialTxt, factUrl, estado, comentario, responsable, fecha) {
  const sh = hoja_(etapa.hoja, ENC_ETAPA);
  const valores = [numero, seguro_(materialTxt), factUrl, estado, seguro_(comentario), responsable, fecha];
  const fila = buscarFila_(sh, numero);
  if (fila) sh.getRange(fila, 1, 1, valores.length).setValues([valores]);
  else sh.appendRow(valores);
}

/** Guarda las respuestas en la hoja Factibilidad buscando cada columna por su encabezado. */
function registrarFactibilidad_(numero, respuestas, url, fecha) {
  registrarRespuestas_(CONFIG.HOJAS.FACTIBILIDAD, numero, respuestas, url, fecha);
}

/**
 * Guarda la factibilidad de T&D: una fila por código en la hoja Factibilidad (reemplaza las anteriores
 * de la solicitud). Columnas por encabezado: Solicitud, Código, Material, preguntas, responsable y fecha.
 */
function registrarFactibilidadCodigos_(numero, porCodigo, usuario, url, fecha) {
  const sh = hoja_(CONFIG.HOJAS.FACTIBILIDAD, ['Solicitud']);
  const nombres = ['Solicitud', 'Código', 'Material'].concat(PREGUNTAS_FACTIBILIDAD.map(function (p) { return p.texto; }),
    [ENC_TYD_POR, ENC_TYD_FECHA, 'Link archivo', 'Fecha']);
  const ultimaCol = Math.max(sh.getLastColumn(), 1);
  const enc = sh.getRange(1, 1, 1, ultimaCol).getValues()[0].map(limpiar_);
  const faltantes = nombres.filter(function (n) { return enc.indexOf(limpiar_(n)) < 0; });
  if (faltantes.length) {
    if (sh.getMaxColumns() < enc.length + faltantes.length) {
      sh.insertColumnsAfter(sh.getMaxColumns(), enc.length + faltantes.length - sh.getMaxColumns());
    }
    sh.getRange(1, enc.length + 1, 1, faltantes.length).setValues([faltantes]).setFontWeight('bold');
    faltantes.forEach(function (n) { enc.push(limpiar_(n)); });
  }
  const n = sh.getLastRow() - 1;
  if (n > 0) {
    const col = sh.getRange(2, 1, n, 1).getValues();
    for (let i = col.length - 1; i >= 0; i--) {
      if (String(col[i][0]).trim() === String(numero)) sh.deleteRow(i + 2);
    }
  }
  const filas = porCodigo.map(function (c) {
    const fila = new Array(enc.length).fill('');
    const poner = function (h, v) { fila[enc.indexOf(limpiar_(h))] = v; };
    poner('Solicitud', numero); poner('Código', c.item); poner('Material', seguro_(c.material));
    c.respuestas.forEach(function (x) { poner(x.pregunta, seguro_(x.respuesta)); });
    poner(ENC_TYD_POR, usuario); poner(ENC_TYD_FECHA, fecha); poner('Link archivo', url); poner('Fecha', fecha);
    return fila;
  });
  if (filas.length) sh.getRange(sh.getLastRow() + 1, 1, filas.length, enc.length).setValues(filas);
}

/** Factibilidad de un código (o la general de versiones anteriores), o null si T&D no la registró. */
function factCodigo_(mapa, item) {
  if (!mapa || !mapa._codigos) return null;
  return mapa._codigos[item] || mapa._codigos['*'] || null;
}

function registrarRespuestasPmo_(numero, respuestas, url, fecha) {
  registrarRespuestas_(CONFIG.HOJAS.RESPUESTAS_PMO, numero, respuestas, url, fecha);
}

function registrarRespuestas_(nombreHoja, numero, respuestas, url, fecha) {
  const sh = hoja_(nombreHoja, ['Solicitud']);
  const nombres = ['Solicitud'].concat(respuestas.map(function (r) { return r.pregunta; }), ['Link archivo', 'Fecha']);
  const valores = [numero].concat(respuestas.map(function (r) { return seguro_(r.respuesta); }), [url, fecha]);

  const ultimaCol = Math.max(sh.getLastColumn(), 1);
  const enc = sh.getRange(1, 1, 1, ultimaCol).getValues()[0].map(limpiar_);
  const faltantes = nombres.filter(function (n) { return enc.indexOf(limpiar_(n)) < 0; });
  if (faltantes.length) {
    if (sh.getMaxColumns() < enc.length + faltantes.length) {
      sh.insertColumnsAfter(sh.getMaxColumns(), enc.length + faltantes.length - sh.getMaxColumns());
    }
    sh.getRange(1, enc.length + 1, 1, faltantes.length).setValues([faltantes]).setFontWeight('bold');
    faltantes.forEach(function (n) { enc.push(limpiar_(n)); });
  }

  let fila = buscarFila_(sh, numero);
  if (!fila) fila = sh.getLastRow() + 1;
  const actual = sh.getRange(fila, 1, 1, enc.length).getValues()[0];
  nombres.forEach(function (n, i) { actual[enc.indexOf(limpiar_(n))] = valores[i]; });
  sh.getRange(fila, 1, 1, enc.length).setValues([actual]);
}

function registrarHistorial_(numero, etapa, estado, comentario, usuario, fecha) {
  hoja_(CONFIG.HOJAS.HISTORIAL, ENC_HISTORIAL)
    .appendRow([fecha, numero, etapa, estado, seguro_(comentario), usuario]);
}

function siguienteNumero_(sh) {
  let max = 0;
  const n = sh.getLastRow() - 1;
  if (n > 0) {
    sh.getRange(2, 1, n, 1).getValues().forEach(function (r) {
      const m = String(r[0]).match(/(\d+)\s*$/);
      if (m) max = Math.max(max, Number(m[1]));
    });
  }
  return CONFIG.PREFIJO_SOLICITUD + ('0000' + (max + 1)).slice(-4);
}

function buscarFila_(sh, numero) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return 0;
  const col = sh.getRange(2, 1, n, 1).getValues();
  for (let i = 0; i < col.length; i++) {
    if (String(col[i][0]).trim() === String(numero).trim()) return i + 2;
  }
  return 0;
}

/* ============================================================================
 *  Notificaciones
 * ========================================================================== */

function notificar_(destinatarios, asunto, d, intro) {
  if (!CONFIG.NOTIFICAR_POR_CORREO) return;
  const para = unicos_(destinatarios.filter(String)).join(',');
  if (!para) return;
  const url = ScriptApp.getService().getUrl();
  const html =
    '<div style="font-family:Arial,sans-serif;max-width:560px;color:#0f172a">' +
    '<div style="background:#0f5c4a;color:#fff;padding:16px 20px;border-radius:10px 10px 0 0;font-size:18px">' +
    'Solicitud ' + esc_(d.numero) + '</div>' +
    '<div style="border:1px solid #e2e8f0;border-top:0;padding:20px;border-radius:0 0 10px 10px">' +
    '<p>' + intro + '</p>' +
    '<table style="border-collapse:collapse;font-size:14px">' +
    filaCorreo_('Proyecto', d.proyecto) + filaCorreo_('Material', d.material) +
    filaCorreo_('Etapa', d.etapa) + filaCorreo_('Estado', d.estado) +
    (d.comentario ? filaCorreo_('Comentario', d.comentario) : '') +
    filaCorreo_('Actualizado por', d.usuario) +
    '</table>' +
    '<p style="margin-top:20px">' +
    (url ? '<a href="' + url + '" style="background:#1f7a63;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Abrir aplicación</a> ' : '') +
    (d.factUrl ? '&nbsp;<a href="' + d.factUrl + '">Ver factibilidad</a>' : '') +
    '</p></div></div>';
  try {
    MailApp.sendEmail({ to: para, subject: asunto, htmlBody: html });
  } catch (e) {
    console.warn('No se pudo enviar correo: ' + e);
  }
}

function filaCorreo_(k, v) {
  return '<tr><td style="padding:4px 12px 4px 0;color:#64748b">' + esc_(k) + '</td><td style="padding:4px 0"><b>' +
    esc_(v) + '</b></td></tr>';
}

/* ============================================================================
 *  Utilidades
 * ========================================================================== */

let _ss = null;
function ss_() {
  if (!_ss) _ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  return _ss;
}

function hoja_(nombre, encabezados) {
  let sh = ss_().getSheetByName(nombre);
  if (!sh) sh = ss_().insertSheet(nombre);
  if (encabezados) asegurarEncabezados_(sh, encabezados);
  return sh;
}

/** Completa encabezados vacíos sin sobrescribir los existentes. */
function asegurarEncabezados_(sh, encabezados) {
  if (sh.getMaxColumns() < encabezados.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), encabezados.length - sh.getMaxColumns());
  }
  const rango = sh.getRange(1, 1, 1, encabezados.length);
  const actual = rango.getValues()[0];
  let cambio = false;
  encabezados.forEach(function (h, i) {
    if (String(actual[i]).trim() === '') { actual[i] = h; cambio = true; }
  });
  if (cambio) {
    rango.setValues([actual]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
}

function usuarioActual_() {
  const email = String(Session.getActiveUser().getEmail() || '').toLowerCase().trim();
  if (!email) {
    throw new Error('No se pudo identificar tu correo. Ingresa con tu cuenta de Google ' +
      '(la aplicación debe publicarse como "Usuario que accede a la aplicación web").');
  }
  return email;
}

function esAdmin_(email) {
  return CONFIG.ADMINS.map(lower_).indexOf(String(email || '').toLowerCase().trim()) >= 0;
}

function puede_(email, etapaId) {
  email = String(email || '').toLowerCase();
  if (esAdmin_(email)) return true;
  const e = etapa_(etapaId);
  return !!e && e.emails.map(lower_).indexOf(email) >= 0;
}

function etapa_(id) {
  return ETAPAS.filter(function (e) { return e.id === id; })[0] || null;
}

function textoMaterial_(d, t, s) {
  return [d, t, s].filter(function (x) { return String(x).trim(); }).join(' · ');
}

function limpiar_(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
function norm_(v) { return limpiar_(v).toUpperCase(); }
function lower_(v) { return String(v).toLowerCase().trim(); }
function clave_(d, t, s) { return norm_(d) + '|' + norm_(t) + '|' + norm_(s); }
function unicos_(arr) { return arr.filter(function (x, i) { return arr.indexOf(x) === i; }); }

/** Evita que un texto ingresado se interprete como fórmula. */
function seguro_(v) {
  const s = String(v == null ? '' : v);
  return /^[=+@]/.test(s) ? "'" + s : s;
}

function nombreSeguro_(v) {
  return limpiar_(v).replace(/[\\/:*?"<>|#]/g, '-').slice(0, 120);
}

function fecha_(v) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, CONFIG.ZONA_HORARIA, 'dd-MM-yyyy HH:mm');
  return v ? String(v) : '';
}

function esSi_(v) { return /^s[ií]$/i.test(String(v || '').trim()); }

function esc_(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/** Ejecutar una vez desde el editor para crear encabezados y autorizar permisos. */
function configurarHojas() {
  hoja_(CONFIG.HOJAS.SOLICITUDES, ENC_SOL);
  ETAPAS.forEach(function (e) { if (e.hoja) hoja_(e.hoja, ENC_ETAPA); });
  hoja_(CONFIG.HOJAS.HISTORIAL, ENC_HISTORIAL);
  hoja_(CONFIG.HOJAS.FACTIBILIDAD, ['Solicitud']);
  hoja_(CONFIG.HOJAS.RESPUESTAS_PMO, ['Solicitud']);
  hoja_(CONFIG.HOJAS.ADJUNTOS, ENC_ADJUNTOS);
  hoja_(CONFIG.HOJAS.CODIGOS, ENC_CODIGOS_BASE);
  hoja_(CONFIG.HOJAS.TAREAS, ENC_TAREAS);
  hoja_(CONFIG.HOJAS.FORMATOS, ENC_FORMATOS);
  DriveApp.getFolderById(CONFIG.CARPETA_FACTIBILIDAD_ID).getName();
  return 'Hojas listas. Materiales en catálogo: ' + refrescarCatalogo();
}
