"""Integrated portal UI with real SDK and fully intercepted synthetic HTTP simulation."""
from urllib.parse import unquote
from datetime import datetime, timezone
import browser_qa as b
from browser_qa import *
b.APP=(ROOT/"index.html").read_bytes()
class OTPFake(Fake):
    def __init__(self):
        super().__init__();self.codes={};self.index=0;self.issues=[];self.redeems=[];self.leaves=[];self.work=[];self.balances={};self.documents=[];self.objects={};self.dialogs=[]
    def route(self,route):
        req=route.request;u=urlparse(req.url)
        if u.netloc!=SUPABASE_HOST:
            return super().route(route)
        if u.path!='/functions/v1/employee-access':
            if u.path.startswith('/rest/v1/') or u.path.startswith('/storage/v1/'):
                handled=self.business_route(route)
                if handled:return
            return super().route(route)
        def res(data,status=200):
            route.fulfill(status=status,content_type='application/json',headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST, OPTIONS"},body=json.dumps(data))
        if req.method=='OPTIONS':return res(None,204)
        self.requests.append((req.method,u.path,u.query))
        d=req.post_data_json; action=d.get('action');n=d.get('number','');caller=self.caller(req)
        if action=='self-status':
            row=next((x for x in self.codes.values() if x['employee_id']==caller),None)
            return res({"ok":True,"ready":bool(row and row['activated_at'])})
        if action!='redeem' and caller!=ADMIN_ID:return res({"error":"Nur Administratoren"},403)
        if action=='status':return res({"ok":True,"entries":[{k:v for k,v in x.items() if k not in ('number','code')} for x in self.codes.values()]})
        if action=='create':
            if n in self.codes or self.fail_at==len(self.issues):return res({"error":"Zugang konnte nicht angelegt werden."},409)
            id=str(uuid.uuid4());self.users[id]=user(id,'personal-'+n.lower()+'@zugang.gossenns.invalid');self.users[id]['app_metadata']['gossenns_org']=COMPANY
            self.profiles[id]={**profile(self.users[id],n=n),**{k:d[k] for k in ('first_name','last_name','annual_leave_days')}}
            self.issues.append(n);self.index+=1
            code='2222-3333-4444-5555-'+str(self.index+1)*4
            self.codes[n]={"number":n,"code":code,"employee_id":id,"claimed_at":None,"activated_at":None,"expires_at":"2030-01-01T00:00:00Z"}
            return res({"ok":True,"code":code,"expires_at":self.codes[n]['expires_at']})
        if action=='replace':
            row=self.codes.get(n)
            if not row or row['employee_id']!=d.get('employee_id'):return res({"error":"Kein passendes Mitarbeiterkonto."},403)
            row['code']='AAAA-BBBB-CCCC-DDDD-EEEE';row['claimed_at']=None
            return res({"ok":True,"code":row['code'],"expires_at":row['expires_at']})
        if action=='redeem':
            row=self.codes.get(n);self.redeems.append(n)
            if not row or row['claimed_at'] or row['code'].replace('-','')!=d.get('code'):
                return res({"error":"Nummer oder Code ungültig, abgelaufen oder bereits verwendet."},400)
            row['claimed_at']=row['activated_at']=NOW;self.passwords[row['employee_id']]=d['password']
            return res({"ok":True})
        return res({"error":"Unbekannt"},400)
    def business_route(self,route):
        req=route.request;u=urlparse(req.url)
        def res(data=None,status=200,content_type='application/json',headers=None):
            h={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,PATCH,PUT,DELETE,OPTIONS"}
            if headers:h.update(headers)
            route.fulfill(status=status,content_type=content_type,headers=h,body=data if isinstance(data,bytes) else json.dumps(data))
            return True
        if req.method=='OPTIONS':return res(None,204)
        caller=self.caller(req);admin=caller==ADMIN_ID
        q=parse_qs(u.query)
        eq=lambda key:q.get(key,[''])[0].removeprefix('eq.')
        single='application/vnd.pgrst.object+json' in req.headers.get('accept','')
        send=lambda rows:res(rows[0] if single and rows else None if single else rows)
        try:d=req.post_data_json or {}
        except:d={}
        path=unquote(u.path)
        if path=='/rest/v1/rpc/set_leave_balance':
            self.requests.append((req.method,u.path,u.query))
            if not admin:return res({'message':'Forbidden'},403)
            key=(d['p_employee_id'],d['p_year']);self.balances[key]={'id':str(uuid.uuid4()),'employee_id':key[0],'year':key[1],'entitlement':d['p_entitlement'],'carryover':d['p_carryover']}
            return res({'id':self.balances[key]['id']})
        if path=='/rest/v1/leave_balances':
            self.requests.append((req.method,u.path,u.query))
            key=(eq('employee_id'),int(eq('year') or '0'));rows=[self.balances[key]] if key in self.balances and (admin or caller==key[0]) else []
            return send(rows)
        if path=='/rest/v1/leave_requests':
            self.requests.append((req.method,u.path,u.query))
            if req.method=='POST':
                if d.get('employee_id')!=caller:return res({'message':'Forbidden'},403)
                self.leaves.append({'id':str(uuid.uuid4()),**d,'status':'pending','created_at':NOW});return res([],201)
            if req.method=='PATCH':
                rows=[x for x in self.leaves if x['id']==eq('id') and x['status']==eq('status') and admin]
                for x in rows:x.update(d)
                return send(rows)
            rows=[x for x in self.leaves if admin or x['employee_id']==caller]
            if eq('employee_id'):rows=[x for x in rows if x['employee_id']==eq('employee_id')]
            if q.get('status',[''])[0].startswith('eq.'):rows=[x for x in rows if x['status']==eq('status')]
            return send(rows)
        if path=='/rest/v1/work_sessions':
            self.requests.append((req.method,u.path,u.query))
            if req.method=='POST':
                if d.get('employee_id')!=caller:return res({'message':'Forbidden'},403)
                row={'id':str(uuid.uuid4()),**d,'started_at':datetime.now(timezone.utc).isoformat(),'ended_at':None};self.work.append(row);return res(row if single else [row],201)
            if req.method=='PATCH':
                rows=[x for x in self.work if x['employee_id']==caller and x['id']==eq('id') and not x['ended_at']]
                for x in rows:x.update(d)
                return send(rows)
            rows=[x for x in self.work if admin or x['employee_id']==caller]
            if eq('employee_id'):rows=[x for x in rows if x['employee_id']==eq('employee_id')]
            if q.get('ended_at')==['is.null']:rows=[x for x in rows if not x['ended_at']]
            return send(rows)
        if path=='/rest/v1/payroll_documents':
            self.requests.append((req.method,u.path,u.query))
            if req.method=='POST':
                if not admin or d.get('storage_path') not in self.objects:return res({'message':'Forbidden'},403)
                self.documents.append({'id':str(uuid.uuid4()),**d,'created_at':NOW});return res([],201)
            rows=[x for x in self.documents if admin or x['employee_id']==caller]
            if eq('id'):rows=[x for x in rows if x['id']==eq('id')]
            return send(rows)
        prefix='/storage/v1/object/payroll-pdfs/'
        signprefix='/storage/v1/object/sign/payroll-pdfs/'
        if path.startswith(prefix) and req.method=='POST':
            self.requests.append((req.method,u.path,u.query))
            if not admin:return res({'message':'Forbidden'},403)
            key=path.removeprefix(prefix);self.objects[key]=req.post_data_buffer or b'';return res({'Key':'payroll-pdfs/'+key,'Id':str(uuid.uuid4())})
        if path.startswith(signprefix):
            self.requests.append((req.method,u.path,u.query))
            key=path.removeprefix(signprefix)
            permitted=any(x['storage_path']==key and (admin or x['employee_id']==caller) for x in self.documents)
            if req.method=='POST':
                if not permitted:return res({'message':'Forbidden'},403)
                return res({'signedURL':'/object/sign/payroll-pdfs/'+key+'?token=synthetic'})
            if q.get('token')==['synthetic'] and key in self.objects:return res(self.objects[key],content_type='application/pdf',headers={'content-disposition':'attachment; filename="synthetic.pdf"'})
        if path=='/rest/v1/profiles' and req.method=='PATCH':
            self.requests.append((req.method,u.path,u.query))
            if not admin:return res({'message':'Forbidden'},403)
            target=self.profiles.get(eq('user_id'))
            if not target:return send([])
            target.update(d);return send([target])
        return False

def tab(p,which):
    b=p.locator('[data-tab="'+which+'"]')
    if not b.is_visible():click(p,'more')
    b.click();visible(p,which)
    if p.locator('#more').is_visible():expect(p.locator('#more')).to_have_attribute('aria-expanded','false')
def code_form(p,num,code,password,repeat=None):
    fill(p,'accessnumber',num);fill(p,'accesscode',code);fill(p,'accesspassword',password);fill(p,'accessrepeat',repeat or password);click(p,'accesssave')
def main():
  fake=OTPFake();results=[]
  with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH","/tmp/chromium"),args=["--no-sandbox"])
    ctx=browser.new_context(service_workers='block',viewport={"width":390,"height":844});ctx.route('**/*',fake.route)
    p=ctx.new_page();p.on('pageerror',lambda e: print('PAGE ERROR',e,flush=True));p.on('dialog',lambda d:(fake.dialogs.append(d.message),d.accept()))
    employee=ctx.new_page();employee.on('pageerror',lambda e: print('EMP PAGE ERROR',e,flush=True))
    def create():
        go(p);login(p,'chef@example.test','Chef12345!');visible(p,'app')
        tab(p,"people")
        fill(p,'empfirst','Demo');fill(p,'emplast','Neuer');fill(p,'empnumber','QA-101');fill(p,'empleave','30');click(p,'empcreate')
        expect(p.locator('#empmsg')).to_contain_text('1 von 1 angelegt',timeout=10000)
        visible(p,'codebox');expect(p.locator('#codecards code').first).to_be_hidden()
        p.get_by_role('button',name='Code anzeigen',exact=True).click();expect(p.locator('#codecards code').first).to_be_visible()
        assert 'QA-101' in fake.codes
        p.get_by_role('button',name='Code verdecken',exact=True).click();expect(p.locator('#codecards code').first).to_be_hidden()
    test('mobile admin account creation and explicit code reveal/mask',create,results)
    def redeem():
        # Separate context models employee's own phone; no existing admin session.
        nonlocal employee
        ec=browser.new_context(service_workers='block',viewport={"width":390,"height":844});ec.route('**/*',fake.route)
        employee=ec.new_page();employee.on('pageerror',lambda e:print('EMP PAGE ERROR',e,flush=True))
        go(employee);visible(employee,'login');click(employee,'createaccount');visible(employee,'codepanel');hidden(employee,'app')
        code_form(employee,'qa-101','2222-3333-4444-5555-9999','Chosen12345!')
        expect(employee.locator('#accessmsg')).to_contain_text('ungültig',timeout=10000);hidden(employee,'app')
        count=len(fake.redeems)
        code_form(employee,'qa-101',fake.codes['QA-101']['code'],'Chosen12345!','Different12345!')
        expect(employee.locator('#accessmsg')).to_contain_text('stimmen nicht')
        assert len(fake.redeems)==count
        code_form(employee,'qa-101',fake.codes['QA-101']['code'],'Chosen12345!')
        visible(employee,'app');hidden(employee,'codepanel');hidden(employee,'peopletab')
        expect(employee.locator('#role')).to_have_text('Mitarbeiter');click(employee,'more');hidden(employee,'peopletab');hidden(employee,'admintab');click(employee,'more')
    test('mobile OTP wrong/mismatch rejected, valid code sets password and auto-login',redeem,results)
    def relogin():
        logout(employee);login(employee,'qa-101','Chosen12345!');visible(employee,'app')
        logout(employee);click(employee,'createaccount')
        code_form(employee,'QA-101',fake.codes['QA-101']['code'],'Changed12345!')
        expect(employee.locator('#accessmsg')).to_contain_text('ungültig',timeout=10000);hidden(employee,'app')
        click(employee,'backlogin');visible(employee,'login')
    test('personal number/password login and consumed code replay blocked',relogin,results)
    def reset():
        click(p,'refreshstaff')
        # Existing code status loads via dummy number 0. Wait for state button.
        state=p.locator('#state-'+fake.codes['QA-101']['employee_id'])
        expect(state).to_contain_text('Passwort eingerichtet',timeout=10000)
        state.get_by_role('button',name='Neuen Einmalcode ausgeben').click()
        expect(p.locator('#codecards code').first).to_have_text('AAAA-BBBB-CCCC-DDDD-EEEE')
        fill(employee,'email','qa-101');click(employee,'forgot');visible(employee,'codepanel')
        code_form(employee,'QA-101',fake.codes['QA-101']['code'],'Reset12345!');visible(employee,'app')
        logout(employee);login(employee,'QA-101','Chosen12345!')
        expect(employee.locator('#loginmsg')).to_contain_text('fehlgeschlagen',timeout=10000)
        login(employee,'QA-101','Reset12345!');visible(employee,'app')
    test('admin issue replacement, employee forgot opens OTP, new password accepted',reset,results)
    def bulk():
        p.locator('#people details summary').click()
        fill(p,'bulkrows','A;Eins;QA-111;30\nB;Zwei;QA-112;30\nC;Drei;QA-113;30');click(p,'bulksend')
        expect(p.locator('#bulkmsg')).to_contain_text('3 von 3 angelegt',timeout=10000)
        assert fake.issues[-3:]==['QA-111','QA-112','QA-113']
        expect(p.locator('#bulkrows')).to_have_value('')
        fake.fail_at=len(fake.issues)+1
        fill(p,'bulkrows','D;Vier;QA-114;30\nE;Fünf;QA-115;30');click(p,'bulksend')
        expect(p.locator('#bulkmsg')).to_contain_text('1 von 2 angelegt',timeout=10000)
        expect(p.locator('#bulkrows')).to_have_value('E;Fünf;QA-115;30')
    test('bulk create three and partial failure preserves remaining rows',bulk,results)
    def pending_gate():
        id=str(uuid.uuid4());fake.users[id]=user(id,'personal-qa-orphan@zugang.gossenns.invalid')
        fake.users[id]['app_metadata']['gossenns_org']=COMPANY;fake.profiles[id]=profile(fake.users[id],n='QA-ORPHAN');fake.passwords[id]='SyntheticPending12345!'
        ec=browser.new_context(service_workers='block',viewport={"width":390,"height":844});ec.route('**/*',fake.route)
        pending=ec.new_page();go(pending);login(pending,'QA-ORPHAN','SyntheticPending12345!')
        visible(pending,'codepanel');hidden(pending,'app');expect(pending.locator('#accessmsg')).to_contain_text('Freischaltung noch nicht bestätigt')
    test('managed account without confirmed activation cannot enter app even with password',pending_gate,results)
    def annual_balance():
        tab(p,'people')
        # Staff search must still use the latest portal UI.
        fill(p,'findstaff','QA-101');expect(p.locator('#staffcount')).to_have_text('1 Treffer');fill(p,'findstaff','')
        target=fake.codes['QA-101']['employee_id'];visible(p,'leaveadminpanel')
        fill(p,'leaveadminyear','2027')
        p.locator('#leaveadminemployee').select_option(target)
        expect(p.locator('#leaveadminsave')).to_be_enabled(timeout=10000)
        expect(p.locator('#leaveadminentitlement')).to_have_value('30')
        expect(p.locator('#leaveadmincarryover')).to_have_value('0')
        fill(p,'leaveadminentitlement','28.5');fill(p,'leaveadmincarryover','2.5');expect(p.locator('#leaveadminentitlement')).to_have_value('28.5');expect(p.locator('#leaveadmincarryover')).to_have_value('2.5');click(p,'leaveadminsave')
        expect(p.locator('#leaveadminmsg')).to_contain_text('2027 gespeichert',timeout=10000)
        assert fake.balances[(target,2027)]['entitlement']==28.5 and fake.balances[(target,2027)]['carryover']==2.5, fake.balances[(target,2027)]
        assert fake.profiles[target]['annual_leave_days']==30
        expect(p.get_by_role('button',name='Standardanspruch ändern').first).to_be_visible()
    test('new team search and separate annual entitlement panel preserve default',annual_balance,results)
    def leave_review():
        tab(employee,'leave');fill(employee,'start','2027-01-04');fill(employee,'end','2027-01-05');fill(employee,'reason','Synthetischer QA-Antrag')
        employee.locator('#leaveform button').click()
        expect(employee.locator('#leaves')).to_contain_text('Synthetischer QA-Antrag',timeout=10000)
        assert fake.leaves[-1]['days']==2 and fake.leaves[-1]['status']=='pending'
        tab(p,'leave');p.locator('#requestfilter').select_option('pending')
        expect(p.locator('#leaves')).to_contain_text('Synthetischer QA-Antrag')
        p.locator('#leaves [data-ok]').first.click()
        expect(p.locator('#msg')).to_contain_text('aktualisiert',timeout=10000)
        assert fake.leaves[-1]['status']=='approved'
        p.locator('#requestfilter').select_option('approved');expect(p.locator('#leaves')).to_contain_text('Genehmigt')
        tab(employee,'calendar');visible(employee,'calgrid');assert employee.locator('#calgrid .calday').count()>20
        employee.locator('#calgrid [data-date]').first.click();visible(employee,'caldetail')
    test('employee leave submit, admin approve and new request/calendar filters',leave_review,results)
    def clock():
        tab(employee,'time');expect(employee.locator('#clockstatus')).to_have_text('Nicht eingestempelt',timeout=10000)
        click(employee,'clockin');expect(employee.locator('#clockstatus')).to_have_text('Arbeitszeit läuft',timeout=10000)
        click(employee,'clockout');expect(employee.locator('#clockstatus')).to_have_text('Nicht eingestempelt',timeout=10000)
        assert fake.work and fake.work[-1]['ended_at']
        tab(p,'time');visible(p,'teamtime');p.locator('#teamcheck').check();expect(p.locator('#timelist')).to_contain_text('Demo Neuer',timeout=10000)
    test('employee clock in/out and admin team-time filter',clock,results)
    def payroll():
        tab(p,'pay');visible(p,'uploadbox')
        target=fake.codes['QA-101']['employee_id'];p.locator('#empselect').select_option(target)
        fill(p,'month','2027-01')
        p.locator('#pdf').set_input_files({'name':'synthetic.pdf','mimeType':'application/pdf','buffer':b'%PDF-1.4 synthetic local fixture'})
        p.locator('#uploadform button').click()
        expect(p.locator('#pays')).to_contain_text('synthetic.pdf',timeout=10000)
        assert fake.documents and fake.documents[-1]['employee_id']==target and fake.documents[-1]['storage_path'].startswith(COMPANY+'/'+target+'/')
        assert any('Demo Neuer' in x and 'QA-101' in x for x in fake.dialogs)
        tab(employee,'pay');hidden(employee,'uploadbox');expect(employee.locator('#pays')).to_contain_text('synthetic.pdf',timeout=10000)
        fill(employee,'payquery','synthetic');expect(employee.locator('#payhint')).to_have_text('1 Treffer')
        fill(employee,'payquery','not-found');expect(employee.locator('#payhint')).to_have_text('0 Treffer')
        fill(employee,'payquery','');assert employee.locator('#pays [data-download]').count()==1
    test('synthetic PDF recipient confirmation, correct owner path and employee search',payroll,results)
    def responsive():
        for page in [p,employee]:
            tab(page,'home')
            expect(page.locator('#homefirst')).to_contain_text('Demo')
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth+2')
        desktop=browser.new_context(service_workers='block',viewport={"width":1440,"height":900});desktop.route('**/*',fake.route)
        d=desktop.new_page();go(d);login(d,'chef@example.test','Chef12345!');visible(d,'app')
        d.locator('[data-tab="people"]').click();visible(d,'people');assert d.evaluate('document.documentElement.scrollWidth <= window.innerWidth+2')
        desktop.close()
    test('responsive mobile and desktop navigation without horizontal overflow',responsive,results)
    print('Network API requests intercepted',len(fake.requests),'nonallowlisted aborted',fake.blocked,flush=True);browser.close()
  print('RESULT',sum(v for _,v in results),'/',len(results));return 0 if all(v for _,v in results) else 1
if __name__=='__main__':raise SystemExit(main())
