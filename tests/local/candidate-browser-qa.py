"""New main 1a4a471 UI with real SDK and fully intercepted HTTP simulation."""
import browser_qa as b
from browser_qa import *
b.APP=(ROOT/"index.html").read_bytes()
class OTPFake(Fake):
    def __init__(self):
        super().__init__();self.codes={};self.index=0;self.issues=[];self.redeems=[]
    def route(self,route):
        req=route.request;u=urlparse(req.url)
        if u.netloc!=SUPABASE_HOST or u.path!='/functions/v1/employee-access':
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
def code_form(p,num,code,password,repeat=None):
    fill(p,'accessnumber',num);fill(p,'accesscode',code);fill(p,'accesspassword',password);fill(p,'accessrepeat',repeat or password);click(p,'accesssave')
def main():
  fake=OTPFake();results=[]
  with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH","/tmp/chromium"),args=["--no-sandbox"])
    ctx=browser.new_context(service_workers='block',viewport={"width":390,"height":844});ctx.route('**/*',fake.route)
    p=ctx.new_page();p.on('pageerror',lambda e: print('PAGE ERROR',e,flush=True));p.on('dialog',lambda d:d.accept())
    employee=ctx.new_page();employee.on('pageerror',lambda e: print('EMP PAGE ERROR',e,flush=True))
    def create():
        go(p);login(p,'chef@example.test','Chef12345!');visible(p,'app')
        p.locator('[data-tab="people"]').click();visible(p,'people')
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
        expect(employee.locator('#role')).to_have_text('Mitarbeiter')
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
    print('Network API requests intercepted',len(fake.requests),'nonallowlisted aborted',fake.blocked,flush=True);browser.close()
  print('RESULT',sum(v for _,v in results),'/',len(results));return 0 if all(v for _,v in results) else 1
if __name__=='__main__':raise SystemExit(main())
