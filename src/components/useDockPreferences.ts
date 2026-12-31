'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultDock, dockStorageKey, normalizeDock } from '@/lib/dockPreferences';

type Status='loading'|'ready'|'saving'|'error';
function readLocal(key:string,isAdmin:boolean):string[]|null {
  try { const raw=localStorage.getItem(key); return raw===null?null:normalizeDock(JSON.parse(raw),isAdmin); } catch { return null; }
}
function writeLocal(key:string,dock:string[]) { try { localStorage.setItem(key,JSON.stringify(dock)); } catch {} }
function clearLegacy() { try { localStorage.removeItem('advos-dock'); } catch {} }

export function useDockPreferences(profileId:string,isAdmin:boolean,enabled:boolean) {
  const [dock,setDock]=useState<string[]>(()=>defaultDock(isAdmin));
  const [status,setStatus]=useState<Status>('loading');
  const actions=useRef<{change:(transform:(value:string[])=>string[])=>void;refresh:()=>void}>({change:()=>{},refresh:()=>{}});

  useEffect(()=>{
    if(!enabled)return;
    let disposed=false, busy=false, loaded=false, pending:string[]|null=null;
    let current=readLocal(dockStorageKey(profileId),isAdmin)??defaultDock(isAdmin);
    const key=dockStorageKey(profileId);
    const show=(value:string[])=>{current=value;if(!disposed)setDock(value);};
    const state=(value:Status)=>{if(!disposed)setStatus(value);};
    const endpoint='/api/desktop/dock';
    const request=async (value?:string[],initialize=false)=>{
      const response=await fetch(value===undefined?endpoint+'?profileId='+encodeURIComponent(profileId):endpoint,{
        cache:'no-store',credentials:'same-origin',
        ...(value===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({profileId,dock:value,initialize}),keepalive:true}),
      });
      if(!response.ok)throw new Error('Dock indisponível');
      const payload=await response.json();
      if(!payload?.ok)throw new Error('Dock indisponível');
      if(payload.dock===null)return null;
      const saved=normalizeDock(payload.dock,isAdmin);
      if(saved===null)throw new Error('Dock inválido');
      return saved;
    };
    show(current);state('loading');

    async function flush(){
      if(disposed||busy||pending===null)return;
      busy=true;state('saving');
      try {
        while(pending!==null&&!disposed){
          const snapshot=pending;
          pending=null;
          try {
            const saved=await request(snapshot);
            if(saved===null)throw new Error('Dock não salvo');
            if(disposed)return;
            writeLocal(key,saved);
            if(pending===null)show(saved);
          } catch(error) {
            if(pending===null)pending=snapshot;
            throw error;
          }
        }
        state('ready');
      } catch { state('error'); }
      finally { busy=false; }
    }

    async function refresh(){
      if(disposed||busy)return;
      if(pending!==null){void flush();return;}
      busy=true;
      try {
        let saved=await request();
        if(disposed)return;
        // The old browser-wide key is only imported once, if no account Dock exists.
        if(saved===null&&!loaded){
          const legacy=readLocal('advos-dock',isAdmin);
          if(legacy!==null){
            saved=await request(legacy,true);
            if(disposed)return;
            if(saved===null)throw new Error('Dock não salvo');
            clearLegacy();
          }
        }
        if(disposed)return;
        loaded=true;
        if(saved!==null){
          if(readLocal('advos-dock',isAdmin)!==null)clearLegacy();
          writeLocal(key,saved);
        }
        // Never assign defaults over a saved/empty server array.
        if(pending===null)show(saved??defaultDock(isAdmin));
        state('ready');
      } catch { state('error'); }
      finally { busy=false;if(pending!==null&&!disposed)void flush(); }
    }

    actions.current={
      change(transform){
        if(!loaded||disposed)return;
        const next=normalizeDock(transform(current),isAdmin);
        if(next===null||next.join('|')===current.join('|'))return;
        show(next);pending=next;
        if(!busy)void flush();
      },
      refresh(){void refresh();},
    };
    void refresh();
    const focus=()=>void refresh();
    const visible=()=>{if(document.visibilityState==='visible')void refresh();};
    const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void refresh();},30000);
    window.addEventListener('focus',focus);
    window.addEventListener('online',focus);
    document.addEventListener('visibilitychange',visible);
    return()=>{
      disposed=true;
      window.clearInterval(timer);
      window.removeEventListener('focus',focus);
      window.removeEventListener('online',focus);
      document.removeEventListener('visibilitychange',visible);
      actions.current={change:()=>{},refresh:()=>{}};
    };
  },[profileId,isAdmin,enabled]);

  const changeDock=useCallback((transform:(value:string[])=>string[])=>actions.current.change(transform),[]);
  const retry=useCallback(()=>actions.current.refresh(),[]);
  return {dock,changeDock,status,retry};
}
