import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const start=html.indexOf('function applyUpdate()'),end=html.indexOf("$('applyupdate').onclick",start);
assert.ok(start>=0&&end>start,'update handler not found');
const code=html.slice(start,end);
const state={disabled:[],hiddenCodes:true,entitlement:'30',carryover:'0',alerts:[],questions:[],reloads:0,accept:false};
const c=vm.createContext({updateReady:true,pending:false,sending:false,leaveAdminSaving:false,leaveAdminLoaded:null,profile:null,navigator:{onLine:true},
 document:{querySelector(sel){assert.ok(sel.startsWith('form button:disabled'));return state.disabled.find(id=>!sel.includes(`:not(#${id})`))||null}},
 $(id){return ({codebox:{classList:{contains:()=>state.hiddenCodes}},leaveadminentitlement:{value:state.entitlement},leaveadmincarryover:{value:state.carryover}})[id]},
 alert:msg=>state.alerts.push(msg),confirm:msg=>(state.questions.push(msg),state.accept),location:{reload:()=>state.reloads++}});
vm.runInContext(code,c);
const reset=()=>{state.alerts=[];state.questions=[];state.reloads=0;state.accept=false;state.disabled=['leaveadminsave','leaveadminreload'];state.hiddenCodes=true;c.updateReady=true;c.pending=false;c.sending=false;c.leaveAdminSaving=false;c.leaveAdminLoaded=null;c.profile=null;c.navigator.onLine=true;state.entitlement='30';state.carryover='0'};
const call=()=>vm.runInContext('applyUpdate()',c);
reset();call();assert.equal(state.alerts.length,0);assert.match(state.questions[0],/Nicht gespeicherte Eingaben/);assert.equal(state.reloads,0);
reset();c.profile={role:'employee'};call();assert.equal(state.questions.length,1);
reset();c.profile={role:'admin'};call();assert.equal(state.questions.length,1);
reset();c.profile={role:'admin'};c.leaveAdminLoaded={entitlement:30,carryover:0};state.entitlement='28.5';call();assert.match(state.questions[0],/Urlaubskonto/);assert.equal(state.reloads,0);assert.equal(state.entitlement,'28.5');
for(const key of ['pending','sending','leaveAdminSaving']){reset();c[key]=true;call();assert.equal(state.alerts.length,1);assert.equal(state.questions.length,0)}
reset();state.disabled.push('loginSubmit');call();assert.equal(state.alerts.length,1);assert.equal(state.questions.length,0);
reset();state.hiddenCodes=false;call();assert.equal(state.alerts.length,1);assert.equal(state.questions.length,0);
reset();c.navigator.onLine=false;call();assert.match(state.alerts[0],/Internetverbindung/);
reset();state.accept=true;call();assert.equal(state.reloads,1);
console.log('PASS update confirmation for login/employee/admin, annual draft, active operation and OTP guards, offline and actual reload confirmation.');
