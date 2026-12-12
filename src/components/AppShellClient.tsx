'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  Activity, AppWindow, ArrowDownRight, BarChart3, Bell, CalendarDays, CheckSquare,
  ChevronDown, CircleHelp, Clock3, Command, FileBarChart, FolderKanban, Grip,
  Home, LayoutDashboard, Maximize2, MessageCircle, Minus, Plug, Scale, Search,
  Settings, ShieldCheck, UploadCloud, UserRound, Users, Wallet, X, Star,
} from 'lucide-react';
import { LogoutButton } from '@/components/LogoutButton';

type AppDef = { id:string; name:string; href:string; icon:any; color:string; category:string };
type WindowState = { id:string; x:number; y:number; width:number; height:number; minimized:boolean; maximized:boolean; z:number };
type ResizeState = {id:string;x:number;y:number;w:number;h:number;startX:number;startY:number;edge:string};
const APPS:AppDef[] = [
  {id:'dashboard',name:'Dashboard',href:'/app/dashboard',icon:LayoutDashboard,color:'#3977d5',category:'Gestão'},
  {id:'clientes',name:'Clientes',href:'/app/clientes',icon:Users,color:'#249b83',category:'Escritório'},
  {id:'cobrancas',name:'Cobranças',href:'/app/financeiro',icon:Wallet,color:'#249b83',category:'Financeiro'},
  {id:'whatsapp',name:'WhatsApp',href:'/app/whatsapp',icon:MessageCircle,color:'#20a66a',category:'Comunicação'},
  {id:'agenda',name:'Agenda',href:'/app/agenda',icon:CalendarDays,color:'#df685e',category:'Organização'},
  {id:'relatorios',name:'Relatórios',href:'/app/marketing',icon:FileBarChart,color:'#8b6bd6',category:'Gestão'},
  {id:'asaas',name:'Importar Asaas',href:'/app/integracoes/asaas/importar',icon:UploadCloud,color:'#7058c9',category:'Integrações'},
  {id:'configuracoes',name:'Configurações',href:'/app/configuracoes',icon:Settings,color:'#64748b',category:'Sistema'},
  {id:'servicos',name:'Serviços',href:'/app/servicos',icon:CheckSquare,color:'#438b9b',category:'Escritório'},
  {id:'processos',name:'Processos',href:'/app/processos',icon:Scale,color:'#927345',category:'Escritório'},
  {id:'execucoes',name:'Execuções',href:'/app/execucoes',icon:FolderKanban,color:'#927345',category:'Escritório'},
  {id:'prazos',name:'Prazos',href:'/app/prazos',icon:Clock3,color:'#d28a36',category:'Organização'},
  {id:'tarefas',name:'Tarefas',href:'/app/tarefas',icon:CheckSquare,color:'#4786b9',category:'Organização'},
  {id:'atividades',name:'Atividades',href:'/app/atividades',icon:Activity,color:'#4786b9',category:'Organização'},
  {id:'assinaturas',name:'Assinaturas',href:'/app/assinaturas',icon:ShieldCheck,color:'#477d9e',category:'Documentos'},
  {id:'documentos',name:'Arquivos',href:'/app/documentos',icon:AppWindow,color:'#6d7d9b',category:'Documentos'},
  {id:'crm',name:'CRM',href:'/app/crm',icon:Users,color:'#328e9a',category:'Gestão'},
  {id:'integracoes',name:'Integrações',href:'/app/integracoes',icon:Plug,color:'#7058c9',category:'Sistema'},
];
const DEFAULT_DOCK=APPS.map(app=>app.id);
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));

const WALLPAPER_DB='advos-preferences';
const WALLPAPER_STORE='settings';
function openWallpaperDatabase():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(WALLPAPER_DB,1);
    request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(WALLPAPER_STORE))db.createObjectStore(WALLPAPER_STORE);};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error('Não foi possível abrir o armazenamento local.'));
  });
}
async function readPersistentWallpaper():Promise<string>{
  try{
    if('indexedDB' in window){
      const db=await openWallpaperDatabase();
      const value=await new Promise<string>((resolve,reject)=>{
        const request=db.transaction(WALLPAPER_STORE,'readonly').objectStore(WALLPAPER_STORE).get('custom-wallpaper');
        request.onsuccess=()=>resolve(typeof request.result==='string'?request.result:'');
        request.onerror=()=>reject(request.error);
      });
      db.close();
      if(value)return value;
    }
  }catch{}
  try{return localStorage.getItem('advos-wallpaper-image')||'';}catch{return '';}
}
async function savePersistentWallpaper(value:string){
  try{
    if('indexedDB' in window){
      const db=await openWallpaperDatabase();
      await new Promise<void>((resolve,reject)=>{
        const store=db.transaction(WALLPAPER_STORE,'readwrite').objectStore(WALLPAPER_STORE);
        const request=value?store.put(value,'custom-wallpaper'):store.delete('custom-wallpaper');
        request.onsuccess=()=>resolve();
        request.onerror=()=>reject(request.error);
      });
      db.close();
      try{localStorage.removeItem('advos-wallpaper-image');}catch{}
      return;
    }
  }catch{}
  try{if(value)localStorage.setItem('advos-wallpaper-image',value);else localStorage.removeItem('advos-wallpaper-image');}catch{}
}

export function AppShellClient({children,userName,firmName,isAdmin}:{children:React.ReactNode;userName:string;firmName:string;isAdmin:boolean}) {
  const pathname=usePathname();
  const [windowMode,setWindowMode]=useState(false);
  const [windows,setWindows]=useState<WindowState[]>([]);
  const [active,setActive]=useState('');
  const [nextZ,setNextZ]=useState(10);
  const [dock,setDock]=useState(DEFAULT_DOCK);
  const [favoritesReady,setFavoritesReady]=useState(false);
  const [mobile,setMobile]=useState(false);
  const [clock,setClock]=useState('');
  const [notificationsOpen,setNotificationsOpen]=useState(false);
  const [userMenuOpen,setUserMenuOpen]=useState(false);
  const [launchpadOpen,setLaunchpadOpen]=useState(false);
  const [search,setSearch]=useState('');
  const [wallpaper,setWallpaper]=useState('aurora');
  const [wallpaperImage,setWallpaperImage]=useState('');
  const [whatsappUnread,setWhatsappUnread]=useState(0);
  const drag=useRef<{id:string;dx:number;dy:number}|null>(null);
  const resize=useRef<ResizeState|null>(null);
  const [loadedFrames,setLoadedFrames]=useState<string[]>([]);
  const activeApp=APPS.find(a=>a.id===active)||APPS.find(a=>a.href===pathname)||APPS[0];

  useEffect(()=>{
    let mounted=true;
    const refreshWhatsappUnread=async()=>{
      try{
        const response=await fetch('/api/whatsapp/dashboard',{cache:'no-store'});
        if(!response.ok)return;
        const payload=await response.json();
        if(mounted&&payload?.ok)setWhatsappUnread(Math.max(0,Number(payload?.dashboard?.conversations?.unreadMessages||0)));
      }catch{}
    };
    refreshWhatsappUnread();
    const timer=window.setInterval(refreshWhatsappUnread,15000);
    window.addEventListener('focus',refreshWhatsappUnread);
    return()=>{mounted=false;window.clearInterval(timer);window.removeEventListener('focus',refreshWhatsappUnread)};
  },[]);
  useEffect(()=>{
    setWindowMode(new URLSearchParams(window.location.search).get('advos-window')==='1');
    const mq=window.matchMedia('(max-width: 760px)');
    const update=()=>setMobile(mq.matches);
    update();mq.addEventListener?.('change',update);
    const tick=()=>setClock(new Intl.DateTimeFormat('pt-BR',{weekday:'short',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date()));
    tick();const timer=window.setInterval(tick,30000);
    let cancelled=false;
    const restorePreferences=async()=>{
      try{
        const saved=localStorage.getItem('advos-dock');
        if(saved){const parsed=JSON.parse(saved);if(Array.isArray(parsed))setDock([...APPS.map(a=>a.id),...parsed.filter((id:string)=>APPS.some(a=>a.id===id)&&!APPS.some(a=>a.id===id))]);}
        const bg=localStorage.getItem('advos-wallpaper');
        if(bg)setWallpaper(bg);
        const bgImage=await readPersistentWallpaper();
        if(!cancelled&&bgImage)setWallpaperImage(bgImage);
      }catch{}
      if(!cancelled)setFavoritesReady(true);
    };
    void restorePreferences();
    return()=>{cancelled=true;mq.removeEventListener?.('change',update);window.clearInterval(timer)};
  },[]);
  useEffect(()=>{
    if(!favoritesReady)return;
    try{localStorage.setItem('advos-dock',JSON.stringify(dock));localStorage.setItem('advos-wallpaper',wallpaper);}catch{}
    void savePersistentWallpaper(wallpaperImage);
  },[dock,wallpaper,wallpaperImage,favoritesReady]);

  const openApp=useCallback((id:string)=>{
    const app=APPS.find(a=>a.id===id);if(!app)return;
    setWindows(current=>{
      const found=current.find(w=>w.id===id);
      if(found){setActive(id);setNextZ(z=>z+1);return current.map(w=>w.id===id?{...w,minimized:false,z:nextZ+1}:w)}
      const offset=current.length%7;
      setNextZ(z=>z+1);
      return [...current,{id,x:id==='whatsapp'?12:Math.max(18,92+offset*28),y:id==='whatsapp'?40:Math.max(42,62+offset*22),width:id==='whatsapp'?Math.min(1120,Math.max(360,window.innerWidth-24)):Math.min(1120,window.innerWidth-90),height:id==='whatsapp'?Math.max(320,window.innerHeight-78):Math.min(760,window.innerHeight-150),minimized:false,maximized:false,z:nextZ+1}];
    });
    setActive(id);setLaunchpadOpen(false);
  },[nextZ]);
  const closeApp=(id:string)=>{setWindows(current=>current.filter(w=>w.id!==id));if(active===id){const other=windows.filter(w=>w.id!==id&&!w.minimized).sort((a,b)=>b.z-a.z)[0];setActive(other?.id||'')}};
  const minimizeApp=(id:string)=>{setWindows(current=>current.map(w=>w.id===id?{...w,minimized:true}:w));if(active===id){const other=windows.filter(w=>w.id!==id&&!w.minimized).sort((a,b)=>b.z-a.z)[0];setActive(other?.id||'')}};
  const focusApp=(id:string)=>{setActive(id);setNextZ(z=>z+1);setWindows(current=>current.map(w=>w.id===id?{...w,minimized:false,z:nextZ+1}:w))};
  const toggleMaximize=(id:string)=>setWindows(current=>current.map(w=>w.id===id?{...w,maximized:!w.maximized}:w));
  const toggleFavorite=(id:string)=>setDock(current=>current.includes(id)?current.filter(x=>x!==id):[...current,id]);
  const resizeAt=(clientX:number,clientY:number)=>{
    const r=resize.current;if(!r)return;
    const dx=clientX-r.startX,dy=clientY-r.startY;
    setWindows(current=>current.map(w=>{
      if(w.id!==r.id||w.maximized)return w;
      let x=r.x,y=r.y,width=r.w,height=r.h;
      if(r.edge.includes('e'))width=clamp(r.w+dx,360,window.innerWidth-r.x);
      if(r.edge.includes('s'))height=clamp(r.h+dy,260,window.innerHeight-r.y);
      if(r.edge.includes('w')){width=clamp(r.w-dx,360,r.w+r.x);x=r.x+(r.w-width)}
      if(r.edge.includes('n')){height=clamp(r.h-dy,260,r.h+r.y);y=r.y+(r.h-height)}
      return {...w,x,y,width,height};
    }));
  };
  const onPointerMove=(event:React.PointerEvent)=>{
    if(drag.current){const {id,dx,dy}=drag.current;setWindows(current=>current.map(w=>w.id===id&&!w.maximized?{...w,x:clamp(event.clientX-dx,0,window.innerWidth-180),y:clamp(event.clientY-dy,28,window.innerHeight-100)}:w))}
    if(resize.current)resizeAt(event.clientX,event.clientY);
  };
  const stopPointer=(event:React.PointerEvent)=>{
    // Registra a posição exata do último movimento antes de encerrar o redimensionamento.
    if(event.type==='pointerup'&&resize.current)resizeAt(event.clientX,event.clientY);
    drag.current=null;resize.current=null;
  };
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.altKey&&e.key==='Tab'){e.preventDefault();const open=windows.filter(w=>!w.minimized).sort((a,b)=>b.z-a.z);if(open.length){const i=open.findIndex(w=>w.id===active);focusApp(open[(i+1)%open.length].id)}}
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='w'&&active){e.preventDefault();closeApp(active)}
      if(e.key==='Escape'){setLaunchpadOpen(false);setNotificationsOpen(false);setUserMenuOpen(false)}
    };
    window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
  },[windows,active]);
  const filteredApps=useMemo(()=>APPS.filter(a=>a.name.toLowerCase().includes(search.toLowerCase())),[search]);

  if(windowMode)return <>{children}</>;
  const running=(id:string)=>windows.some(w=>w.id===id);
  const appIcon=(app:AppDef,size='md')=><span className={'os-app-icon '+(size==='sm'?'os-app-icon-sm':'')} style={{'--app-color':app.color} as React.CSSProperties}><app.icon size={size==='sm'?19:27} strokeWidth={1.8}/></span>;

  return <div className={'advos-os wallpaper-'+wallpaper} style={wallpaperImage?{backgroundImage:`linear-gradient(rgba(15,23,42,.12),rgba(15,23,42,.12)),url("${wallpaperImage}")`,backgroundSize:'cover',backgroundPosition:'center'}:undefined} onPointerMove={onPointerMove} onPointerUp={stopPointer} onPointerCancel={stopPointer}>
    <header className="os-menubar">
      <div className="os-menu-left">
        <button className="os-brand-mark" aria-label="Abrir área de trabalho" onClick={()=>{setActive('');setLaunchpadOpen(false)}}>A</button>
        <strong className="os-menubar-app">ADV-OS</strong>
        <span className="os-menu-divider"/>
        <strong className="os-active-name">{windows.length&&activeApp?activeApp.name:'Área de Trabalho'}</strong>
        <button className="os-menu-item" onClick={()=>setLaunchpadOpen(v=>!v)}>Arquivo</button>
        <button className="os-menu-item" onClick={()=>setLaunchpadOpen(v=>!v)}>Aplicativos</button>
        <button className="os-menu-item" onClick={()=>setNotificationsOpen(v=>!v)}>Ajuda</button>
      </div>
      <div className="os-menu-right">
        <button className="os-menubar-icon" aria-label="Notificações" onClick={()=>setNotificationsOpen(v=>!v)}><Bell size={15}/></button>
        <span className="os-clock">{clock}</span>
        <button className="os-user-chip" onClick={()=>setUserMenuOpen(v=>!v)}><span className="os-avatar">{userName.slice(0,1).toUpperCase()}</span><span>{userName.split(' ')[0]}</span><ChevronDown size={12}/></button>
      </div>
    </header>

    {mobile&&<main className="os-mobile-home">
      <div className="os-mobile-greeting"><span>ADV-OS</span><small>{firmName}</small><h1>Bom trabalho.</h1><p>{clock}</p></div>
      <div className="os-mobile-grid">{APPS.filter(a=>isAdmin||!['asaas','integracoes'].includes(a.id)).map(app=><button key={app.id} className="os-mobile-app" onClick={()=>openApp(app.id)}>{appIcon(app)}<span>{app.name}</span></button>)}</div>
    </main>}

    {windows.map(w=>{const app=APPS.find(a=>a.id===w.id);if(!app)return null;const focused=active===w.id;return <section key={w.id} className={'os-window '+(focused?'is-focused':'')+(w.maximized?' is-maximized':'')} style={{left:w.maximized?0:w.x,top:w.maximized?0:w.y,width:w.maximized?'100vw':w.width,height:w.maximized?'100dvh':w.height,zIndex:w.maximized?11001:w.z,display:w.minimized?'none':mobile?'block':'flex'}} onPointerDown={()=>focusApp(w.id)}>
      <div className="os-window-titlebar" onDoubleClick={()=>toggleMaximize(w.id)} onPointerDown={e=>{if((e.target as HTMLElement).closest('button'))return;drag.current={id:w.id,dx:e.clientX-w.x,dy:e.clientY-w.y};focusApp(w.id)}} >
        <div className="os-window-controls"><button className="os-control close" onClick={()=>closeApp(w.id)} aria-label="Fechar"/><button className="os-control minimize" onClick={()=>minimizeApp(w.id)} aria-label="Minimizar"/><button className="os-control maximize" onClick={()=>toggleMaximize(w.id)} aria-label="Maximizar"/></div>
        <div className="os-window-title">{appIcon(app,'sm')}<span>{app.name}</span></div>
        <div className="os-window-actions"><button className="os-window-close" onClick={()=>closeApp(w.id)} aria-label={`Fechar ${app.name}`} title={`Fechar ${app.name}`}><X size={14}/><span>Fechar</span></button><button className="os-window-more" onClick={()=>toggleMaximize(w.id)} aria-label="Alternar tela cheia" title="Alternar tela cheia"><Maximize2 size={13}/></button></div>
      </div>
      <iframe title={app.name} src={app.href+'?advos-window=1'} className="os-window-frame" loading={focused?'eager':'lazy'} onLoad={()=>setLoadedFrames(current=>current.includes(w.id)?current:[...current,w.id])} />
      {!loadedFrames.includes(w.id)&&<div className="os-window-loading"><span className="os-loading-mark">{appIcon(app,'sm')}</span><span>Abrindo {app.name}…</span></div>}
      {!w.maximized&&!mobile&&['n','s','e','w','ne','nw','se','sw'].map(edge=><div key={edge} role="separator" aria-label="Redimensionar janela" className={'os-resize-edge os-resize-'+edge} onPointerDown={e=>{e.preventDefault();e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);resize.current={id:w.id,x:w.x,y:w.y,w:w.width,h:w.height,startX:e.clientX,startY:e.clientY,edge};focusApp(w.id)}}/>)} 
    </section>})}

    {!mobile&&!windows.some(w=>w.maximized&&!w.minimized)&&<nav className="os-dock-wrap" aria-label="Dock de aplicativos"><div className="os-dock">
      {dock.map(id=>{const app=APPS.find(a=>a.id===id);if(!app)return null;return <button key={id} className={'os-dock-item '+(active===id&&!windows.find(w=>w.id===id)?.minimized?'is-active':'')} title={app.name} onClick={()=>running(id)&&active===id?minimizeApp(id):openApp(id)} onContextMenu={e=>{e.preventDefault();toggleFavorite(id)}}>{appIcon(app,'sm')}{id==='whatsapp'&&whatsappUnread>0&&<span className="os-dock-badge" aria-label={`${whatsappUnread} mensagens não lidas`}>{whatsappUnread>99?'99+':whatsappUnread}</span>}<span className="os-dock-tooltip">{app.name}</span>{running(id)&&<i/>}</button>})}
      <span className="os-dock-separator"/>
      <button className="os-dock-item" title="Todos os aplicativos" onClick={()=>setLaunchpadOpen(v=>!v)}>{appIcon({id:'all',name:'Todos',href:'',icon:Grip,color:'#64748b',category:''},'sm')}<span className="os-dock-tooltip">Aplicativos</span></button>
    </div></nav>}

    {mobile&&<nav className="os-mobile-dock" aria-label="Dock"><button onClick={()=>{setWindows([]);setActive('')}}>{appIcon(APPS[0],'sm')}<span>Início</span></button>{['clientes','whatsapp','cobrancas'].map(id=>{const app=APPS.find(a=>a.id===id)!;return <button key={id} onClick={()=>openApp(id)}>{appIcon(app,'sm')}{id==='whatsapp'&&whatsappUnread>0&&<span className="os-dock-badge" aria-label={`${whatsappUnread} mensagens não lidas`}>{whatsappUnread>99?'99+':whatsappUnread}</span>}<span>{app.name}</span></button>})}<button onClick={()=>setLaunchpadOpen(true)}>{appIcon({id:'all',name:'Apps',href:'',icon:Grip,color:'#64748b',category:''},'sm')}<span>Apps</span></button></nav>}

    {launchpadOpen&&<div className="os-launchpad-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setLaunchpadOpen(false)}}><section className="os-launchpad"><div className="os-launchpad-head"><div><small>ADV-OS</small><h2>Aplicativos</h2></div><button onClick={()=>setLaunchpadOpen(false)} aria-label="Fechar"><X size={18}/></button></div><label className="os-app-search"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar aplicativos..."/></label><div className="os-launchpad-grid">{filteredApps.filter(a=>isAdmin||!['asaas','integracoes'].includes(a.id)).map(app=><button key={app.id} onClick={()=>openApp(app.id)} onContextMenu={e=>{e.preventDefault();toggleFavorite(app.id)}}>{appIcon(app)}<span>{app.name}</span>{dock.includes(app.id)&&<small>★ Favorito</small>}</button>)}</div><p className="os-launchpad-tip">Clique com o botão direito em um item do Dock para adicionar ou remover dos favoritos.</p></section></div>}

    {notificationsOpen&&<div className="os-popover os-notifications"><div className="os-popover-head"><b>Notificações</b><button onClick={()=>setNotificationsOpen(false)}><X size={15}/></button></div><div className="os-empty-notifications"><Bell size={22}/><b>Tudo em dia</b><span>Você não tem novas notificações.</span></div></div>}
    {userMenuOpen&&<div className="os-popover os-user-menu"><b>{userName}</b><span>{firmName}</span><button onClick={()=>{setUserMenuOpen(false);openApp('configuracoes')}}><Settings size={14}/> Configurações</button><div className="os-wallpaper-picker"><small>Papel de parede</small><div><button onClick={()=>{setWallpaper('aurora');setWallpaperImage('')}} aria-label="Aurora" className={wallpaper==='aurora'&&!wallpaperImage?'selected':''}/><button onClick={()=>{setWallpaper('midnight');setWallpaperImage('')}} aria-label="Noturno" className={wallpaper==='midnight'&&!wallpaperImage?'selected':''}/><button onClick={()=>{setWallpaper('sand');setWallpaperImage('')}} aria-label="Areia" className={wallpaper==='sand'&&!wallpaperImage?'selected':''}/></div><label className="os-wallpaper-upload"><span>Escolher imagem…</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>5*1024*1024){alert('Escolha uma imagem de até 5 MB.');e.currentTarget.value='';return;}const reader=new FileReader();reader.onload=()=>{if(typeof reader.result==='string'){const image=new Image();image.onload=()=>{const scale=Math.min(1,1920/image.naturalWidth,1200/image.naturalHeight);const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));const context=canvas.getContext('2d');if(!context){alert('Não foi possível processar a imagem.');return;}context.drawImage(image,0,0,canvas.width,canvas.height);setWallpaperImage(canvas.toDataURL('image/jpeg',.82));setWallpaper('custom')};image.onerror=()=>alert('Não foi possível carregar a imagem selecionada.');image.src=reader.result}};reader.readAsDataURL(file);e.currentTarget.value=''}}/></label></div><LogoutButton/></div>}
    <footer className="os-statusline"><span><span className="os-status-dot"/> ADV-OS Desktop</span><span>{firmName}</span></footer>
  </div>;
}
