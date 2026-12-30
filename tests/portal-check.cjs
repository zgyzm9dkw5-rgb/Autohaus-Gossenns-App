// Vom Repository-Stamm mit node tests/portal-check.cjs ausführen. Kein Netzwerk.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const src=fs.readFileSync('index.html','utf8').split('<script type="module">')[1].split('</script>')[0]
const elements={}, cards=[]
const ctx=vm.createContext({esc:String,
 $:id=>elements[id]??={value:'',classList:{add(){},toggle(){},contains(){return true}}},
 user:{id:'local'},profile:{role:'employee',annual_leave_days:30},document:{querySelectorAll:()=>cards},
 setInterval(){},timePageLimit:25
})
function include(start,end){
 const pos=src.indexOf(start),stop=src.indexOf(end,pos)
 assert(pos>=0&&stop>pos,start)
 vm.runInContext(src.slice(pos,stop),ctx)
}
include('function easterSunday','function badge')
include('function dateKey','async function loadCalendar')
include('let balanceRevision','async function leaves')
include('function holidayName','function bindDays')
include('function filterPay','function bindAllowance')
include('function planDates',"$('start').onchange")
include('let clockBusy','async function clockIn')
const request={start_date:'2026-12-30',end_date:'2027-01-05',days:4,status:'approved'}
ctx.db={from(table){
 const q=new Proxy({},{get:(_,p)=>{
  if(p==='then')return resolve=>resolve({data:table==='leave_requests'?[request,{status:'pending',days:3,start_date:'2027-01-06',end_date:'2027-01-08'}]:[],error:table==='work_sessions'?{message:'offline'}:null})
  if(p==='maybeSingle')return ()=>({data:{entitlement:30,carryover:2}})
  return ()=>q
 }})
 return q
}}
;(async()=>{
 assert.equal(ctx.wd(request.start_date,request.end_date),4)
 assert.equal(ctx.daysInYear(request,2026),2)
 assert.equal(ctx.daysInYear(request,2027),2)
 assert.equal(ctx.holidayName('2027-03-26'),'Karfreitag')
 assert.equal(ctx.wd('2027-03-26','2027-03-29'),0)
 ctx.chooseYear(2027)
 await ctx.balances()
 assert.equal(elements.remaining.textContent,'30 Tage übrig')
 assert.match(elements.leavePlan.innerHTML,/27 Tage/)
 ctx.$('start').value=request.start_date
 ctx.$('end').value=request.end_date
 ctx.planDates()
 assert.match(elements.days.textContent,/2026 · 2.*2027 · 2/)
 cards.push({dataset:{pay:'muster 857 november'}},{dataset:{pay:'muster 123 november'}})
 ctx.$('payquery').value='November 857'
 ctx.filterPay()
 assert.deepEqual(cards.map(x=>x.hidden),[false,true])
 ctx.$('timelist').textContent='Team'
 ctx.$('weekhours').textContent='100'
 const loading=ctx.loadWorktime()
 assert.equal(elements.weekhours.textContent,'–')
 assert.notEqual(elements.timelist.textContent,'Team')
 await loading
 assert.equal(elements.clockin.disabled,true)
 assert.equal(elements.clockout.disabled,true)
 assert.equal(elements.clockstatus.textContent,'Status nicht verfügbar')
 console.log('PASS Urlaub, Feiertage, Dokumentensuche, Zeitansicht bei Ladefehler')
})().catch(err=>{console.error(err);process.exitCode=1})
