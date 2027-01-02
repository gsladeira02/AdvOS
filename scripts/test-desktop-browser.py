from playwright.sync_api import sync_playwright, expect
import re,os
from urllib.parse import urlparse,parse_qs
from datetime import datetime,timedelta
expect.set_options(timeout=20000)
def assert_charge_dialog(frame, iframe):
 trigger=frame.get_by_role('button',name='Cobrar pelo WhatsApp')
 trigger.scroll_into_view_if_needed()
 before=trigger.evaluate('(e)=>({x:window.scrollX,y:window.scrollY,table:e.closest("[data-testid=table-scroll]").scrollTop})')
 trigger.click()
 dialog=frame.get_by_role('dialog',name='Cobrança pelo WhatsApp')
 expect(dialog).to_be_visible()
 assert dialog.evaluate('(e)=>e.parentElement.parentElement===document.body')
 send=dialog.get_by_role('button',name='Enviar pela API')
 expect(send).to_be_enabled()
 expect(send).to_be_in_viewport()
 area=iframe.bounding_box()
 for element in [dialog,send,dialog.get_by_role('button',name='Fechar cobrança'),dialog.get_by_role('link',name='Abrir no WhatsApp Web')]:
  box=element.bounding_box()
  assert box['x']>=area['x']-1 and box['y']>=area['y']-1 and box['x']+box['width']<=area['x']+area['width']+1 and box['y']+box['height']<=area['y']+area['height']+1,(area,box)
 content=dialog.locator('[data-testid=charge-dialog-content]')
 assert content.evaluate('(e)=>e.scrollHeight>e.clientHeight')
 initial=send.bounding_box()
 content.evaluate('(e)=>{e.scrollTop=e.scrollHeight}')
 assert send.bounding_box()==initial
 assert trigger.evaluate('(e)=>({x:window.scrollX,y:window.scrollY,table:e.closest("[data-testid=table-scroll]").scrollTop})')==before
 dialog.get_by_role('button',name='Fechar cobrança').click()
 expect(dialog).to_have_count(0)
 expect(trigger).to_be_focused()
 print('PASS confirmation remains visible without page scrolling',area['width'],area['height'],flush=True)

with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,channel=os.environ.get('ADVOS_PLAYWRIGHT_CHANNEL') or None,executable_path=os.environ.get('ADVOS_PLAYWRIGHT_EXECUTABLE') or None,ignore_default_args=['--mute-audio'],args=['--no-sandbox','--disable-dev-shm-usage'])
 context=browser.new_context(viewport={'width':1440,'height':900},timezone_id='UTC',service_workers='block')
 page=context.new_page()
 page.add_init_script("""(() => {
   window.__whatsappChimeNotes=0;
   window.__whatsappAudioPlayed=0;
   window.__forceSoundBlocked=false;
   const originalPlay=HTMLMediaElement.prototype.play;
   HTMLMediaElement.prototype.play=function(){
     if (!this.src.includes('/sounds/whatsapp-incoming.wav')) return originalPlay.apply(this,arguments);
     if(window.__forceSoundBlocked) return Promise.reject(new DOMException('Blocked for test','NotAllowedError'));
     this.addEventListener('playing',()=>{if(this.duration>0 && this.readyState>=2)window.__whatsappAudioPlayed++},{once:true});
     return originalPlay.apply(this,arguments);
   };
   const create=AudioContext.prototype.createOscillator;
   AudioContext.prototype.createOscillator=function(){if(window.__forceSoundBlocked)throw new Error('Blocked for test');window.__whatsappChimeNotes++;return create.apply(this,arguments)};
 })()""")
 page.set_default_timeout(15000)
 errors=[]
 page.on('pageerror',lambda error:(errors.append(str(error)),print('PAGE ERROR:',error,flush=True)))
 page.on('console',lambda msg:print('CONSOLE:',msg.type,msg.text,flush=True) if msg.type in ('error','warning') else None)
 page.on('requestfailed',lambda req:print('REQUEST FAILED:',req.url,req.failure,flush=True))
 origin='http://127.0.0.1:3112'
 dock_preferences={}
 def dock_route(route):
  if route.request.method=='POST':
   body=route.request.post_data_json
   profile=body['profileId']
   if profile not in dock_preferences or not body.get('initialize'):
    dock_preferences[profile]=body['dock']
  else:
   profile=parse_qs(urlparse(route.request.url).query).get('profileId',[''])[0]
  route.fulfill(json={'ok':True,'dock':dock_preferences.get(profile)})
 page.route('**/api/desktop/dock*',dock_route)
 def mock_app(route):
  path='/desktop-test/whatsapp' if '/app/whatsapp' in route.request.url else '/desktop-test/frame'
  route.fulfill(status=302,headers={'Location':origin+path+'?advos-window=1'})
 page.route(re.compile(r'^http://127\.0\.0\.1:3112/app/'),mock_app)
 page.route('**/api/whatsapp/confirmed-notices',lambda route:route.fulfill(json={'ok':True,'notices':[]}))
 incoming=[{'id':'old-inbound','muted':False}]
 page.route('**/api/whatsapp/incoming-notices',lambda route:route.fulfill(json={'ok':True,'scope':'fixture-user:fixture-firm','events':incoming}))
 page.route('**/api/whatsapp/dashboard',lambda route:route.fulfill(json={'ok':True,'dashboard':{'conversations':{'unreadMessages':3}}}))
 conversations=[{'id':f'0a000000-0000-4000-8000-{i:012d}','phone':f'550000000{i:02d}','department':'atendimento','last_message_at':'2026-12-18T11:00:00Z','last_message_body':'Mensagem de teste','last_message_direction':'inbound','unread_count':0} for i in range(25)]
 def synthetic_messages(target):
  if target!=conversations[0]['id']:return []
  return [{'id':f'1a000000-0000-4000-8000-{i:012d}','conversation_id':target,'external_id':f'wamid.fixture.{i}','body':'Mensagem repetida','direction':'inbound','message_type':'text','status':'received','created_at':'2026-12-18T13:00:00Z'} for i in range(2)]
 def whatsapp_conversations(route):
  target=parse_qs(urlparse(route.request.url).query).get('conversationId',[''])[0]
  route.fulfill(json={'ok':True,'conversations':conversations,'contacts':[],'messages':synthetic_messages(target),'selectedId':target})
 page.route('**/api/whatsapp/conversations?*',whatsapp_conversations)
 def whatsapp_messages(route):
  params=parse_qs(urlparse(route.request.url).query)
  target=params.get('conversationId',[''])[0]
  messages=synthetic_messages(target)
  term=params.get('q',[''])[0]
  if term:messages=[row for row in messages if term.lower() in row['body'].lower()]
  route.fulfill(json={'ok':True,'messages':messages,'nextCursor':None})
 page.route('**/api/whatsapp/messages?*',whatsapp_messages)
 preferences={}
 def preference_route(route):
  if route.request.method=='POST':
   body=route.request.post_data_json
   preferences[(body['kind'],body['id'],body['preference'])]=body['value']
   route.fulfill(json={'ok':True});return
  thread=parse_qs(urlparse(route.request.url).query).get('thread',[''])[0]
  flags=[{'target_kind':kind,'target_id':target,'preference':pref,'value':'true' if value is True else str(value)} for (kind,target,pref),value in preferences.items() if pref!='draft' and (kind=='message')==bool(thread)]
  saved=[row for row in synthetic_messages(thread) if any(flag['target_id']==row['id'] and flag['value']=='true' for flag in flags)]
  route.fulfill(json={'ok':True,'flags':flags,'draft':preferences.get(('conversation',thread,'draft'),''),'savedMessages':saved})
 page.route('**/api/whatsapp/preferences*',preference_route)
 def search_route(route):
  term=parse_qs(urlparse(route.request.url).query).get('q',[''])[0]
  matches=[{**row,'conversation':conversations[0]} for row in synthetic_messages(conversations[0]['id']) if term.lower() in row['body'].lower()]
  route.fulfill(json={'ok':True,'matches':matches,'nextCursor':None})
 page.route('**/api/whatsapp/search?*',search_route)
 scheduled={}
 def schedule_route(route):
  if route.request.method=='GET':
   route.fulfill(json={'ok':True,'ready':True,'jobs':list(scheduled.values())});return
  body=route.request.post_data_json
  action=body['action'];job_id=body.get('id') or 'fixture-schedule'
  if action=='cancel':
   scheduled[job_id]['state']='cancelled';scheduled[job_id]['editable']=False
  else:
   scheduled[job_id]={'id':job_id,'body':body['body'],'mode':body['mode'],'scheduled_for':body['scheduledFor'],'state':'queued','editable':True}
  route.fulfill(json={'ok':True,'id':job_id})
 page.route('**/api/whatsapp/scheduled*',schedule_route)
 reminders=[]
 def client_panel(route):
  if route.request.method=='GET':
   route.fulfill(json={'ok':True,'client':{'id':'fixture-client','name':'Cliente de teste'},'contracts':[],'generated':[],'cases':[],'charges':[],'links':[],'reminders':reminders});return
  body=route.request.post_data_json
  assert body['action']=='reminder'
  reminders.append({'id':body['requestId'],'due_date':body['dueDate'],'status':'pendente','description':body['description'],'responsible':'Teste'})
  route.fulfill(json={'ok':True})
 page.route('**/api/whatsapp/client-panel*',client_panel)
 calls=[]
 def finance(route):
  if route.request.method=='GET':
   route.fulfill(json={'ok':True,'installment':{'id':'f7f91d23-8f91-4381-9c18-b1d523ba11ab','amount':250,'due_date':'2026-12-20','status':'pendente','payment_method':'pix','provider':'asaas','external_id':'pay_demo','installmentLabel':'2/5','financial_contracts':{'description':'Descrição original','clients':{'name':'Cliente teste'}}}})
  else:
   body=route.request.post_data_json;calls.append(body);route.fulfill(json={'ok':True,'installment':{'amount':float(body['amount']),'payment_method':body['paymentMethod']}})
 page.route('**/api/finance/installment*',finance)
 sends=[]
 def send(route):
  sends.append(route.request.post_data_json);route.fulfill(json={'ok':True,'apiSent':True,'externalId':'wamid.teste'})
 page.route('**/api/whatsapp/send',send)
 page.route('**/api/message-templates/sync',lambda route:route.fulfill(json={'ok':True,'skipped':True}))
 response=page.goto(origin+'/desktop-test',wait_until='load')
 assert response and response.status==200,(page.url,response.status if response else None)
 try:
  expect(page.locator('.os-clock')).not_to_be_empty()
 except Exception:
  print('PAGE URL:',page.url,'TITLE:',page.title(),'BODY:',page.locator('body').inner_text()[:2000],flush=True)
  raise
 page.locator('.os-dock-item[aria-label="Dashboard"]').click()
 frame=page.frame_locator('iframe[title="Dashboard"]')
 expect(frame.get_by_label('Rascunho')).to_be_visible()
 # Confirm the real WAV is decoded and actually enters playing state, with no audio for historic or muted IDs.
 assert page.evaluate('window.__whatsappAudioPlayed')==0
 def await_sound_count(count):
  # Evaluate via Playwright rather than eval() inside the protected page.
  for _ in range(80):
   actual=page.evaluate('window.__whatsappAudioPlayed')
   if actual==count: return
   if actual>count: break
   page.wait_for_timeout(100)
  assert page.evaluate('window.__whatsappAudioPlayed')==count, (count,page.evaluate('window.__whatsappAudioPlayed'),page.evaluate('window.__whatsappChimeNotes'))
 def refresh_sound():
  with page.expect_response('**/api/whatsapp/incoming-notices'):
   page.evaluate("window.dispatchEvent(new Event('focus'))")
  page.wait_for_timeout(350)
 refresh_sound()
 incoming.append({'id':'muted-inbound','muted':True})
 refresh_sound()
 assert page.evaluate('window.__whatsappAudioPlayed')==0
 incoming.append({'id':'new-inbound','muted':False})
 refresh_sound()
 await_sound_count(1)
 refresh_sound()
 assert page.evaluate('window.__whatsappAudioPlayed')==1
 page.get_by_role('button',name='Notificações',exact=True).click()
 toggle_sound=page.get_by_role('button',name='Som do WhatsApp')
 expect(toggle_sound).to_have_attribute('aria-pressed','true')
 toggle_sound.click()
 expect(toggle_sound).to_have_attribute('aria-pressed','false')
 incoming.append({'id':'off-inbound','muted':False})
 refresh_sound()
 assert page.evaluate('window.__whatsappAudioPlayed')==1
 toggle_sound.click()
 expect(toggle_sound).to_have_attribute('aria-pressed','true')
 refresh_sound()
 assert page.evaluate('window.__whatsappAudioPlayed')==1
 page.get_by_role('button',name='Testar som',exact=True).click()
 await_sound_count(2)
 page.get_by_role('button',name='Fechar notificações').click()
 page.wait_for_timeout(900)
 # Browser rejects both audio mechanisms: the app offers a manual activation
 # instead of silently discarding the new incoming alert.
 page.evaluate('window.__forceSoundBlocked=true')
 incoming.append({'id':'blocked-inbound','muted':False})
 refresh_sound()
 action=page.get_by_role('button',name='Som do WhatsApp indisponível. Clique para testar.')
 expect(action).to_be_visible()
 page.evaluate('window.__forceSoundBlocked=false')
 action.click()
 await_sound_count(3)
 page.wait_for_timeout(850)
 assert page.evaluate('window.__whatsappAudioPlayed')==3
 expect(action).to_have_count(0)
 print('PASS incoming sound: actual WAV playback, silent history, muted, dedup, toggle, preview and blocked playback recovery',flush=True)
 frame.get_by_label('Rascunho').fill('Meu rascunho')
 window=page.locator('.os-window')
 before=window.bounding_box()
 window.get_by_label('Maximizar',exact=True).click()
 assert window.bounding_box()['y']>=34
 expect(page.locator('.os-clock')).to_be_visible()
 expect(page.locator('.os-dock-wrap')).to_be_hidden()
 assert window.bounding_box()['y']+window.bounding_box()['height']>=899
 window.get_by_label('Restaurar',exact=True).click()
 expect(page.locator('.os-dock-wrap')).to_be_visible()
 assert window.bounding_box()==before
 window.get_by_label('Maximizar',exact=True).click()
 expect(page.locator('.os-dock-wrap')).to_be_hidden()
 window.get_by_label('Minimizar',exact=True).click()
 expect(page.locator('.os-dock-wrap')).to_be_visible()
 page.locator('.os-dock-item[aria-label="Dashboard"]').click()
 expect(page.locator('.os-dock-wrap')).to_be_hidden()
 window.get_by_label('Restaurar',exact=True).click()
 assert window.bounding_box()==before
 window.get_by_label('Minimizar',exact=True).click()
 expect(window).to_be_hidden()
 page.locator('.os-dock-item[aria-label="Dashboard"]').click()
 expect(frame.get_by_label('Rascunho')).to_have_value('Meu rascunho')
 assert page.locator('iframe[title="Dashboard"]').count()==1
 edge=window.locator('.os-resize-se').bounding_box()
 page.mouse.move(edge['x']+edge['width']/2,edge['y']+edge['height']/2);page.mouse.down();page.mouse.move(edge['x']+edge['width']/2-110,edge['y']+edge['height']/2-100,steps=4);page.mouse.up()
 after=window.bounding_box()
 assert after['width']<before['width'] and after['height']<before['height'],(after,before)
 frame.get_by_role('button',name='Editar cobrança').click()
 expect(frame.get_by_label('Cliente',exact=True)).to_have_value('Cliente teste')
 assert frame.get_by_label('Cliente',exact=True).get_attribute('readonly') is not None
 expect(frame.get_by_label('Descrição / parcela')).to_have_value('Descrição original')
 expect(frame.get_by_label('Valor (R$)')).to_have_value('250')
 expect(frame.get_by_label('Vencimento')).to_have_value('2026-12-20')
 expect(frame.get_by_label('Parcela vinculada')).to_have_value('2/5')
 expect(frame.get_by_label('Status (Asaas)')).to_be_disabled()
 frame.get_by_label('Juros ao mês (%)').fill('2.5')
 frame.get_by_label('Multa por atraso').select_option('fixed')
 frame.get_by_label('Multa (R$)',exact=True).fill('25')
 frame.get_by_label('Valor (R$)').fill('300')
 frame.get_by_role('button',name='Salvar',exact=True).click()
 expect(frame.get_by_text('300',exact=True)).to_be_visible()
 assert len(calls)==1 and 'clientId' not in calls[0]
 assert calls[0]['late_interest_monthly_pct']=='2.5' and calls[0]['late_fine_type']=='fixed' and calls[0]['late_fine_value']=='25'
 frame.get_by_role('button',name='Enviar pelo WhatsApp').click()
 expect(page.locator('.os-toast')).to_contain_text('Mensagem enviada para Cliente teste')
 frame.get_by_role('button',name='Enviado pela API').click()
 expect(page.locator('.os-toast')).to_contain_text('Mensagem enviada para Cliente teste')
 page.get_by_role('button',name='Notificações',exact=True).click()
 expect(page.locator('.os-notice-row').filter(has_text='Mensagem enviada para Cliente teste')).to_have_count(1)
 expect(page.locator('.os-notice-row').filter(has_text='3 mensagens não lidas')).to_be_visible()
 page.get_by_role('button',name='Fechar notificações').click()
 assert_charge_dialog(frame,page.locator('iframe[title="Dashboard"]'))
 window.get_by_label('Fechar',exact=True).click()
 expect(page.locator('.os-window')).to_have_count(0)
 page.locator('.os-dock-launcher').click()
 dashboard_tile=page.locator('.os-launchpad-grid').get_by_role('button',name='Dashboard',exact=True)
 expect(page.locator('.os-launchpad-grid button')).to_have_count(22)
 dashboard_tile.click(button='right')
 expect(page.locator('.os-dock-item[aria-label="Dashboard"]')).to_have_count(0)
 dashboard_tile.click(button='right')
 expect(page.locator('.os-dock-item[aria-label="Dashboard"]')).to_have_count(1)
 page.locator('.os-launchpad-head button').click()
 page.locator('.os-dock-item[aria-label="Dashboard"]').click(button='right')
 expect(page.locator('.os-dock-item[aria-label="Dashboard"]')).to_have_count(0)
 page.locator('.os-dock-item[aria-label="Clientes"]').drag_to(page.locator('.os-dock-item[aria-label="Cobranças"]'))
 expect(page.locator('.os-dock-wrap')).to_have_attribute('data-dock-sync','ready')
 page.reload()
 expect(page.locator('.os-dock-wrap')).to_have_attribute('data-dock-sync','ready')
 expect(page.locator('.os-dock-item[aria-label="Dashboard"]')).to_have_count(0)
 expect(page.locator('.os-dock-launcher')).to_have_css('background-color','rgba(0, 0, 0, 0)')
 names=page.locator('.os-dock-item').evaluate_all("(els)=>els.map(e=>e.getAttribute('aria-label'))")
 assert names.index('Cobranças')<names.index('Clientes'),names
 # Two independent browser contexts, no shared localStorage.
 other=browser.new_context(viewport={'width':1440,'height':900},service_workers='block')
 other_page=other.new_page()
 other_page.route('**/api/desktop/dock*',dock_route)
 other_page.goto(origin+'/desktop-test')
 expect(other_page.locator('.os-dock-wrap')).to_have_attribute('data-dock-sync','ready')
 assert other_page.locator('.os-dock-item').evaluate_all("(els)=>els.map(e=>e.getAttribute('aria-label'))")==names
 other_page.goto(origin+'/desktop-test?profile=fixture-other')
 expect(other_page.locator('.os-dock-wrap')).to_have_attribute('data-dock-sync','ready')
 expect(other_page.locator('.os-dock-item[aria-label="Dashboard"]')).to_have_count(1)
 other_page.goto(origin+'/desktop-test?profile=fixture-user')
 expect(other_page.locator('.os-dock-wrap')).to_have_attribute('data-dock-sync','ready')
 expect(other_page.locator('.os-dock-item[aria-label="Dashboard"]')).to_have_count(0)
 other.close()
 print('PASS Dock: two browser contexts, saved order and favorites, profile isolation',flush=True)
 print('PASS desktop: relógio, maximizar/restaurar, minimizar, rascunho, redimensionar, editar, enviar e deduplicar, Dock persistente',flush=True)
 for width,height in [(768,1024),(390,844),(320,568)]:
  page.set_viewport_size({'width':width,'height':height})
  launcher=page.locator('.os-dock-launcher')
  expect(launcher).to_be_in_viewport()
  assert launcher.bounding_box()['x']+launcher.bounding_box()['width']<=width
  launcher.click()
  page.locator('.os-launchpad-grid').get_by_role('button',name='Cobranças',exact=True).click()
  w=page.locator('.os-window')
  expect(w).to_be_visible()
  w.get_by_label('Maximizar',exact=True).click()
  expect(page.locator('.os-dock-wrap')).to_be_hidden()
  expect(page.locator('.os-clock')).to_be_visible()
  assert w.bounding_box()['y']+w.bounding_box()['height']>=height-1
  w.get_by_label('Restaurar',exact=True).click()
  expect(page.locator('.os-dock-wrap')).to_be_visible()
  box=w.bounding_box();assert box['y']>=34 and box['x']>=0 and box['x']+box['width']<=width+1 and box['y']+box['height']<=height-70,(width,box)
  f=page.frame_locator('iframe[title="Cobranças"]')
  expect(f.get_by_role('button',name='Editar cobrança')).to_be_visible()
  f.get_by_role('button',name='Editar cobrança').click()
  expect(f.get_by_role('dialog')).to_be_visible()
  expect(f.get_by_role('button',name='Salvar',exact=True)).to_be_visible()
  f.get_by_role('button',name='Cancelar').click()
  assert f.locator('[data-testid="table-scroll"]').evaluate('(e)=>e.scrollWidth>e.clientWidth')
  assert_charge_dialog(f,page.locator('iframe[title="Cobranças"]'))
  w.get_by_role('button',name='Fechar',exact=True).click()
  print('PASS viewport',width,height,flush=True)
 # Exercise the actual WhatsApp central in a small application window, not a CSS-only mock.
 for width,height in [(1440,900),(390,844),(320,568)]:
  page.set_viewport_size({'width':width,'height':height})
  page.locator('.os-dock-launcher').click()
  page.locator('.os-launchpad-grid').get_by_role('button',name='WhatsApp',exact=True).click()
  w=page.locator('.os-window')
  f=page.frame_locator('iframe[title="WhatsApp"]')
  panel=f.locator('.whatsapp-conversation-list')
  expect(panel).to_be_visible()
  list_scroll=f.locator('.whatsapp-list-scroll')
  expect(list_scroll.locator('button')).to_have_count(25)
  frame_area=f.locator('.whatsapp-page').bounding_box()
  list_area=list_scroll.bounding_box()
  assert abs(frame_area['y']+frame_area['height']-(list_area['y']+list_area['height']))<=4,(width,frame_area,list_area)
  assert list_scroll.evaluate('(e)=>e.scrollHeight>e.clientHeight')
  list_scroll.locator('button').first.click()
  thread=f.locator('.whatsapp-thread')
  expect(thread).to_be_visible()
  expect(thread.locator('.whatsapp-thread-header h2')).to_have_css('color','rgb(255, 255, 255)')
  assert abs(frame_area['y']+frame_area['height']-(thread.bounding_box()['y']+thread.bounding_box()['height']))<=4
  expect(thread.locator('textarea')).to_be_visible()
  w.get_by_role('button',name='Fechar',exact=True).click()
  print('PASS WhatsApp fills window',width,height,flush=True)
 # New WhatsApp functional regression: synthetic API only; never uses real contacts.
 page.set_viewport_size({'width':1440,'height':900})
 page.locator('.os-dock-launcher').click()
 page.locator('.os-launchpad-grid').get_by_role('button',name='WhatsApp',exact=True).click()
 f=page.frame_locator('iframe[title="WhatsApp"]')
 f.locator('.whatsapp-list-scroll').locator('button').first.click()
 thread=f.locator('.whatsapp-thread')
 bodies=thread.locator('.whatsapp-message-body').filter(has_text='Mensagem repetida')
 expect(bodies).to_have_count(2)
 expect(thread.get_by_role('button',name='Favoritas',exact=True)).to_be_visible()
 bodies.first.click(button='right')
 dialog=thread.get_by_role('dialog',name='Ações da mensagem')
 expect(dialog).to_be_visible()
 dialog.get_by_role('button',name='Dados da mensagem').click()
 expect(thread.get_by_role('dialog',name='Dados da mensagem')).to_contain_text('Não informado')
 thread.get_by_label('Fechar dados').click()
 bodies.first.click(button='right')
 dialog.get_by_role('button',name='Responder',exact=True).click()
 expect(thread.get_by_text('Respondendo',exact=True)).to_be_visible()
 thread.get_by_label('Cancelar resposta').click()
 bodies.first.click(button='right')
 dialog.get_by_role('button',name='Favoritar',exact=True).click()
 expect(dialog).to_be_hidden()
 thread.get_by_role('button',name='Favoritas',exact=True).click()
 expect(bodies).to_have_count(1)
 thread.get_by_role('button',name='Favoritas',exact=True).click()
 expect(bodies).to_have_count(2)
 # The draft is saved by a debounced asynchronous request. Wait for its actual
 # successful response instead of assuming the runner completes it within 900ms.
 with page.expect_response(lambda response: response.url.endswith('/api/whatsapp/preferences') and response.request.method=='POST' and response.request.post_data_json.get('preference')=='draft' and response.request.post_data_json.get('id')==conversations[0]['id'] and response.request.post_data_json.get('value')=='Rascunho privado de teste') as saved_draft:
  thread.locator('textarea').fill('Rascunho privado de teste')
 assert saved_draft.value.ok
 assert preferences.get(('conversation',conversations[0]['id'],'draft'))=='Rascunho privado de teste'
 f.locator('.whatsapp-list-scroll').locator('button').nth(1).click()
 expect(thread.locator('textarea')).to_have_value('')
 f.locator('.whatsapp-list-scroll').locator('button').first.click()
 expect(thread.locator('textarea')).to_have_value('Rascunho privado de teste')
 thread.get_by_role('button',name='Agendamentos',exact=True).click()
 schedule=thread.get_by_role('dialog',name='Agendamentos')
 expect(schedule).to_be_visible()
 schedule.get_by_label('Texto da mensagem agendada').fill('Retorno de teste')
 schedule.locator('input[type=datetime-local]').fill((datetime.now()+timedelta(days=2)).strftime('%Y-%m-%dT09:00'))
 schedule.get_by_role('checkbox').check()
 schedule.get_by_role('button',name='Agendar',exact=True).click()
 expect(schedule.get_by_text('Agendada',exact=True)).to_be_visible()
 schedule.get_by_role('button',name='Editar',exact=True).click()
 schedule.get_by_label('Texto da mensagem agendada').fill('Retorno editado')
 schedule.get_by_role('checkbox').check()
 schedule.get_by_role('button',name='Salvar alterações').click()
 expect(schedule.get_by_text('Retorno editado',exact=True)).to_be_visible()
 page.once('dialog',lambda dialog:dialog.accept())
 schedule.get_by_role('button',name='Cancelar',exact=True).click()
 expect(schedule.get_by_text('Cancelada',exact=True)).to_be_visible()
 schedule.get_by_label('Fechar agendamentos').click()
 print('PASS scheduled message create, edit and cancel (mock API)',flush=True)
 thread.get_by_role('button',name='Dados do cliente',exact=True).click()
 client_panel_dialog=thread.get_by_role('dialog',name='Dados do cliente')
 expect(client_panel_dialog.get_by_text('Cliente de teste')).to_be_visible()
 client_panel_dialog.locator('input[type=date]').fill((datetime.now()+timedelta(days=2)).strftime('%Y-%m-%d'))
 client_panel_dialog.get_by_label('Nota do lembrete').fill('Retornar ao contato')
 client_panel_dialog.get_by_role('button',name='Criar tarefa').click()
 expect(client_panel_dialog.get_by_text('Retornar ao contato',exact=True)).to_be_visible()
 client_panel_dialog.get_by_label('Fechar painel do cliente').click()
 f.get_by_role('button',name='Selecionar conversas').click()
 f.locator('.whatsapp-list-scroll').locator('button').nth(0).click()
 f.locator('.whatsapp-list-scroll').locator('button').nth(1).click()
 expect(f.get_by_text('2/30 selecionadas')).to_be_visible()
 f.get_by_role('button',name='Silenciar',exact=True).click()
 expect(f.get_by_text('2/30 selecionadas')).to_be_hidden()
 assert preferences.get(('conversation',conversations[0]['id'],'muted')) is True
 assert preferences.get(('conversation',conversations[1]['id'],'muted')) is True
 print('PASS client panel, task reminder and batch conversation actions',flush=True)
 f.get_by_role('button',name='Pesquisar todas as mensagens').click()
 f.get_by_role('textbox',name='Pesquisar no WhatsApp').fill('Mensagem repetida')
 expect(f.locator('.whatsapp-list-scroll').get_by_role('button')).to_have_count(2)
 print('PASS WhatsApp contextual menu, distinct IDs, preferences, drafts, global search',flush=True)
 page.goto(origin+'/desktop-test/finance')
 page.locator('[name=client_id]').select_option('fixture')
 page.locator('input[name=description]').fill('Honorários teste')
 page.locator('[name=amount]').fill('100.01')
 page.locator('[name=installment_count]').fill('3')
 page.locator('[name=due_date]').fill('2027-01-31')
 expect(page.get_by_role('cell',name='28/02/2027',exact=True)).to_be_visible()
 expect(page.get_by_role('cell',name='31/03/2027',exact=True)).to_be_visible()
 page.locator('[name=schedule_mode]').select_option('interval')
 page.locator('[name=interval_days]').fill('15')
 expect(page.get_by_role('cell',name='15/02/2027',exact=True)).to_be_visible()
 expect(page.get_by_role('cell',name='02/03/2027',exact=True)).to_be_visible()
 page.locator('[name=late_interest_monthly_pct]').fill('2.5')
 page.locator('[name=late_fine_type]').select_option('percent')
 page.locator('[name=late_fine_value]').fill('5')
 expect(page.get_by_role('button',name='Cadastrar parcelas')).to_be_enabled()
 page.locator('[name=late_fine_type]').select_option('fixed')
 page.locator('[name=late_fine_value]').fill('15')
 expect(page.get_by_role('button',name='Cadastrar parcelas')).to_be_enabled()
 print('PASS finance form monthly and custom interval previews',flush=True)
 assert not errors,errors
 browser.close()

