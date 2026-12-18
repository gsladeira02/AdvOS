'use client';
import { useEffect } from 'react';
import { createBrowserSupabase } from '@/lib/supabase/browser';

export function SessionSecurityGuard() {
  useEffect(() => {
    // One guard for the desktop; each same-origin app window shares its auth cookies.
    if(window.parent!==window)return;
    const supabase=createBrowserSupabase();
    // Session renewal and expiry are governed by Supabase. Local wall-clock
    // timers must not invalidate a valid persisted session on browser resume.
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event)=>{
      if(event==='SIGNED_OUT'&&sessionStorage.getItem('advos-explicit-signout')!=='1')window.location.replace('/login');
    });
    return()=>subscription.unsubscribe();
  },[]);
  return null;
}
