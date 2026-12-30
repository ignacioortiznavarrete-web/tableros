// Suite completa del servidor (Code.gs + Catalogos.gs) con Apps Script simulado
const M=require('./mock.js');
let ok=0, fail=0; const fallas=[];
function check(nombre, cond, extra){ if(cond){ok++;} else {fail++; fallas.push(nombre+(extra?' → '+extra:''));} console.log((cond?'  ✔ ':'  ✘ ')+nombre+(extra&&!cond?'  ['+extra+']':'')); }
function err(nombre, f, contiene){ try{ f(); check(nombre+' (debía fallar)', false, 'no lanzó error'); } catch(e){ check(nombre, !contiene || e.message.indexOf(contiene)>=0, e.message); } }
function sec(t){ console.log('\n■ '+t); }
const J='jose.ortiz@masisa.com', GI='giovanna.espinoza@masisa.com', TY='tyd@masisa.com', PO='port@masisa.com',
      PR='ignacio.ortiznavarrete@gmail.com', CO='codificacion.corporativa@masisa.com', OP='ramiro.gonzalez@masisa.com', X='otro@masisa.com';
CONFIG.ADMINS.length=0;
ETAPAS.find(e=>e.id==='TYD').emails.push(TY); ETAPAS.find(e=>e.id==='OP_PORTUARIAS').emails.push(PO);
// Reglas (filas reales del formato de la hoja): A desc, C fam, D famNom, E PT, F subfam, G nombre, H/I marca, J/K acabado, L grupo
M.reglas.d[3]=['MEL MDF 2C','','M','MDF','Z202','MLI','MDF Liviano','FM','Fibrofacil Melamina','ME2','Melamina 2 Cara','R'];
M.reglas.d[4]=['MEL MDF 2C','','M','MDF','Z202','MLI','MDF Liviano','FM','Fibrofacil Melamina','ME1','Melamina 1 Cara','R'];
M.reglas.d[5]=['','','','','','D E S N U D O S','','','','','',''];   // fila de sección
M.reglas.d[6]=['MDF STD','','M','MDF','Z201','MST','MDF Standard','ST','Standard','LL','Lijado','C'];
M.reglas.d[7]=['','','M','MDF','Z201','MST','MDF Standard','ST','Standard','SS','Sin Lijar','C'];  // celda combinada en A
M.reglas.d[8]=['PLACA','','A','Aglomerado','Z101','PMA','Placa','PM','Placa','LL','Lijado','C'];
const U=u=>M.setUser(u);
const S=n=>getSolicitudes().find(x=>x.numero===n);
const est=(n,id)=>S(n).etapas.find(e=>e.id===id).estado;
const pm=x=>Object.assign({espesor:'10,00 MM',ancho:'0017',largo:'0078'},x);
const mel=(x,emp)=>({material:'MEL MDF 2C',tipo:'Z202',subfamilia:'MLI',respuestas:pm(Object.assign({acabado:'ME2 - Melamina 2 Cara',diseno:'Blanco',textura:'Liso - L'},x)),empaquetados:emp||[]});
const mdf=(x,emp)=>({material:'MDF STD',tipo:'Z201',subfamilia:'MST',respuestas:pm(Object.assign({acabado:'LL - Lijado'},x)),empaquetados:emp||[]});
const EN=[{destino:'Nacional',empaquetado:'NC / Nacional Cliente',piezas:'40'}], EE=[{destino:'Exportación',empaquetado:'EV / Exportación Vertical',piezas:'20'}];
const base=x=>Object.assign({proyecto:'Proyecto A',solicitante:'Jose Ortiz',destino:['Nacional','Exportación'],embalaje:'No'},x);

sec('1. Catálogo (hoja Reglas)');
const cat=getCatalogo_();
check('lee combinaciones únicas (desc/tipo/subfamilia)', cat.length===3, cat.length);
const c1=cat.find(x=>x.d==='MEL MDF 2C');
check('familia desde columnas C-D', c1.fam==='M - MDF');
check('acabados del material (J-K)', JSON.stringify(c1.acabados)==='["ME2 - Melamina 2 Cara","ME1 - Melamina 1 Cara"]');
check('marca por acabado (H-I)', c1.marcas['ME1 - Melamina 1 Cara']==='FM - Fibrofacil Melamina');
check('grupo R/C (columna L)', c1.g==='R' && cat.find(x=>x.d==='MDF STD').g==='C');
check('celda combinada en A hereda la descripción', cat.find(x=>x.d==='MDF STD').acabados.length===2);

sec('2. Crear solicitud: validaciones');
U(X); err('sólo el PMO crea', ()=>crearSolicitud(base({codigos:[mel({},EN.concat(EE))]})), 'Sólo el PMO');
U(J);
err('proyecto obligatorio', ()=>crearSolicitud(base({proyecto:'',codigos:[mel()]})), 'proyecto');
err('destino obligatorio', ()=>crearSolicitud(base({destino:[],codigos:[mel()]})), 'destino');
err('embalaje obligatorio', ()=>crearSolicitud(base({embalaje:'',codigos:[mel()]})), 'embalaje');
err('detalle de embalaje si es Sí', ()=>crearSolicitud(base({embalaje:'Sí',codigos:[mel()]})), 'detalle del embalaje');
err('al menos un código', ()=>crearSolicitud(base({codigos:[]})), 'al menos un código');
err('material inexistente', ()=>crearSolicitud(base({codigos:[Object.assign(mel(),{material:'NO EXISTE'})]})), 'no existe');
err('tipo que no corresponde', ()=>crearSolicitud(base({codigos:[Object.assign(mel(),{tipo:'Z201'})]})), 'no corresponde');
err('subfamilia que no corresponde', ()=>crearSolicitud(base({codigos:[Object.assign(mel(),{subfamilia:'MST'})]})), 'no corresponde');
err('acabado que no corresponde al material', ()=>crearSolicitud(base({codigos:[mel({acabado:'LL - Lijado'})]})), 'acabado');
err('ancho fuera de catálogo', ()=>crearSolicitud(base({codigos:[mel({ancho:'1234'})]})), 'no es una opción válida');
err('diseño obligatorio en recubierto', ()=>crearSolicitud(base({codigos:[mel({diseno:''})]})), 'Diseño');
err('error indica el número de código', ()=>crearSolicitud(base({codigos:[mel(),mel({diseno:''})]})), 'Código 2');
err('empaquetado E en Nacional', ()=>crearSolicitud(base({codigos:[mel({},[{destino:'Nacional',empaquetado:'EV / Exportación Vertical',piezas:'5'}])]})), 'no es de Nacional');
err('empaquetado N en Exportación', ()=>crearSolicitud(base({codigos:[mel({},[{destino:'Exportación',empaquetado:'NC / Nacional Cliente',piezas:'5'}])]})), 'no es de Exportación');
err('piezas enteras > 0', ()=>crearSolicitud(base({codigos:[mel({},[{destino:'Nacional',empaquetado:'NC / Nacional Cliente',piezas:'0'}])]})), 'piezas');
err('destino del empaquetado no elegido', ()=>crearSolicitud(base({destino:['Nacional'],codigos:[mel({},EE)]})), 'destino de la solicitud');

sec('3. Crear solicitud con 2 códigos (recubierto + desnudo)');
const r1=crearSolicitud(base({embalaje:'Sí',embalajeDetalle:'Film stretch + esquineros',codigos:[mel({tipoProductoPmo:'Madera'},EN.concat(EE)), mdf({diseno:'Blanco'},EN)]}));
check('número correlativo SOL-0001', r1.numero==='SOL-0001');
let s=S('SOL-0001');
check('etapa inicial PMO / En análisis', s.etapaActual==='PMO' && est('SOL-0001','PMO')==='En análisis');
check('2 códigos guardados', s.codigos.length===2);
check('familia y sustrato derivados', s.codigos[0].valores.familia==='M - MDF' && s.codigos[0].valores.sustrato==='MDF');
check('tipo de producto automático (Melamínico / Desnudo)', s.codigos[0].valores.tipoProductoPmo==='Melamínico' && s.codigos[1].valores.tipoProductoPmo==='Desnudo');
check('desnudo: diseño y textura N/A', s.codigos[1].valores.diseno==='N/A' && s.codigos[1].valores.textura==='N/A');
check('acabado único se asigna solo', s.codigos[1].valores.acabado==='LL - Lijado' || s.codigos[1].valores.acabado==='SS - Sin Lijar');
check('empaquetados por destino guardados', s.codigos[0].empaquetados.length===2);
check('detalle de embalaje guardado', s.embalajeDetalle==='Film stretch + esquineros');
check('destino "Nacional y Exportación"', s.destino==='Nacional y Exportación' && s.exportacion===true);
check('hoja Codigos: 2 filas', M.sheets.Codigos.d.filter(r=>r&&r[0]==='SOL-0001').length===2);
check('hoja Respuestas PMO con detalle de embalaje', M.sheets['Respuestas PMO'].d[0].indexOf('Detalle del embalaje especial')>=0);
check('archivo de factibilidad con pestaña PMO', M.fileWrites.some(w=>w[0][0]==='Solicitud PMO'));
check('historial registra la creación', s.historial.some(h=>h.estado==='Creada'));

sec('4. Adjuntos');
const adj=subirAdjunto('SOL-0001','PMO',{nombre:'foto.jpg',tipo:'image/jpeg',datos:'aGVsbG8='});
check('PMO adjunta en cualquier etapa', !!adj.url && S('SOL-0001').adjuntos.length===1);
U(GI); err('Costos no adjunta fuera de su etapa', ()=>subirAdjunto('SOL-0001','COSTOS',{nombre:'a.pdf',tipo:'x',datos:'aGVsbG8='}), 'mientras la solicitud está en su etapa');
U(X); err('usuario sin rol no adjunta', ()=>subirAdjunto('SOL-0001','PMO',{nombre:'a.pdf',tipo:'x',datos:'aGVsbG8='}), 'permiso');

sec('5. Tareas del PMO');
U(GI); err('sólo el PMO agrega tareas', ()=>agregarTarea('SOL-0001',{tipo:'Tarea',descripcion:'x',fecha:'2026-12-30'}), 'Sólo el PMO');
U(J); agregarTarea('SOL-0001',{tipo:'Validación',descripcion:'Validar muestra',fecha:'2026-12-30',responsable:TY});
check('tarea creada con responsable', S('SOL-0001').tareas.length===1 && S('SOL-0001').tareas[0].responsable===TY);
check('correo al responsable', MAILS.slice(-1)[0].indexOf(TY)===0);
const tid=S('SOL-0001').tareas[0].id;
U(GI); err('otro usuario no cierra la tarea', ()=>actualizarTarea(tid,'hecha'), 'responsable');
U(TY); actualizarTarea(tid,'hecha'); check('el responsable la marca hecha', S('SOL-0001').tareas[0].estado==='Hecha');

sec('6. PMO (análisis) → T&D');
U(X); err('sin rol no cambia estado', ()=>actualizarEtapa('SOL-0001','PMO','Enviar a Factibilidad',''), 'permiso');
U(J); err('cancelar exige motivo', ()=>actualizarEtapa('SOL-0001','PMO','Cancelado',''), 'comentario');
err('estado no válido', ()=>actualizarEtapa('SOL-0001','PMO','Aprobado',''), 'no válido');
actualizarEtapa('SOL-0001','PMO','Enviar a Factibilidad','');
check('pasa a T&D', S('SOL-0001').etapaActual==='TYD' && est('SOL-0001','TYD')==='Pendiente');
check('aviso por correo a T&D', MAILS.slice(-1)[0].indexOf(TY)===0);
U(GI); err('Costos no actúa en T&D', ()=>actualizarEtapa('SOL-0001','COSTOS','Enviar a PMO',''), 'se encuentra en');

sec('7. T&D: factibilidad por código');
U(TY);
err('no aprueba sin factibilidad', ()=>actualizarEtapa('SOL-0001','TYD','Aprobado',''), 'código 1, 2');
err('falta un código', ()=>responderFactibilidad('SOL-0001',{codigos:{1:{coproducto:'NO',densidad:'700',certificaciones:'No requiere'}}}), 'código 2');
err('coproducto obligatorio', ()=>responderFactibilidad('SOL-0001',{codigos:{1:{densidad:'700',certificaciones:'No requiere'},2:{coproducto:'NO'}}}), 'Coproducto');
err('coproducto SI exige medidas', ()=>responderFactibilidad('SOL-0001',{codigos:{1:{coproducto:'SI',densidad:'1',certificaciones:'No requiere'},2:{coproducto:'NO'}}}), 'Medidas Coproducto 1');
const FOK={coproducto:'NO',densidad:'700',certificaciones:'No requiere'};
err('densidad obligatoria (T&D)', ()=>responderFactibilidad('SOL-0001',{codigos:{1:{coproducto:'NO',certificaciones:'No requiere'},2:FOK}}), 'Densidad');
err('certificación obligatoria (T&D)', ()=>responderFactibilidad('SOL-0001',{codigos:{1:{coproducto:'NO',densidad:'700'},2:FOK}}), 'Certificaciones');
responderFactibilidad('SOL-0001',{codigos:{1:{coproducto:'NO',densidad:'700',certificaciones:'No requiere'},2:{coproducto:'SI',coproducto1:'15',destinoCoprod:'Venta',densidad:'650',certificaciones:'Gestión de Calidad'}}});
s=S('SOL-0001');
check('factibilidad guardada por código', s.factCodigos[1].densidad==='700' && s.factCodigos[2].coproducto1==='15');
check('respondida = todos los códigos', s.tydRespondida===true);
check('T&D pasa a En revisión', est('SOL-0001','TYD')==='En revisión');
check('hoja Factibilidad: una fila por código', M.sheets.Factibilidad.d.filter(r=>r&&r[0]==='SOL-0001').length===2);
U(J); err('PMO no responde factibilidad', ()=>responderFactibilidad('SOL-0001',{codigos:{1:{coproducto:'NO'},2:{coproducto:'NO'}}}), 'Sólo T&D');
err('PMO no da Aprobado PMO antes de que T&D apruebe', ()=>actualizarEtapa('SOL-0001','TYD','Aprobado PMO',''), 'sólo se puede marcar');
U(TY); err('T&D no se da Aprobado PMO', ()=>actualizarEtapa('SOL-0001','TYD','Aprobado PMO',''), 'Sólo PMO');
const prot0=PROTECCIONES.length;
actualizarEtapa('SOL-0001','TYD','Aprobado','');
check('T&D Aprobado: queda esperando al PMO', S('SOL-0001').etapaActual==='TYD' && S('SOL-0001').estado.indexOf('esperando Aprobado PMO')>=0);
check('factibilidad protegida (sólo PMO edita)', PROTECCIONES.length>prot0 && JSON.stringify(PROTECCIONES.slice(-1)).indexOf(J)>=0);
check('aviso al PMO', MAILS.slice(-1)[0].indexOf(J)===0);
err('T&D ya no modifica la factibilidad', ()=>responderFactibilidad('SOL-0001',{codigos:{1:{coproducto:'NO'},2:{coproducto:'NO'}}}), 'no se puede modificar');
err('T&D ya no cambia su estado', ()=>actualizarEtapa('SOL-0001','TYD','En revisión',''), 'ya envió');
U(J); err('Devuelto exige comentario', ()=>actualizarEtapa('SOL-0001','TYD','Devuelto por PMO',''), 'comentario');
actualizarEtapa('SOL-0001','TYD','Devuelto por PMO','Revisar densidad');
check('devuelta a T&D y desbloqueada', est('SOL-0001','TYD')==='Devuelto por PMO' && PROTECCIONES.slice(-1)[0]==='QUITADA');
U(TY); responderFactibilidad('SOL-0001',{codigos:{1:{coproducto:'SI',coproducto1:'60',coproducto2:'110',destinoCoprod:'Venta',densidad:'680',certificaciones:'No requiere',centroSustrato:'TCP5_Tableros Mapal'},2:{coproducto:'NO',densidad:'600',certificaciones:'No requiere'}}});
check('T&D corrige', S('SOL-0001').factCodigos[1].densidad==='680');
actualizarEtapa('SOL-0001','TYD','Aprobado','');
U(J); actualizarEtapa('SOL-0001','TYD','Aprobado PMO','');
check('Aprobado PMO → Costos', S('SOL-0001').etapaActual==='COSTOS');

sec('8. Costos');
U(GI); subirAdjunto('SOL-0001','COSTOS',{nombre:'costeo.xlsx',tipo:'x',datos:'aGVsbG8='});
check('Costos adjunta en su etapa', S('SOL-0001').adjuntos.length===2);
actualizarEtapa('SOL-0001','COSTOS','Enviar a PMO','');
check('Enviar a PMO: espera al PMO', S('SOL-0001').estado.indexOf('esperando Aprobado PMO')>=0);
err('Costos ya no cambia estado', ()=>actualizarEtapa('SOL-0001','COSTOS','En revisión',''), 'ya envió');
err('Costos ya no adjunta', ()=>subirAdjunto('SOL-0001','COSTOS',{nombre:'b.xlsx',tipo:'x',datos:'aGVsbG8='}), 'ya envió');
U(J); actualizarEtapa('SOL-0001','COSTOS','Aprobado PMO','');
check('Aprobado PMO → Operaciones Portuarias (hay exportación)', S('SOL-0001').etapaActual==='OP_PORTUARIAS');

sec('9. Operaciones Portuarias: propone otro PAK');
U(PO); err('propuesta exige comentario', ()=>actualizarEtapa('SOL-0001','OP_PORTUARIAS','Propone otro PAK',''), 'comentario');
actualizarEtapa('SOL-0001','OP_PORTUARIAS','Propone otro PAK','Usar EH en el código 1');
check('aviso al PMO', MAILS.slice(-1)[0].indexOf(J)===0 && MAILS.slice(-1)[0].indexOf('Propone otro PAK')>0);
U(J); editarSolicitud('SOL-0001', base({embalaje:'Sí',embalajeDetalle:'Film stretch + esquineros',codigos:[mel({},EN.concat([{destino:'Exportación',empaquetado:'EH / Exportación Horizontal',piezas:'20'}])), mdf({},EN.concat(EE))]}));
check('PMO corrige el PAK sin reiniciar el flujo', S('SOL-0001').etapaActual==='OP_PORTUARIAS' && est('SOL-0001','OP_PORTUARIAS')==='Pendiente');
check('historial registra el cambio de empaquetado', S('SOL-0001').historial.slice(-1)[0].comentario.indexOf('Empaquetados')>=0);
U(PO); actualizarEtapa('SOL-0001','OP_PORTUARIAS','Aprobado','');
check('→ Producción', S('SOL-0001').etapaActual==='PRODUCCION');

sec('10. Producción → PMO (validación) → Codificación (briefing) → Operaciones');
U(PR); actualizarEtapa('SOL-0001','PRODUCCION','Aprobado','');
check('→ PMO validación (2ª instancia)', S('SOL-0001').etapaActual==='PMO_VALIDACION');
U(J);
editarSolicitud('SOL-0001', base({embalaje:'Sí',embalajeDetalle:'Film stretch + esquineros',codigos:[mel({},EN), mdf({},EN.concat(EE))]}));
check('edición en validación no reinicia', S('SOL-0001').etapaActual==='PMO_VALIDACION');
err('no solicita creación sin empaquetados completos', ()=>actualizarEtapa('SOL-0001','PMO_VALIDACION','Solicitar creación códigos',''), 'código 1');
editarSolicitud('SOL-0001', base({embalaje:'Sí',embalajeDetalle:'Film stretch + esquineros',codigos:[mel({},EN.concat(EE)), mdf({},EN.concat(EE))]}));
actualizarEtapa('SOL-0001','PMO_VALIDACION','Solicitar creación códigos','');
s=S('SOL-0001');
check('→ Codificación', s.etapaActual==='CODIFICACION');
check('briefing creado (URL en la solicitud)', !!s.briefingUrl);
const LB=LIBROS.find(l=>/^Briefing /.test(l.nombre));
check('archivo "Briefing 1 - Proyecto A" (N° correlativo + proyecto)', LB && LB.nombre==='Briefing 1 - Proyecto A', LB&&LB.nombre);
check('N° de briefing en la solicitud', s.briefingNum==='1', s.briefingNum);
check('guardado en Briefing/Jose Ortiz (carpeta Briefing compartida)', MOVIDOS.some(m=>m[0]===LB.id && m[1]==='Jose Ortiz' && m[2]==='1DEHaQKMmbigOfQgMbHaGp6CTjGjc0ymA'), JSON.stringify(MOVIDOS));
check('pestañas Inicio Requerimiento + Cargar a SAP por tipo de material', LB.hojas.map(h=>h.name).join(',')==='Inicio Requerimiento Z202,Cargar a SAP Z202,Inicio Requerimiento Z201,Cargar a SAP Z201', LB.hojas.map(h=>h.name).join(','));
const IR=LB.hojas[0], col=t=>ENC_BRIEFING.indexOf(t)+2, v11=t=>IR.celda(11,col(t));
check('encabezado: NÚMERO BRIEFING = 1 y AUTORIZA CREACIÓN = Jose Ortiz', IR.celda(2,2)==='NÚMERO BRIEFING' && IR.celda(2,7)===1 && IR.celda(2,9)==='Jose Ortiz');
check('grupos DATOS DE VENTAS 1/2, MARKETING, T&D en la fila 6', IR.celda(6,7)==='DATOS DE VENTAS 1' && IR.celda(6,26)==='DATOS DE VENTAS 2' && IR.celda(6,34)==='DATOS MARKETING' && IR.celda(6,35)==='DATOS TECNOLOGÍA Y DESARROLLO');
check('fila 10 con las 38 columnas del briefing (B..AM)', IR.celda(10,2)==='Correlativo' && IR.celda(10,39)==='Co-Producto 3');
check('Tipo de Material Z202_MDF_MELAMINICO, familia/subfamilia/marca/acabado', v11('Tipo de Material (PT)')==='Z202_MDF_MELAMINICO' && v11('Familia')==='M - MDF' && v11('SubFamilia')==='MLI - MDF Liviano' && v11('Marca')==='FM - Fibrofacil Melamina' && v11('Acabado')==='ME2 - Melamina 2 Cara', [v11('Tipo de Material (PT)'),v11('SubFamilia'),v11('Marca')].join('|'));
check('medidas, color, textura, terminación (Liso → Mate), caras = 2', v11('Espesor')==='10,00 MM' && v11('Ancho')==='0017' && v11('Largo')==='0078' && v11('Color Diseño')==='Blanco' && v11('Textura')==='Liso' && v11('Terminación')==='Mate' && String(v11('Caras'))==='2', ['Espesor','Ancho','Largo','Color Diseño','Textura','Terminación','Caras'].map(v11).join('|'));
check('Nacional+Exportación: sólo empaquetado de exportación, piezas "20 UN"', IR.celda(11,col('Tipo Paquete'))==='EV / Exportación Vertical' && IR.celda(11,col('Cantidad Piezas'))==='20 UN');
check('centro, contacto PMO, densidad y coproductos de T&D', v11('Centro')==='TCP5' && v11('Info Contacto')==='jose.ortiz@masisa.com' && v11('Densidad')==='680' && v11('Co-Producto 1')==='60' && v11('Co-Producto 2')==='110');
check('observaciones: embalaje especial', String(v11('Observaciones')).indexOf('Film stretch')>=0);
const SAP=LB.hojas[1], sap=k=>{for(let r=6;r<40;r++) if(SAP.celda(r,2)===k) return SAP.celda(r,3);};
check('Cargar a SAP: claves (Z202, M, MLI, color BB, textura L, terminación M, paquete EV)', SAP.celda(5,3)==='Pos. 1' && sap('Tipo de Material (PT)')==='Z202' && sap('Familia')==='M' && sap('SubFamilia')==='MLI' && sap('Color Diseño')==='BB' && sap('Textura')==='L' && sap('Terminación')==='M' && sap('Tipo Paquete')==='EV', ['Tipo de Material (PT)','Familia','SubFamilia','Color Diseño','Textura','Terminación','Tipo Paquete'].map(sap).join('|'));
const IR2=LB.hojas[2];
check('desnudo (Z201): sin color/textura, clave color 00', IR2.celda(11,col('Tipo de Material (PT)'))==='Z201_MDF_DESNUDO' && !IR2.celda(11,col('Color Diseño')) && LB.hojas[3].celda(14,3)==='00', LB.hojas[3].celda(14,3));
check('registro en la hoja Briefings', M.sheets.Briefings.d[1][0]===1 && M.sheets.Briefings.d[1][1]==='SOL-0001' && M.sheets.Briefings.d[1][3]==='Jose Ortiz');
U(CO); actualizarEtapa('SOL-0001','CODIFICACION','Aprobado','');
U(OP); actualizarEtapa('SOL-0001','OPERACIONES','Aprobado','');
check('Finalizada', S('SOL-0001').etapaActual==='FINALIZADA' && S('SOL-0001').estado==='Finalizada');
check('aviso de finalización al PMO', MAILS.slice(-1)[0].indexOf(J)===0 && MAILS.slice(-1)[0].indexOf('Finalizada')>0);
err('no se modifica una finalizada', ()=>actualizarEtapa('SOL-0001','OPERACIONES','Aprobado',''), 'finalizada');

sec('11. Solicitud sólo Nacional, Enviar a Costos (omite T&D), cancelar y reabrir');
U(J); crearSolicitud(base({destino:['Nacional'],codigos:[mel({},EN)]}));
actualizarEtapa('SOL-0002','PMO','Enviar a Costos','');
check('T&D queda Omitido y pasa a Costos', S('SOL-0002').etapaActual==='COSTOS' && est('SOL-0002','TYD')==='Omitido');
U(GI); actualizarEtapa('SOL-0002','COSTOS','Enviar a PMO',''); U(J); actualizarEtapa('SOL-0002','COSTOS','Aprobado PMO','');
check('Nacional: salta Operaciones Portuarias → Producción', S('SOL-0002').etapaActual==='PRODUCCION');
U(PR); actualizarEtapa('SOL-0002','PRODUCCION','Aprobado','');
U(J); actualizarEtapa('SOL-0002','PMO_VALIDACION','Solicitar creación códigos','');
check('segundo briefing: N° 2', S('SOL-0002').briefingNum==='2' && LIBROS.some(l=>l.nombre==='Briefing 2 - Proyecto A'), S('SOL-0002').briefingNum);
const url2=S('SOL-0002').briefingUrl;
editarSolicitud('SOL-0002', base({destino:['Nacional'],codigos:[mel({},EN)]}));   // vuelve a PMO (análisis)
actualizarEtapa('SOL-0002','PMO','Enviar a Costos',''); U(GI); actualizarEtapa('SOL-0002','COSTOS','Enviar a PMO','');
U(J); actualizarEtapa('SOL-0002','COSTOS','Aprobado PMO',''); U(PR); actualizarEtapa('SOL-0002','PRODUCCION','Aprobado','');
U(J); actualizarEtapa('SOL-0002','PMO_VALIDACION','Solicitar creación códigos','');
check('al volver a pedir la creación se mantiene el N° 2 y el archivo anterior va a la papelera',
  S('SOL-0002').briefingNum==='2' && S('SOL-0002').briefingUrl!==url2 && PAPELERA.length===1 && M.sheets.Briefings.getLastRow()===3, JSON.stringify([S('SOL-0002').briefingNum, PAPELERA, M.sheets.Briefings.getLastRow()]));
crearSolicitud(base({destino:['Nacional'],codigos:[mel({},EN)]}));
actualizarEtapa('SOL-0003','PMO','Cancelado','Cliente desistió');
check('cancelada', S('SOL-0003').etapaActual==='CANCELADA');
U(GI); err('no se actúa sobre una cancelada', ()=>actualizarEtapa('SOL-0003','COSTOS','Enviar a PMO',''), 'cancelada');
U(J); editarSolicitud('SOL-0003', base({destino:['Nacional'],codigos:[mel({},EN)]}));
check('editarla la reabre en PMO (en análisis)', S('SOL-0003').etapaActual==='PMO' && est('SOL-0003','PMO')==='En análisis');

sec('12. Edición en otra etapa reinicia al PMO');
crearSolicitud(base({codigos:[mel({},EN.concat(EE))]}));
actualizarEtapa('SOL-0004','PMO','Enviar a Factibilidad','');
editarSolicitud('SOL-0004', base({proyecto:'Proyecto B',codigos:[mel({},EN.concat(EE))]}));
check('vuelve a PMO y T&D queda Reiniciado', S('SOL-0004').etapaActual==='PMO' && est('SOL-0004','TYD')==='Reiniciado');
check('historial registra el cambio de proyecto', S('SOL-0004').historial.slice(-1)[0].comentario.indexOf('Proyecto A → Proyecto B')>=0);

sec('13. Compatibilidad con datos antiguos');
const sol=M.sheets['Solicitudes PMO']; const filaAnt=sol.getLastRow()+1;
sol.d[filaAnt-1]=['SOL-0099','PLACA','','','En Liberación PMO','X','Y','Z101','PMA','f','LIBERACION_PMO','Aprobado','','x','folder','f','No','','Nacional','No'];
const old=S('SOL-0099');
check('solicitud antigua sin hoja Codigos = 1 código', old && old.codigos.length===1 && old.codigos[0].material==='PLACA');
check('paso LIBERACION_PMO → PMO validación', old.etapaActual==='PMO_VALIDACION');

sec('14. Diseños desde la planilla "Diseños"');
U(J);
const dis=getInicio().preguntasPmo.find(p=>p.id==='diseno').opciones;
check('lista = columna Tipo, sin "Desnudo" ni repetidos', JSON.stringify(dis)==='["Blanco","Roble Moro","Azul Pacifico"]', JSON.stringify(dis));
err('diseño que no está en la planilla', ()=>crearSolicitud(base({codigos:[mel({diseno:'Abedul - AB'})]})), 'no es una opción válida');

sec('15. Especificación especial (PMO)');
const pe=getInicio().preguntasPmo.find(p=>p.id==='especificacion');
check('combobox con Densidad / Certificación / Otra', pe && pe.opciones.join(',')==='Densidad,Certificación,Otra');
err('opción no válida', ()=>crearSolicitud(base({codigos:[mel({especificacion:'Color'})]})), 'no es una opción válida');
err('si se elige, exige el detalle', ()=>crearSolicitud(base({codigos:[mel({especificacion:'Densidad'})]})), 'Detalle de la especificación');
const rE=crearSolicitud(base({codigos:[mel({especificacion:'Certificación',especificacionDetalle:'FSC'})]}));
const cE=S(rE.numero).codigos[0].valores;
check('se guarda la especificación y su detalle', cE.especificacion==='Certificación' && cE.especificacionDetalle==='FSC');
const rE2=crearSolicitud(base({codigos:[mel()]}));
check('es opcional (sin especificación, el detalle queda N/A)', S(rE2.numero).codigos[0].valores.especificacionDetalle==='N/A');

sec('16. Código existente en BaseDatos');
const bd=M.mkSheet('BaseDatos'); M.sheets.BaseDatos=bd;
bd.d.splice(0,1,
 ['Material','Texto breve de material','Ce.','TpMt','Origen de Producto','Familia de Producto','Subfamilia de Producto','Grupo de Producto','Acabado de Producto','Marca de Producto','Espesor de Producto','Formato de Producto','Calidad de Producto','Emisión de Producto','Color-Diseño-Especie Produc','Textura de Producto','Terminación de Producto'],
 ['78710','MEL MDF Blanco Liso 10X17X78','TCP7','Z202','Chile','MDF','MDF  Liviano','Recubierto','Melamina 2 Caras','Melamina MDF','10,00 mm','0017X0078','Primera','Emisión 1','Blanco','Liso','Mate'],
 ['78710','MEL MDF Blanco Liso 10X17X78','TCP5','Z202','Chile','MDF','MDF  Liviano','Recubierto','Melamina 2 Caras','Melamina MDF','10,00 mm','0017X0078','Primera','Emisión 1','Blanco','Liso','Mate'],
 ['31789','MDF STD 10X17X78','TCP5','Z201','Chile','MDF','MDF Standard','Crudo','Lijado/Lijado','Fibrofacil Standard','10,00 mm','0017X0078','Primera','Emisión 1','Desnudo']);
_baseDatos=null;
err('melamina igual a una de BaseDatos (Caras/Cara, mm/MM, espacios dobles)', ()=>crearSolicitud(base({codigos:[mel()]})), 'ya existe en BaseDatos: 78710');
_baseDatos=null;
err('desnudo igual (Lijado/Lijado = Lijado, color Desnudo)', ()=>crearSolicitud(base({codigos:[mdf()]})), '31789');
_baseDatos=null;
err('el error indica el número de código', ()=>crearSolicitud(base({codigos:[mel({diseno:'Roble Moro'}),mel()]})), 'Código 2: el código ya existe');
_baseDatos=null;
const nOk=crearSolicitud(base({codigos:[mel({diseno:'Roble Moro'}), mel({textura:'Soft - S'}), mel({espesor:'0,60 MM'}), mel({largo:'0115'}), mel({acabado:'ME1 - Melamina 1 Cara'})]})).numero;
check('cambia diseño / textura / espesor / largo / acabado → no existe, se guarda', !!S(nOk));
const ver=verificarCodigoExistente({material:'MEL MDF 2C',tipo:'Z202',subfamilia:'MLI',respuestas:pm({acabado:'ME2 - Melamina 2 Cara',diseno:'Blanco',textura:'Liso - L'})});
check('verificación en pantalla devuelve el código (una vez aunque esté en 2 centros)', ver.length===1 && ver[0].material==='78710' && ver[0].texto.indexOf('MEL MDF')===0, JSON.stringify(ver));
check('verificación con datos incompletos no falla', verificarCodigoExistente({material:'MEL MDF 2C'}).length===0);
M.sheets.BaseDatos=undefined; delete M.sheets.BaseDatos; _baseDatos=null;

sec('17. getInicio (datos para la interfaz)');
U(J); const ini=getInicio();
check('roles del PMO', ini.roles.indexOf('PMO')>=0 && ini.roles.indexOf('PMO_VALIDACION')>=0);
check('flujo de 8 etapas', ini.etapas.map(e=>e.id).join(',')==='PMO,TYD,COSTOS,OP_PORTUARIAS,PRODUCCION,PMO_VALIDACION,CODIFICACION,OPERACIONES', ini.etapas.map(e=>e.id).join(','));
check('catálogos y preguntas', ini.preguntasPmo.length>5 && ini.preguntas.length>20 && ini.empaquetados.length===17);
require('fs').writeFileSync(process.argv[2]||require('os').devNull, 'window.__INICIO='+JSON.stringify(ini)+';');

console.log('\nRESULTADO: '+ok+' correctas, '+fail+' con error');
if(fallas.length) console.log('Fallas:\n - '+fallas.join('\n - '));
