'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  Activity, AppWindow, ArrowDownRight, BarChart3, Bell, CalendarDays, CheckSquare,
  ChevronDown, CircleHelp, Clock3, Command, FileBarChart, FolderKanban, Grip,
  Home, LayoutDashboard, Maximize2, MessageCircle, Minus, Plug, Scale, Search,
  Settings, ShieldCheck, UploadCloud, UserRound, Users, Volume2, VolumeX, Wallet, X,
} from 'lucide-react';
import { fitBounds, resizeBounds, moveFavorite, brasiliaClock } from '@/lib/desktopState';
import { addNotice, isDesktopNotice, NOTICE_EVENT, type DesktopNotice } from '@/lib/desktopNotifications';
import { useWhatsappIncomingSound } from '@/components/useWhatsappIncomingSound';
import { LogoutButton } from '@/components/LogoutButton';
import { ADMIN_DOCK_APPS } from '@/lib/dockPreferences';
import { useDockPreferences } from '@/components/useDockPreferences';

type AppDef = { id:string; name:string; href:string; icon:any; color:string; category:string };
type WindowState = { id:string; href?:string; x:number; y:number; width:number; height:number; minimized:boolean; maximized:boolean; z:number };
type ResizeState = {id:string;x:number;y:number;w:number;h:number;startX:number;startY:number;edge:string};
const APPS:AppDef[] = [
  {id:'dashboard',name:'Dashboard',href:'/app/dashboard',icon:LayoutDashboard,color:'#3977d5',category:'Gestão'},
  {id:'clientes',name:'Clientes',href:'/app/clientes',icon:Users,color:'#249b83',category:'Escritório'},
  {id:'cobrancas',name:'Cobranças',href:'/app/financeiro',icon:Wallet,color:'#249b83',category:'Financeiro'},
  {id:'whatsapp',name:'WhatsApp',href:'/app/whatsapp',icon:MessageCircle,color:'#20a66a',category:'Comunicação'},
  {id:'agenda',name:'Agenda',href:'/app/agenda',icon:CalendarDays,color:'#df685e',category:'Organização'},
  {id:'relatorios',name:'Relatórios',href:'/app/marketing',icon:FileBarChart,color:'#8b6bd6',category:'Gestão'},
  {id:'asaas',name:'Importar',href:'/app/integracoes/asaas/importar',icon:UploadCloud,color:'#7058c9',category:'Integrações'},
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
  {id:'modelos',name:'Modelos de documentos',href:'/app/modelos-documentos',icon:FileBarChart,color:'#6d7d9b',category:'Documentos'},
  {id:'usuarios',name:'Usuários',href:'/app/usuarios',icon:UserRound,color:'#64748b',category:'Sistema'},
  {id:'seguranca',name:'Segurança',href:'/app/seguranca',icon:ShieldCheck,color:'#477d9e',category:'Sistema'},
  {id:'auditoria',name:'Auditoria',href:'/app/auditoria',icon:Activity,color:'#64748b',category:'Sistema'},
];
const ADMIN_APPS=ADMIN_DOCK_APPS;
const appForPath=(path:string)=>[...APPS].sort((a,b)=>b.href.length-a.href.length).find(a=>path===a.href||path.startsWith(a.href+'/'));
const viewport=()=>({width:window.innerWidth,height:window.innerHeight});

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

export function AppShellClient({children,userName,firmName,isAdmin,profileId}:{children:React.ReactNode;userName:string;firmName:string;isAdmin:boolean;profileId:string}) {
  const pathname=usePathname();
  const [windowMode,setWindowMode]=useState<boolean|null>(null);
  const whatsappSound=useWhatsappIncomingSound(windowMode===false);
  const [windows,setWindows]=useState<WindowState[]>([]);
  const [active,setActive]=useState('');
  const zCounter=useRef(10);
  const dockDrag=useRef('');
  const [dockTooltip,setDockTooltip]=useState<{name:string;x:number}|null>(null);
  const [dockRevealed,setDockRevealed]=useState(false);
  const dockHidden=windows.some(w=>w.id===active&&w.maximized&&!w.minimized);
  const dockHideTimer=useRef<number|null>(null);
  const dockEdge=useRef<HTMLButtonElement|null>(null);
  const edgePointerType=useRef('');
  const cancelDockHide=useCallback(()=>{
    if(dockHideTimer.current!==null){window.clearTimeout(dockHideTimer.current);dockHideTimer.current=null;}
  },[]);
  const hideRevealedDock=useCallback(()=>{
    cancelDockHide();setDockRevealed(false);setDockTooltip(null);
  },[cancelDockHide]);
  const revealDock=useCallback(()=>{
    cancelDockHide();setDockRevealed(true);
  },[cancelDockHide]);
  const scheduleDockHide=()=>{
    cancelDockHide();
    if(!dockHidden||dockDrag.current)return;
    // Give the pointer time to travel from the bottom edge to the actual Dock.
    dockHideTimer.current=window.setTimeout(()=>{
      dockHideTimer.current=null;
      const focus=document.activeElement;
      if(focus?.matches(':focus-visible')&&(dockWrap.current?.contains(focus)||focus===dockEdge.current))return;
      hideRevealedDock();
    },450);
  };
  useEffect(()=>{hideRevealedDock();},[active,dockHidden,hideRevealedDock]);
  useEffect(()=>()=>cancelDockHide(),[cancelDockHide]);
  const dockWrap=useRef<HTMLElement|null>(null);
  const showDockTooltip=(element:HTMLButtonElement,name:string)=>{
    const bounds=element.getBoundingClientRect(),wrap=dockWrap.current?.getBoundingClientRect();
    if(wrap){
      const half=Math.min(window.innerWidth/2-8,Math.ceil(name.length*3.8+12));
      const center=Math.max(half+8,Math.min(window.innerWidth-half-8,bounds.left+bounds.width/2));
      setDockTooltip({name,x:center-wrap.left});
    }
  };
  const dockTooltipEvents=(name:string)=>({
    onMouseEnter:(e:React.MouseEvent<HTMLButtonElement>)=>showDockTooltip(e.currentTarget,name),
    onMouseLeave:()=>setDockTooltip(null),
    onFocus:(e:React.FocusEvent<HTMLButtonElement>)=>showDockTooltip(e.currentTarget,name),
    onBlur:()=>setDockTooltip(null),
  });
  useEffect(()=>{
    const clear=()=>setDockTooltip(null);
    window.addEventListener('resize',clear);
    return()=>window.removeEventListener('resize',clear);
  },[]);
  // Clique direito no desktop e toque prolongado em telas sensíveis ao toque.
  const favoritePress=useRef<{id:string;x:number;y:number;timer:number}|null>(null);
  const recentFavoritePress=useRef<{id:string;at:number}|null>(null);
  const [notices,setNotices]=useState<DesktopNotice[]>([]);
  const seenNotices=useRef(new Set<string>());
  const [toast,setToast]=useState<DesktopNotice|null>(null);
  const [unseen,setUnseen]=useState(0);
  const frames=useRef(new Map<string,HTMLIFrameElement>());
  const {dock,changeDock,status:dockStatus,retry:retryDock}=useDockPreferences(profileId,isAdmin,windowMode===false);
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
    if(windowMode!==false)return;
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
  },[windowMode]);
  useEffect(()=>{
    const embedded=window.parent!==window||new URLSearchParams(window.location.search).get('advos-window')==='1';
    setWindowMode(embedded);if(embedded)return;
    const mq=window.matchMedia('(max-width: 760px)');
    const update=()=>setMobile(mq.matches);
    update();mq.addEventListener?.('change',update);
    const tick=()=>setClock(brasiliaClock(new Date()));
    tick();const timer=window.setInterval(tick,30000);
    let cancelled=false;
    const restorePreferences=async()=>{
      try{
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
    if(!favoritesReady||windowMode!==false)return;
    try{localStorage.setItem('advos-wallpaper',wallpaper);}catch{}
    void savePersistentWallpaper(wallpaperImage);
  },[wallpaper,wallpaperImage,favoritesReady,windowMode]);

  const openApp=useCallback((id:string,href?:string)=>{
    const app=APPS.find(a=>a.id===id);if(!app||(!isAdmin&&ADMIN_APPS.includes(id)))return;
    const z=++zCounter.current;
    setWindows(current=>{
      if(current.some(w=>w.id===id))return current.map(w=>w.id===id?{...w,minimized:false,z,...(href?{href}: {})}:w);
      const offset=current.length%7;
      const bounds=fitBounds({x:id==='whatsapp'?12:92+offset*28,y:id==='whatsapp'?40:62+offset*22,width:Math.min(1120,window.innerWidth-24),height:Math.min(760,window.innerHeight-116)},viewport());
      return [...current,{id,href,...bounds,minimized:false,maximized:false,z}];
    });
    setActive(id);setLaunchpadOpen(false);
  },[isAdmin]);
  useEffect(()=>{
    if(windowMode!==false)return;
    const app=appForPath(pathname);
    if(app&&pathname!=='/app/dashboard'){openApp(app.id,pathname+window.location.search);}
  },[windowMode,pathname,openApp]);
  const closeApp=(id:string)=>{
    setWindows(current=>current.filter(w=>w.id!==id));
    setLoadedFrames(current=>current.filter(x=>x!==id));
    if(active===id)setActive(windows.filter(w=>w.id!==id&&!w.minimized).sort((a,b)=>b.z-a.z)[0]?.id||'');
  };
  const minimizeApp=(id:string)=>{
    setWindows(current=>current.map(w=>w.id===id?{...w,minimized:true}:w));
    if(active===id)setActive(windows.filter(w=>w.id!==id&&!w.minimized).sort((a,b)=>b.z-a.z)[0]?.id||'');
  };
  const focusApp=useCallback((id:string)=>{const z=++zCounter.current;setActive(id);setWindows(current=>current.map(w=>w.id===id?{...w,minimized:false,z}:w))},[]);
  const toggleMaximize=(id:string)=>setWindows(current=>current.map(w=>w.id===id?{...w,maximized:!w.maximized}:w));
  const toggleFavorite=(id:string)=>changeDock(current=>current.includes(id)?current.filter(x=>x!==id):[...current,id]);
  const moveDock=(id:string,target:string)=>changeDock(current=>moveFavorite(current,id,target));
  const cancelFavoritePress=()=>{if(favoritePress.current){window.clearTimeout(favoritePress.current.timer);favoritePress.current=null;}};
  const wasLongPress=(id:string)=>recentFavoritePress.current?.id===id&&Date.now()-recentFavoritePress.current.at<900;
  const favoriteEvents=(id:string)=>({
    onContextMenu:(e:React.MouseEvent)=>{e.preventDefault();const touched=favoritePress.current?.id===id;cancelFavoritePress();if(!wasLongPress(id)){if(touched)recentFavoritePress.current={id,at:Date.now()};toggleFavorite(id);}},
    onPointerDown:(e:React.PointerEvent)=>{if(e.pointerType!=='touch')return;cancelFavoritePress();const x=e.clientX,y=e.clientY;const timer=window.setTimeout(()=>{favoritePress.current=null;recentFavoritePress.current={id,at:Date.now()};toggleFavorite(id);},550);favoritePress.current={id,x,y,timer};},
    onPointerMove:(e:React.PointerEvent)=>{const press=favoritePress.current;if(press&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>10)cancelFavoritePress();},
    onPointerUp:cancelFavoritePress,onPointerCancel:cancelFavoritePress,onPointerLeave:cancelFavoritePress,
    onKeyDown:(e:React.KeyboardEvent)=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();toggleFavorite(id);}},
  });
  useEffect(()=>()=>{if(favoritePress.current)window.clearTimeout(favoritePress.current.timer)},[]);

  const resizeAt=(clientX:number,clientY:number)=>{
    const r=resize.current;if(!r)return;
    const bounds=resizeBounds({x:r.x,y:r.y,width:r.w,height:r.h},r.edge,clientX-r.startX,clientY-r.startY,viewport());
    setWindows(current=>current.map(w=>w.id===r.id&&!w.maximized?{...w,...bounds}:w));
  };
  const onPointerMove=(event:React.PointerEvent)=>{
    if(drag.current){const {id,dx,dy}=drag.current;setWindows(current=>current.map(w=>w.id===id&&!w.maximized?{...w,...fitBounds({...w,x:event.clientX-dx,y:event.clientY-dy},viewport())}:w))}
    if(resize.current)resizeAt(event.clientX,event.clientY);
  };
  useEffect(()=>{
    if(windowMode!==false)return;
    const handle=()=>setWindows(current=>current.map(w=>({...w,...fitBounds(w,viewport())})));
    window.addEventListener('resize',handle);return()=>window.removeEventListener('resize',handle);
  },[windowMode]);
  useEffect(()=>{
    if(windowMode===null)return;
    if(windowMode){
      const focus=()=>window.parent.postMessage({type:'advos:frame-focus'},window.location.origin);
      const follow=(e:MouseEvent)=>{
        if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.defaultPrevented)return;
        const link=(e.target as HTMLElement)?.closest?.('a[href]') as HTMLAnchorElement|null;
        if(!link||link.download||(link.target&&link.target!=='_self'))return;
        const url=new URL(link.href,window.location.href);
        if(url.origin!==window.location.origin)return;
        const target=appForPath(url.pathname),current=appForPath(window.location.pathname);
        if(target&&target.id!==current?.id){e.preventDefault();e.stopPropagation();window.parent.postMessage({type:'advos:open-app',href:url.pathname+url.search+url.hash},window.location.origin);}
      };
      window.addEventListener('pointerdown',focus,true);window.addEventListener('focusin',focus);document.addEventListener('click',follow,true);
      return()=>{window.removeEventListener('pointerdown',focus,true);window.removeEventListener('focusin',focus);document.removeEventListener('click',follow,true)};
    }
    function receive(notice:unknown){
      if(!isDesktopNotice(notice)||seenNotices.current.has(notice.id))return;
      seenNotices.current.add(notice.id);setNotices(current=>addNotice(current,notice));setToast(notice);setUnseen(v=>v+1);
    }
    const event=(e:Event)=>receive((e as CustomEvent).detail);
    const message=(e:MessageEvent)=>{
      if(e.origin!==window.location.origin)return;
      const frame=Array.from(frames.current.entries()).find(([,element])=>element.contentWindow===e.source);
      if(!frame)return;
      if(e.data?.type===NOTICE_EVENT)receive(e.data.notice);
      if(e.data?.type==='advos:frame-focus')focusApp(frame[0]);
      if(frame[0]==='whatsapp'&&e.data?.type==='advos:whatsapp-incoming-refresh')window.dispatchEvent(new Event('advos:whatsapp-incoming-refresh'));
      if(e.data?.type==='advos:open-app'&&typeof e.data.href==='string'){
        const url=new URL(e.data.href,window.location.origin);
        const app=url.origin===window.location.origin?appForPath(url.pathname):null;
        if(app){url.searchParams.delete('advos-window');openApp(app.id,url.pathname+url.search+url.hash);}
      }
    };
    window.addEventListener(NOTICE_EVENT,event);window.addEventListener('message',message);
    return()=>{window.removeEventListener(NOTICE_EVENT,event);window.removeEventListener('message',message)};
  },[windowMode,focusApp,openApp]);
  useEffect(()=>{if(!toast)return;const timer=window.setTimeout(()=>setToast(null),4500);return()=>window.clearTimeout(timer)},[toast]);
  const stopPointer=(event:React.PointerEvent)=>{
    // Registra a posição exata do último movimento antes de encerrar o redimensionamento.
    if(event.type==='pointerup')onPointerMove(event);
    drag.current=null;resize.current=null;
  };
  useEffect(()=>{
    if(windowMode!==false)return;
    const key=(e:KeyboardEvent)=>{
      if(e.altKey&&e.key==='Tab'){e.preventDefault();const open=windows.filter(w=>!w.minimized).sort((a,b)=>b.z-a.z);if(open.length){const i=open.findIndex(w=>w.id===active);focusApp(open[(i+1)%open.length].id)}}
      if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='w'&&active){e.preventDefault();closeApp(active)}
      if(e.key==='Escape'){setLaunchpadOpen(false);setNotificationsOpen(false);setUserMenuOpen(false);hideRevealedDock()}
    };
    window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
  },[windows,active,windowMode,hideRevealedDock]);
  const filteredApps=useMemo(()=>APPS.filter(a=>a.name.toLowerCase().includes(search.toLowerCase())),[search]);

  if(windowMode===null)return null;
  if(windowMode)return <>{children}</>;
  const dockIds=Array.from(new Set([...dock,...windows.map(w=>w.id)])).filter(id=>isAdmin||!ADMIN_APPS.includes(id));
  const running=(id:string)=>windows.some(w=>w.id===id);
  const appIcon=(app:AppDef,size='md')=><span className={'os-app-icon '+(size==='sm'?'os-app-icon-sm':'')} style={{'--app-color':app.color} as React.CSSProperties}><app.icon size={size==='sm'?19:27} strokeWidth={1.8}/></span>;

  return <div className={'advos-os wallpaper-'+wallpaper+(dockHidden?' dock-hidden'+(dockRevealed?' dock-revealed':''):'')} style={wallpaperImage?{backgroundImage:`linear-gradient(rgba(15,23,42,.12),rgba(15,23,42,.12)),url("${wallpaperImage}")`,backgroundSize:'cover',backgroundPosition:'center'}:undefined} onPointerMove={onPointerMove} onPointerUp={stopPointer} onPointerCancel={stopPointer}>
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
        <button className="os-menubar-icon" aria-label="Notificações" onClick={()=>{setNotificationsOpen(v=>!v);setUnseen(0)}}><Bell size={15}/>{unseen+whatsappUnread>0&&<span className="os-notice-dot"/>}</button>
        <span className="os-clock">{clock}</span>
        <button className="os-user-chip" onClick={()=>setUserMenuOpen(v=>!v)}><span className="os-avatar">{userName.slice(0,1).toUpperCase()}</span><span>{userName.split(' ')[0]}</span><ChevronDown size={12}/></button>
      </div>
    </header>

    {mobile&&<main className="os-mobile-home">
      <div className="os-mobile-greeting"><small>{firmName}</small></div>
      <div className="os-mobile-grid">{APPS.filter(a=>isAdmin||!ADMIN_APPS.includes(a.id)).map(app=><button key={app.id} className="os-mobile-app" {...favoriteEvents(app.id)} onClick={()=>{if(!wasLongPress(app.id))openApp(app.id)}}>{appIcon(app)}<span>{app.name}</span></button>)}</div>
    </main>}

    {windows.map(w=>{const app=APPS.find(a=>a.id===w.id);if(!app)return null;const focused=active===w.id;return <section key={w.id} className={'os-window '+(focused?'is-focused':'')+(w.maximized?' is-maximized':'')} style={{left:w.maximized?0:w.x,top:w.maximized?34:w.y,width:w.maximized?'100vw':w.width,height:w.maximized?'calc(100dvh - 116px)':w.height,zIndex:10+windows.filter(other=>other.z<w.z).length,display:w.minimized?'none':'flex'}} onPointerDown={()=>focusApp(w.id)}>
      <div className="os-window-titlebar" onDoubleClick={()=>toggleMaximize(w.id)} onPointerDown={e=>{if((e.target as HTMLElement).closest('button')||w.maximized||mobile)return;e.currentTarget.setPointerCapture(e.pointerId);drag.current={id:w.id,dx:e.clientX-w.x,dy:e.clientY-w.y};focusApp(w.id)}} >
        <div className="os-window-controls"><button className="os-control close" onClick={()=>closeApp(w.id)} aria-label="Fechar"/><button className="os-control minimize" onClick={()=>minimizeApp(w.id)} aria-label="Minimizar"/><button className="os-control maximize" onClick={()=>toggleMaximize(w.id)} aria-label={w.maximized?"Restaurar":"Maximizar"}/></div>
        <div className="os-window-title">{appIcon(app,'sm')}<span>{app.name}</span></div>
        <div />
      </div>
      <iframe ref={element=>{if(element)frames.current.set(w.id,element);else frames.current.delete(w.id)}} title={app.name} src={w.href||app.href+'?advos-window=1'} className="os-window-frame" loading={focused?'eager':'lazy'} onLoad={()=>setLoadedFrames(current=>current.includes(w.id)?current:[...current,w.id])} />
      {!loadedFrames.includes(w.id)&&<div className="os-window-loading"><span className="os-loading-mark">{appIcon(app,'sm')}</span><span>Abrindo {app.name}…</span></div>}
      {!w.maximized&&!mobile&&['n','s','e','w','ne','nw','se','sw'].map(edge=><div key={edge} role="separator" aria-label="Redimensionar janela" className={'os-resize-edge os-resize-'+edge} onPointerDown={e=>{e.preventDefault();e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);resize.current={id:w.id,x:w.x,y:w.y,w:w.width,h:w.height,startX:e.clientX,startY:e.clientY,edge};focusApp(w.id)}}/>)} 
    </section>})}

    {dockHidden&&<button ref={dockEdge} type="button" className="os-dock-edge" aria-label={dockRevealed?'Ocultar Dock':'Mostrar Dock'} aria-controls="advos-dock" aria-expanded={dockRevealed}
      onPointerEnter={event=>{if(event.pointerType==='mouse')revealDock()}}
      onPointerLeave={event=>{if(event.pointerType==='mouse')scheduleDockHide()}}
      onPointerDown={event=>{edgePointerType.current=event.pointerType}}
      onFocus={event=>{if(!edgePointerType.current&&event.currentTarget.matches(':focus-visible'))revealDock()}}
      onBlur={event=>{if(!dockWrap.current?.contains(event.relatedTarget as Node))scheduleDockHide()}}
      onClick={()=>{if(edgePointerType.current==='mouse')revealDock();else if(dockRevealed)hideRevealedDock();else revealDock();edgePointerType.current='';}}>
      <span aria-hidden="true"/>
    </button>}
    {<nav ref={dockWrap} id="advos-dock" className="os-dock-wrap" aria-label="Dock de aplicativos" data-dock-sync={dockStatus}
      onPointerEnter={event=>{if(event.pointerType==='mouse')cancelDockHide()}}
      onPointerLeave={event=>{if(event.pointerType==='mouse')scheduleDockHide()}}
      onFocus={cancelDockHide}
      onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node)&&event.relatedTarget!==dockEdge.current)scheduleDockHide()}}
      onMouseLeave={()=>setDockTooltip(null)}><div className="os-dock"><div className="os-dock-scroll" onScroll={()=>setDockTooltip(null)} onWheel={e=>{if(Math.abs(e.deltaY)>Math.abs(e.deltaX))e.currentTarget.scrollLeft+=e.deltaY}}>
      {dockIds.map(id=>{const app=APPS.find(a=>a.id===id);if(!app)return null;return <button key={id} className={'os-dock-item '+(active===id&&!windows.find(w=>w.id===id)?.minimized?'is-active':'')} aria-label={app.name} {...dockTooltipEvents(app.name)} draggable={dock.includes(id)} onDragStart={e=>{setDockTooltip(null);dockDrag.current=id;e.dataTransfer.setData("text/plain",id);e.dataTransfer.effectAllowed="move"}} onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect="move"}} onDrop={e=>{e.preventDefault();moveDock(dockDrag.current,id);dockDrag.current=""}} onDragEnd={()=>{dockDrag.current="";if(dockHidden&&!dockWrap.current?.matches(':hover'))scheduleDockHide()}} {...favoriteEvents(id)} onClick={()=>{if(!wasLongPress(id)){if(dockHidden)hideRevealedDock();if(running(id)&&active===id)minimizeApp(id);else openApp(id)}}}>{appIcon(app,'sm')}{id==='whatsapp'&&whatsappUnread>0&&<span className="os-dock-badge" aria-label={`${whatsappUnread} mensagens não lidas`}>{whatsappUnread>99?'99+':whatsappUnread}</span>}<i aria-hidden="true" className={running(id)?'is-running':''}/></button>})}
      </div>{dockIds.length>0&&<span className="os-dock-separator"/>}
      <button className="os-dock-item os-dock-launcher" aria-label="Todos os aplicativos" {...dockTooltipEvents("Aplicativos")} onClick={()=>{setDockTooltip(null);if(dockHidden)hideRevealedDock();setLaunchpadOpen(v=>!v)}}>{appIcon({id:'all',name:'Todos',href:'',icon:Grip,color:'#64748b',category:''},'sm')}<i aria-hidden="true"/></button>
    </div>{dockTooltip&&<span className="os-dock-floating-tooltip" role="tooltip" style={{left:dockTooltip.x}}>{dockTooltip.name}</span>}</nav>}



    {launchpadOpen&&<div className="os-launchpad-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setLaunchpadOpen(false)}}><section className="os-launchpad"><div className="os-launchpad-head"><h2>Aplicativos</h2><button onClick={()=>setLaunchpadOpen(false)} aria-label="Fechar"><X size={18}/></button></div><label className="os-app-search"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar aplicativos..."/></label><div className="os-launchpad-grid">{filteredApps.filter(a=>isAdmin||!ADMIN_APPS.includes(a.id)).map(app=><button key={app.id} className="os-app-tile" aria-label={app.name} aria-description={dock.includes(app.id)?'No Dock. Clique direito ou toque prolongado para remover.':'Clique direito ou toque prolongado para adicionar ao Dock.'} {...favoriteEvents(app.id)} onClick={()=>{if(!wasLongPress(app.id))openApp(app.id)}}>{appIcon(app)}<span>{app.name}</span></button>)}</div></section></div>}


    {!toast&&dockStatus==='error'&&<button type="button" className="os-toast" onClick={retryDock}><Bell size={16}/><span>Dock não sincronizado. Tentar novamente.</span></button>}
    {!toast&&dockStatus!=='error'&&!notificationsOpen&&whatsappSound.enabled&&(whatsappSound.status==='blocked'||whatsappSound.status==='error')&&<button type="button" className="os-toast" data-whatsapp-sound-control onClick={whatsappSound.test}><VolumeX size={16}/><span>Som do WhatsApp indisponível. Clique para testar.</span></button>}
    {toast&&<div className={'os-toast '+toast.kind} role={toast.kind==='error'?'alert':'status'}><Bell size={16}/><span>{toast.text}</span><button aria-label="Dispensar" onClick={()=>setToast(null)}><X size={15}/></button></div>}
    {notificationsOpen&&<div className="os-popover os-notifications"><div className="os-popover-head"><b>Notificações</b><button aria-label="Fechar notificações" onClick={()=>setNotificationsOpen(false)}><X size={15}/></button></div><button type="button" className="os-notice-row" data-whatsapp-sound-control aria-pressed={whatsappSound.enabled} onClick={whatsappSound.toggle} title={whatsappSound.enabled?'Silenciar som do WhatsApp':'Ativar som do WhatsApp'}><span className="flex items-center gap-2">{whatsappSound.enabled?<Volume2 size={15}/>:<VolumeX size={15}/>} Som do WhatsApp</span><small>{whatsappSound.enabled?(whatsappSound.connectionError?'Reconectando':whatsappSound.status==='blocked'?'Toque bloqueado':whatsappSound.status==='error'?'Verifique o áudio':'Ativo'):'Silenciado'}</small></button><button type="button" className="os-notice-row" data-whatsapp-sound-control onClick={whatsappSound.test}><span className="flex items-center gap-2"><Volume2 size={15}/> Testar som</span></button>{whatsappUnread>0&&<button className="os-notice-row" onClick={()=>{openApp('whatsapp');setNotificationsOpen(false)}}>{whatsappUnread} mensagens não lidas no WhatsApp</button>}{notices.map(n=><div key={n.id} className={'os-notice-row '+n.kind}>{n.text}<small>{brasiliaClock(new Date(n.at))}</small></div>)}{!notices.length&&!whatsappUnread&&<div className="os-empty-notifications"><Bell size={22}/><span>Nenhuma notificação</span></div>}{notices.length>0&&<button className="os-clear-notices" onClick={()=>{setNotices([]);setUnseen(0)}}>Limpar</button>}</div>}

    {userMenuOpen&&<div className="os-popover os-user-menu"><b>{userName}</b><span>{firmName}</span>{dockStatus==='error'&&<button onClick={retryDock}>Dock não sincronizado · Tentar novamente</button>}<button onClick={()=>{setUserMenuOpen(false);openApp('configuracoes')}}><Settings size={14}/> Configurações</button><div className="os-wallpaper-picker"><small>Papel de parede</small><div><button onClick={()=>{setWallpaper('aurora');setWallpaperImage('')}} aria-label="Aurora" className={wallpaper==='aurora'&&!wallpaperImage?'selected':''}/><button onClick={()=>{setWallpaper('midnight');setWallpaperImage('')}} aria-label="Noturno" className={wallpaper==='midnight'&&!wallpaperImage?'selected':''}/><button onClick={()=>{setWallpaper('sand');setWallpaperImage('')}} aria-label="Areia" className={wallpaper==='sand'&&!wallpaperImage?'selected':''}/></div><label className="os-wallpaper-upload"><span>Escolher imagem…</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>5*1024*1024){alert('Escolha uma imagem de até 5 MB.');e.currentTarget.value='';return;}const reader=new FileReader();reader.onload=()=>{if(typeof reader.result==='string'){const image=new Image();image.onload=()=>{const scale=Math.min(1,1920/image.naturalWidth,1200/image.naturalHeight);const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));const context=canvas.getContext('2d');if(!context){alert('Não foi possível processar a imagem.');return;}context.drawImage(image,0,0,canvas.width,canvas.height);setWallpaperImage(canvas.toDataURL('image/jpeg',.82));setWallpaper('custom')};image.onerror=()=>alert('Não foi possível carregar a imagem selecionada.');image.src=reader.result}};reader.readAsDataURL(file);e.currentTarget.value=''}}/></label></div><LogoutButton/></div>}
    <footer className="os-statusline"><span><span className="os-status-dot"/> ADV-OS Desktop</span><span>{firmName}</span></footer>
  </div>;
}


