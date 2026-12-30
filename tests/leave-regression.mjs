#!/usr/bin/env node
// Run: node personalpilot-leave-tests.mjs /path/to/checkout/index.html
// Base commit: 1a4a471da3cdd5a488ee0716232af9a0eef510d6 (same index.html blob as rebuild d4c3fa15eb8425d3adc699e8ec0d98952019ba98)
// Original index.html blob SHA: aabee4c7c7c41a1e0d134fbaf1a88e66f9473956
// Synthetic direct frontend-function tests, no network/production dependencies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(process.argv[2] || 'index.html', 'utf8');
const baseline=process.argv.includes('--baseline');
const read = (start,end) => {
 const a=src.indexOf(start), b=src.indexOf(end,a+start.length);
 assert(a>=0&&b>a, 'Could not extract '+start+'; rebase test against current source');
 return src.slice(a,b);
};
const dateFunctions=read('function easterSunday(', 'function badge(')+read('function dateKey(', 'async function loadCalendar(');
const balanceFunction=read('async function balances(', 'async function leaves(');
const reviewFunction=read('async function review(', 'async function staff(');

const {wd,rpHolidayKeys}=new Function(dateFunctions+';return {wd,rpHolidayKeys}')();
const holidays2026=['2026-01-01','2026-04-03','2026-04-06','2026-05-01','2026-05-14','2026-05-25','2026-06-04','2026-10-03','2026-11-01','2026-12-25','2026-12-26'];
const holidays2027=['2027-01-01','2027-03-26','2027-03-29','2027-05-01','2027-05-06','2027-05-17','2027-05-27','2027-10-03','2027-11-01','2027-12-25','2027-12-26'];
// Official reference: https://mdi.rlp.de/themen/buerger-und-staat/verfassung-und-verwaltung/sonn-und-feiertagsrecht
assert.deepEqual([...rpHolidayKeys(2026)].sort(),holidays2026);
assert.deepEqual([...rpHolidayKeys(2027)].sort(),holidays2027);
for (const [a,b,n] of [
 ['2026-04-02','2026-04-07',2],['2026-12-24','2027-01-04',6],['2027-03-26','2027-03-29',0],
 ['2027-05-06','2027-05-07',1],['2027-05-27','2027-05-28',1],['2027-11-01','2027-11-01',0],
 ['2027-06-05','2027-06-06',0],['2027-01-03','2027-01-04',1],['2027-01-05','2027-01-04',0],
 ['2026-12-30','2027-01-05',4]
]) assert.equal(wd(a,b),n,a+' to '+b);

const baseRows=[
 {id:'one',employee_id:'a',status:'approved',start_date:'2026-12-30',end_date:'2027-01-05',days:4},
 {id:'two',employee_id:'a',status:'approved',start_date:'2027-01-10',end_date:'2027-01-11',days:1},
 {id:'three',employee_id:'a',status:'pending',start_date:'2027-01-20',end_date:'2027-01-21',days:2},
 {id:'four',employee_id:'b',status:'approved',start_date:'2027-02-01',end_date:'2027-02-05',days:5}
];
const mockBalance=`const nodes={},$=id=>nodes[id]||=( {textContent:''}), profile={annual_leave_days:30,role:'admin'}, user={id:'a'};
const make=(table)=>{let rows=table==='leave_requests'?data:[{employee_id:'a',year,entitlement:30,carryover:0}];let ranged=false;let q={select(){return q},eq(k,v){rows=rows.filter(x=>x[k]===v);return q},gte(k,v){rows=rows.filter(x=>x[k]>=v);return q},lte(k,v){rows=rows.filter(x=>x[k]<=v);return q},order(){rows=rows.slice().sort((x,y)=>x.id.localeCompare(y.id));return q},range(a,b){pageCount++;ranged=true;rows=rows.slice(a,b+1);return q},maybeSingle(){return Promise.resolve({data:rows[0]||null})},then(resolve){resolve({data:ranged?rows:rows.slice(0,1000)})}};return q};
const db={from:make};`;
const runBalance=async (year,data=baseRows)=>{
 const fn=new Function('year','data',`return (async()=>{let pageCount=0;class Date extends globalThis.Date {constructor(...a){super(...(a.length?a:[year+'-01-08T12:00:00+01:00']))}} ${dateFunctions} ${mockBalance} ${balanceFunction} await balances();return {nodes,pageCount}})()`);
 return fn(year,data);
};
assert.equal((await runBalance(2026)).nodes.remaining.textContent,'28 Tage übrig');
assert.equal((await runBalance(2027)).nodes.remaining.textContent,'27 Tage übrig');
const manualAdjustment={id:'adjustment',employee_id:'a',status:'approved',start_date:'2027-02-01',end_date:'2027-02-01',days:0.5};
assert.equal((await runBalance(2027,[manualAdjustment])).nodes.remaining.textContent,'29.5 Tage übrig','preserve stored manual half-day within one year');
const manyRows=Array.from({length:1001},(_,i)=>({id:String(i).padStart(4,'0'),employee_id:'a',status:'approved',start_date:'2027-02-01',end_date:'2027-02-01',days:1}));
const many=await runBalance(2027,manyRows);
if(baseline){
 assert.equal(many.nodes.remaining.textContent,'0 Tage übrig');
 assert.equal(many.pageCount,0);
 console.log('BASELINE GAP: 1001 rows show 0 remaining, no pagination (expected after hardening: -971 and two pages).');
}else{
 assert.equal(many.nodes.remaining.textContent,'-971 Tage übrig');
 assert.equal(many.pageCount,2,'pagination crossed 1000-row cap');
}

const mockReview=`const state={row:{id:'req',status:'pending'},log:[],refresh:0,buttons:[{disabled:false}]},user={id:'boss'},profile={role:'admin'};
const say=(t,c)=>state.log.push([t,c]); const balances=async()=>state.refresh++,leaves=balances,loadCalendar=balances,refreshClock=balances,loadHeadline=balances;
const document={querySelectorAll:()=>state.buttons};
const db={from(){let changes,conditions=[];const q={update(c){changes=c;return q},eq(k,v){conditions.push([k,v]);return q},select(){return q},maybeSingle(){if(conditions.every(([k,v])=>state.row[k]===v)){Object.assign(state.row,changes);return Promise.resolve({data:{id:state.row.id}})}return Promise.resolve({data:null})},then(resolve){if(conditions.every(([k,v])=>state.row[k]===v))Object.assign(state.row,changes);resolve({data:null})}};return q}};`;
const runReview=new Function(`return (async()=>{${mockReview}${reviewFunction};await review('req','approved');await review('req','rejected');await review('missing','approved');if(state.row.status!=='approved')throw Error('Second review overwrote approval');state.row={id:'fresh',status:'pending'};await review('fresh','cancelled');profile.role='employee';await review('fresh','rejected');return state;})()`);
const actual=await runReview();
if(baseline){
 assert.equal(actual.row.status,'cancelled');
 assert.deepEqual(actual.log.map(x=>x[1]),['success','error','error','success']);
 console.log('BASELINE GAP: review accepted unsupported status cancelled on a fresh pending request.');
}else{
 assert.equal(actual.row.status,'pending');
 assert.deepEqual(actual.log.map(x=>x[1]),['success','error','error']);
}
assert.equal(actual.buttons[0].disabled,false);
console.log(baseline?'BASELINE: core year split, stored half-day and pending-only repeated review pass; residual gaps reproduced.':'PASS: 2026/27 official holidays, 10 ranges, year split, pending/other employees, stored half-day, pagination and negative balance, idempotent approval, missing ID, invalid status, employee guard.');

// Verify the other chat's new application overlap guard without changing it.
const formHandler=read("$('leaveform').onsubmit=", "$('uploadform').onsubmit=");
const mockSubmit=`const nodes={start:{value:'2027-01-11'},end:{value:'2027-01-12'},reason:{value:'test'},days:{textContent:''},leaveform:{}},$=id=>nodes[id];
const state={inserted:[],log:[],reset:0,filters:[],btn:{disabled:false}}, profile={company_id:'company'},user={id:'employee'};
const say=(t,c)=>state.log.push([t,c]); const leaves=async()=>{},loadCalendar=leaves;
const form={querySelector:()=>state.btn,reset:()=>state.reset++};
const db={from(table){const q={select(){return q},eq(...x){state.filters.push(['eq',...x]);return q},in(...x){state.filters.push(['in',...x]);return q},lte(...x){state.filters.push(['lte',...x]);return q},gte(...x){state.filters.push(['gte',...x]);return q},limit(){return Promise.resolve({data:existing?[{id:'one'}]:[]})},insert(x){state.inserted.push(x);return Promise.resolve({data:[]})}};return q;}};`;
const runSubmit=new Function('existing',`return(async()=>{${dateFunctions}${mockSubmit}${formHandler};await nodes.leaveform.onsubmit({preventDefault(){},target:form});return state;})()`);
const overlapping=await runSubmit(true);
assert.equal(overlapping.inserted.length,0);
assert.equal(overlapping.log[0][1],'error');
assert.equal(overlapping.btn.disabled,false);
assert.deepEqual(overlapping.filters,[['eq','employee_id','employee'],['in','status',['pending','approved']],['lte','start_date','2027-01-12'],['gte','end_date','2027-01-11']]);
const clean=await runSubmit(false);
assert.equal(clean.inserted.length,1);
assert.deepEqual(clean.inserted[0],{company_id:'company',employee_id:'employee',start_date:'2027-01-11',end_date:'2027-01-12',days:2,reason:'test'});
assert.equal(clean.btn.disabled,false);
assert.equal(clean.log[0][1],'success');
assert.equal(clean.reset,1);
console.log('PASS: existing new application guard blocks known overlap and calculates clean 2-day request (synthetic mock, not DB concurrency protection).');
