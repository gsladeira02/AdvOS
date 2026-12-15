import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { parseContractSignedOn } from '@/lib/clientContractSignatureDate';
export const runtime = 'nodejs';
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limits:Record<string,number>={name:180,nationality:80,doc:24,client_type:40,phone:40,whatsapp:40,email:180,address:500,city:120,state:2,postal_code:12,naturalidade:120,civil_status:120,profession:160,rg:40,rg_uf:60,notes:5000};
function redirect(req:Request,id:string,ok:boolean){const url=new URL('/app/clientes/'+encodeURIComponent(id),req.url);url.searchParams.set(ok?'cadastro':'cadastro_erro',ok?'salvo':'1');return NextResponse.redirect(url,303);}
export async function POST(req:Request){
 const {profile}=await getCurrentProfile();const form=await req.formData();const id=String(form.get('client_id')||'').trim();
 if(!uuidPattern.test(id))return NextResponse.json({error:'Cliente inválido.'},{status:400});
 const update:Record<string,any>={};
 for(const [key,max] of Object.entries(limits)){const raw=form.get(key);if(raw instanceof File)return redirect(req,id,false);const value=String(raw||'').trim();if(value.length>max)return redirect(req,id,false);update[key]=value||null;}
 if(!update.name)return redirect(req,id,false);
 if(update.state&&!/^[a-z]{2}$/i.test(update.state))return redirect(req,id,false);
 if(update.state)update.state=update.state.toUpperCase();
 if(update.postal_code)update.postal_code=update.postal_code.replace(/\D/g,'').slice(0,8);
 if(update.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(update.email))return redirect(req,id,false);
 try{update.contract_signed_on=parseContractSignedOn(form.get('contract_signed_on'));}catch{return redirect(req,id,false);}
 const rawAmount=String(form.get('contract_total_amount')||'').trim().replace(',','.');const rawCount=String(form.get('contract_installment_count')||'').trim();
 const amount=rawAmount?Number(rawAmount):null;const count=rawCount?Number(rawCount):null;
 if((amount!==null&&(!Number.isFinite(amount)||amount<0||amount>9999999999.99||Math.round(amount*100)!==amount*100))||(count!==null&&(!Number.isInteger(count)||count<0||count>120)))return redirect(req,id,false);
 update.contract_total_amount=amount;update.contract_installment_count=count;update.service_id=String(form.get('service_id')||'').trim()||null;update.updated_at=new Date().toISOString();
 const db=createAdminSupabase();const {data,error}=await db.from('clients').update(update).eq('id',id).eq('law_firm_id',profile.law_firm_id).select('id').maybeSingle();
 if(error){console.error('Erro ao atualizar cadastro completo do cliente:',error.code);return redirect(req,id,false);}
 if(!data)return NextResponse.json({error:'Cliente não encontrado.'},{status:404});return redirect(req,id,true);
}
