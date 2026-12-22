const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const path=require('node:path');
const out=mkdtempSync(path.join(tmpdir(),'advos-desktop-'));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),'src/lib/desktopState.ts','src/lib/desktopNotifications.ts','src/lib/metaTemplateValidation.ts','src/lib/whatsappIncomingSound.ts','--target','ES2017','--module','commonjs','--skipLibCheck','--outDir',out],{cwd:path.resolve(__dirname,'..')});
const {fitBounds,resizeBounds,restoreDock,moveFavorite,brasiliaClock}=require(path.join(out,'desktopState.js'));
const {addNotice,isDesktopNotice}=require(path.join(out,'desktopNotifications.js'));
const {validateApprovedTemplate,validateTemplateParameters}=require(path.join(out,'metaTemplateValidation.js'));
test('Dock preserves saved order, removals, empty lists and rejects duplicates',()=>{
 assert.deepEqual(restoreDock(['w','w','x','q'],['a','w','q'],['a','w','q']),['w','q']);assert.deepEqual(restoreDock([],['a'],['a']),[]);assert.deepEqual(restoreDock(null,['a'],['a']),['a']);
 assert.deepEqual(moveFavorite(['a','b','c'],'a','c'),['b','c','a']);assert.deepEqual(moveFavorite(['a','b','c'],'c','a'),['c','a','b']);
});
test('window bounds always preserve top menu and Dock',()=>{
 for(const viewport of [{width:1440,height:900},{width:900,height:700},{width:390,height:844},{width:320,height:400}]){
  const b=fitBounds({x:4000,y:-30,width:1600,height:1800},viewport);
  assert(b.x>=0&&b.y>=34);assert(b.x+b.width<=viewport.width);assert(b.y+b.height<=viewport.height-82);
 }
});
test('each resize direction stays bounded and exact when pointer is released',()=>{
 const initial={x:150,y:100,width:600,height:400},viewport={width:1400,height:1000};
 for(const edge of ['n','s','e','w','ne','nw','se','sw']){
  const b=resizeBounds(initial,edge,30,40,viewport);
  if(edge.includes('e'))assert.equal(b.width,630);if(edge.includes('s'))assert.equal(b.height,440);
  if(edge.includes('w'))assert.equal(b.x,180);if(edge.includes('n'))assert.equal(b.y,140);
  const large=resizeBounds(initial,edge,-4000,4000,viewport);
  assert(large.x>=0&&large.y>=34&&large.x+large.width<=viewport.width&&large.y+large.height<=viewport.height-82);
 }
});
test('clock uses Brasilia even when browser is in UTC',()=>assert.match(brasiliaClock(new Date('2026-12-18T15:45:00Z')),/12:45/));
test('duplicate provider message ID does not duplicate notices',()=>{
 const n={id:'whatsapp:123',text:'Mensagem enviada para Cliente',kind:'success',at:1};
 assert(isDesktopNotice(n));assert(!isDesktopNotice({...n,kind:'other'}));assert.equal(addNotice(addNotice([],n),n).length,1);
});
test('approved Meta parameters must match the actual body and language selection',()=>{
 const template={status:'APPROVED',components:[{type:'BODY',text:'Olá {{1}}, parcela {{2}}, valor {{3}}, vence {{4}}.'}]};
 assert.equal(validateApprovedTemplate(template,['Ana','2','R$ 100','18/12/2026']),undefined);
 assert.throws(()=>validateApprovedTemplate(template,['Ana','2']),/exige 4/);
 assert.throws(()=>validateApprovedTemplate({...template,status:'PENDING'},['Ana','2','R$ 100','18/12/2026']),/não aprovado/);
 assert.throws(()=>validateTemplateParameters('{{1}}',['—']),/Preencha/);
 assert.deepEqual(validateApprovedTemplate({status:'APPROVED',components:[{type:'BODY',text:'Olá {{nome}}: {{valor}}'}]},['Ana','R$ 100']),['nome','valor']);
});

const {nextIncomingSoundEvents}=require(path.join(out,'whatsappIncomingSound.js'));
test('incoming WhatsApp sounds skip the baseline, duplicates and muted conversations',()=>{
 const old={id:'old',muted:false},muted={id:'muted',muted:true},fresh={id:'new',muted:false};
 let state=nextIncomingSoundEvents(null,[old]);assert.deepEqual(state.fresh,[]);
 state=nextIncomingSoundEvents(state.seen,[old,muted,fresh,fresh]);assert.deepEqual(state.fresh,['new']);
 state=nextIncomingSoundEvents(state.seen,[{...muted,muted:false},old,fresh]);assert.deepEqual(state.fresh,[]);
 state=nextIncomingSoundEvents(state.seen,[]);assert.deepEqual(state.fresh,[]);
 state=nextIncomingSoundEvents(state.seen,[old,fresh]);assert.deepEqual(state.fresh,[]);
});
