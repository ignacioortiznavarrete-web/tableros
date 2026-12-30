// Simulación de Apps Script para probar apps-script/Code.gs con Node (no se copia a Apps Script).
// Simulación mínima de Apps Script (SpreadsheetApp, DriveApp, etc.) para probar Code.gs con Node
const fs=require('fs');
function mkSheet(name){const d=[[]];const sh={name,d,
 getLastRow:()=>{let n=0;d.forEach((r,i)=>{if(r&&r.some(v=>v!==''&&v!=null))n=i+1});return n},
 getMaxColumns:()=>60, getDataRange:()=>sh.getRange(1,1,Math.max(sh.getLastRow(),1),sh.getLastColumn()), getLastColumn:()=>Math.max(...d.map(r=>r?r.length:0),1), insertColumnsAfter(){}, setFrozenRows(){},
 deleteRow(i){d.splice(i-1,1)}, appendRow(row){d[sh.getLastRow()]=row.slice()},
 getRange(r,c,nr=1,nc=1){const rg={
  getValues:()=>Array.from({length:nr},(_,i)=>Array.from({length:nc},(_,j)=>((d[r-1+i]||[])[c-1+j])??'')),
  getValue:()=>rg.getValues()[0][0],
  setValues(v){v.forEach((row,i)=>{d[r-1+i]=d[r-1+i]||[];row.forEach((x,j)=>d[r-1+i][c-1+j]=x)});return rg},
  setValue(x){return rg.setValues([[x]])}, setFontWeight(){return rg}};return rg}};return sh}
const any=()=>new Proxy(function(){},{get:()=>any(),apply:()=>any()});
const fileWrites=[];
global.PROTECCIONES=[]; const fileSheet={protect(){const p={setDescription(){return p},removeEditors(){},getEditors(){return []},canDomainEdit(){return false},addEditors(e){PROTECCIONES.push(e)}};return p},getProtections(){return [{remove(){PROTECCIONES.push('QUITADA')}}]},setName(){},clear(){},getMaxRows:()=>5,getMaxColumns:()=>2,setRowHeight(){},setColumnWidth(){},setFrozenRows(){},
 getRange(){return new Proxy({},{get:(t,k)=>k==='setValues'?(v)=>{fileWrites.push(v);return any()}:()=>any()})}};
const sheets={}; const reglas=mkSheet('Reglas'); sheets.Reglas=reglas;
global.__U='jose.ortiz@masisa.com';
const SSID='15CthLu7g7xMfp6KNg8veRVQQS0sah7QRbRCpoSEOoLo';
// Planilla "Diseños" (columna Tipo)
const disenos=mkSheet('Hoja 1'); disenos.d.splice(0,1,['id','Tipo','Abreviado'],['1','Desnudo','0'],['2','Blanco','BB'],['3','Roble Moro','RM'],['4','Azul Pacifico','APA'],['5','Azul Pacifico','APA']);
const DISENOS_ID='184knY_5_zweDarfvDP_uYHh2bQzp9Juv3b1Qcn6cjs4';
const main={getSheetByName:n=>sheets[n]||null,insertSheet:n=>(sheets[n]=mkSheet(n))};
global.SpreadsheetApp={openById:id=>id===SSID?main:id===DISENOS_ID?{getSheets:()=>[disenos]}:{getSheetByName:n=>n==='Factibilidad'?null:fileSheet,getSheets:()=>[fileSheet],insertSheet:()=>fileSheet,rename(){}},flush(){},
 create:()=>({getId:()=>'f1',getSheets:()=>[fileSheet],getSheetByName:()=>null,insertSheet:()=>fileSheet}),BorderStyle:{},ProtectionType:{SHEET:'SHEET'}};
const URL='https://docs.google.com/spreadsheets/d/ABCDEFGHIJKLMNOPQRSTUVWXYZ123/edit';
const folder={getFolders:()=>({hasNext:()=>false}),createFolder:()=>folder,getUrl:()=>'https://drive.google.com/drive/folders/FOLDERID1234567',
  createFile:b=>({getMimeType:()=>b.t,getUrl:()=>'fileurl/'+b.n,getId:()=>'ID'+b.n})};
global.DriveApp={getFolderById:()=>folder,getFileById:()=>({moveTo(){},getUrl:()=>URL})};
global.Session={getActiveUser:()=>({getEmail:()=>global.__U})};
global.LockService={getScriptLock:()=>({waitLock(){},releaseLock(){}})};
global.CacheService={getScriptCache:()=>({get:()=>null,put(){},remove(){}})};
global.MAILS=[]; global.MailApp={sendEmail:o=>MAILS.push(o.to+' | '+o.subject)}; global.ScriptApp={getService:()=>({getUrl:()=>'url'})};
global.Utilities={formatDate:(d,z,f)=>f==='yyyy-MM-dd'?d.toISOString().slice(0,10):'fecha',base64Decode:x=>Buffer.from(x,'base64'),newBlob:(b,t,n)=>({t,n})};
const dir=process.env.GS_DIR || require('path').join(__dirname, '..', 'apps-script');
require('vm').runInThisContext(fs.readFileSync(dir+'/Catalogos.gs','utf8')+fs.readFileSync(dir+'/Code.gs','utf8'), {filename:'Code.gs'});
module.exports={sheets,reglas,disenos,mkSheet,fileWrites,setUser:u=>{global.__U=u}};
