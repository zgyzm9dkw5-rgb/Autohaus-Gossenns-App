#!/usr/bin/env node
// Run: node personalpilot-leave-admin-ui-tests.mjs /path/to/checkout/index.html
// Base main 1a4a471da3cdd5a488ee0716232af9a0eef510d6, after personalpilot-leave-fixes-1a4a471d.patch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src=readFileSync(process.argv[2]||'index.html','utf8');
const start=src.indexOf('let leaveAdminRevision=0'),end=src.indexOf('async function removeEmployee(',start);
assert(start>=0&&end>start,'missing admin entitlement UI code');
const code=src.slice(start,end);
const mock=`
const ids=['leaveadminpanel','leaveadminemployee','leaveadminyear','leaveadminentitlement','leaveadmincarryover','leaveadminsave','leaveadminreload','leaveadminmsg','leaveadminform'];
const nodes=Object.fromEntries(ids.map(id=>[id,{value:'',textContent:'',disabled:false,innerHTML:'',hidden:false}]));
nodes.leaveadminpanel.classList={toggle(_cls,value){nodes.leaveadminpanel.hidden=value}};
const $=id=>nodes[id];const esc=v=>String(v??'').replace(/[<>"&']/g,c=>({'<':'&lt;','>':'&gt;','"':'&quot;','&':'&amp;',"'":'&#39;'})[c]);
const profile={role:'admin'},user={id:'boss'};
const people=[{user_id:'a',first_name:'A <test>',last_name:'User',employee_number:'A1',annual_leave_days:30,active:true},{user_id:'b',first_name:'B',last_name:'User',employee_number:'B1',annual_leave_days:25,active:true},{user_id:'boss',first_name:'Boss',last_name:'User',employee_number:'AD',annual_leave_days:30,active:true},{user_id:'inactive',active:false}];
const state={rpcCalls:[],reads:[],balances:0,defers:{},delay:false,existing:{},rpcError:false};
const db={from(table){let params={};const q={select(){return q},eq(k,v){params[k]=v;return q},maybeSingle(){state.reads.push({table,...params});if(state.delay)return new Promise(resolve=>state.defers[params.employee_id]=resolve);return Promise.resolve({data:state.existing[params.employee_id+':'+params.year]||null})}};return q;},
rpc(name,params){state.rpcCalls.push({name,params});return Promise.resolve(state.rpcError?{error:{message:'test error'}}:{data:{id:'saved'}})}};
const balances=async()=>{state.balances++};
`;
const exercise=`
renderLeaveAdmin();
assert.equal(nodes.leaveadminpanel.hidden,false);
assert(nodes.leaveadminemployee.innerHTML.includes('A &lt;test&gt; User'));
assert(!nodes.leaveadminemployee.innerHTML.includes('inactive'));
assert.equal(nodes.leaveadminsave.disabled,true);
nodes.leaveadminemployee.value='a';nodes.leaveadminyear.value='2027';await loadLeaveAdmin();
assert.equal(nodes.leaveadminentitlement.value,30);assert.equal(nodes.leaveadmincarryover.value,0);assert.equal(nodes.leaveadminsave.disabled,false);
nodes.leaveadminentitlement.value='28.5';nodes.leaveadmincarryover.value='2.5';
const beforeRefresh=state.reads.length;renderLeaveAdmin();await loadLeaveAdmin();assert.equal(state.reads.length,beforeRefresh);assert.equal(nodes.leaveadminentitlement.value,'28.5');assert.equal(nodes.leaveadmincarryover.value,'2.5');
await saveLeaveAdmin({preventDefault(){}});
assert.deepEqual(state.rpcCalls[0],{name:'set_leave_balance',params:{p_employee_id:'a',p_year:2027,p_entitlement:28.5,p_carryover:2.5}});
assert.equal(nodes.leaveadminmsg.textContent,'Urlaubskonto für 2027 gespeichert.');
assert.equal(nodes.leaveadminsave.disabled,false);
state.existing['a:2027']={entitlement:29.5,carryover:1.5};await loadLeaveAdmin(true);
assert.equal(nodes.leaveadminentitlement.value,29.5);assert.equal(nodes.leaveadmincarryover.value,1.5);
nodes.leaveadminentitlement.value='29.3';await saveLeaveAdmin({preventDefault(){}});
assert.equal(state.rpcCalls.length,1);assert(nodes.leaveadminmsg.textContent.includes('halben'));
nodes.leaveadminentitlement.value='29.5';nodes.leaveadminyear.value='2028';await saveLeaveAdmin({preventDefault(){}});
assert.equal(state.rpcCalls.length,1);assert(nodes.leaveadminmsg.textContent.includes('neu laden'));
state.delay=true;nodes.leaveadminyear.value='2027';nodes.leaveadminemployee.value='a';const first=loadLeaveAdmin(true);
nodes.leaveadminemployee.value='b';const second=loadLeaveAdmin();state.defers.b({data:{entitlement:24,carryover:3}});await second;state.defers.a({data:{entitlement:12,carryover:0}});await first;
assert.equal(nodes.leaveadminentitlement.value,24);assert.equal(nodes.leaveadmincarryover.value,3);assert.equal(leaveAdminLoaded.id,'b');state.delay=false;
nodes.leaveadminemployee.value='boss';await loadLeaveAdmin();state.rpcError=true;await saveLeaveAdmin({preventDefault(){}});
assert(nodes.leaveadminmsg.textContent.includes('nicht gespeichert'));assert.equal(nodes.leaveadminsave.disabled,false);assert.equal(state.balances,0);
state.rpcError=false;await saveLeaveAdmin({preventDefault(){}});assert.equal(state.balances,1);
profile.role='employee';renderLeaveAdmin();assert.equal(nodes.leaveadminpanel.hidden,true);
const previous=state.rpcCalls.length;await saveLeaveAdmin({preventDefault(){}});assert.equal(state.rpcCalls.length,previous);
console.log('PASS entitlement UI: active staff selection, escaped name, default and stored year amount, half-day save payload, invalid fraction, stale selection and response guards, draft preservation on refresh, errors/retry, self-refresh, employee denied.');
`;
await new Function('assert',`return(async()=>{${mock}${code}${exercise}})()`)(assert);
