import { NextResponse } from 'next/server';
import { getCurrentProfile, isAdminRole } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { normalizeDock } from '@/lib/dockPreferences';
import { readJsonBody, SecurityError } from '@/lib/security';

export const dynamic='force-dynamic';
export const fetchCache='force-no-store';
const table='desktop_dock_preferences';

function json(body:unknown,status=200) {
  return NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store, max-age=0'}});
}

export async function GET(req:Request) {
  const {profile}=await getCurrentProfile();
  if(new URL(req.url).searchParams.get('profileId')!==String(profile.id))return json({ok:false},403);
  const admin=createAdminSupabase();
  const {data,error}=await admin.from(table).select('favorites').eq('profile_id',profile.id).maybeSingle();
  if(error)return json({ok:false,error:'Não foi possível carregar o Dock.'},503);
  return json({ok:true,dock:data?normalizeDock(data.favorites,isAdminRole(profile.role)):null});
}

export async function POST(req:Request) {
  const {profile}=await getCurrentProfile();
  try {
    const body=await readJsonBody(req,4096);
    if(body?.profileId!==String(profile.id))return json({ok:false},403);
    const dock=normalizeDock(body?.dock,isAdminRole(profile.role));
    if(!dock)return json({ok:false,error:'Configuração inválida.'},400);
    const admin=createAdminSupabase();
    // A legacy browser can seed a new profile, but must never replace an existing saved Dock.
    const {error}=await admin.from(table).upsert(
      {profile_id:profile.id,favorites:dock,updated_at:new Date().toISOString()},
      {onConflict:'profile_id',ignoreDuplicates:body.initialize===true}
    );
    if(error)return json({ok:false,error:'Não foi possível salvar o Dock.'},503);
    const {data,error:readError}=await admin.from(table).select('favorites').eq('profile_id',profile.id).single();
    if(readError)return json({ok:false,error:'Não foi possível confirmar o Dock salvo.'},503);
    return json({ok:true,dock:normalizeDock(data.favorites,isAdminRole(profile.role))});
  } catch(error) {
    return json({ok:false,error:'Não foi possível salvar o Dock.'},error instanceof SecurityError?error.status:500);
  }
}
