import {createHash} from 'node:crypto';
import {createAdminSupabase} from '@/lib/supabase/admin';
import {getWhatsAppConfig} from '@/lib/whatsappApi';
import {enforceRateLimit,SecurityError} from '@/lib/security';
import {metaCategory,metaMapping,templateIdentity} from '@/lib/metaTemplateSyncRules';

export async function fetchMetaTemplates(config:{baseUrl:string,wabaId:string,token:string},fetcher=fetch){
  const rows:any[]=[],seen=new Set<string>();let cursor='';
  for(let page=0;page<100;page++){
    const query=new URLSearchParams({fields:'id,name,language,status,category,components',limit:'100'});
    if(cursor)query.set('after',cursor);
    const response=await fetcher(config.baseUrl+'/'+config.wabaId+'/message_templates?'+query,{headers:{Authorization:'Bearer '+config.token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!Array.isArray(result.data))throw new Error('Não foi possível consultar os modelos da Meta. Confira a permissão whatsapp_business_management.');
    for(const row of result.data){
      if(typeof row.name!=='string'||typeof row.language!=='string'||typeof row.status!=='string')throw new Error('A Meta retornou modelos incompletos.');
      const key=templateIdentity(row.name,row.language);if(!seen.has(key)){seen.add(key);rows.push(row);}
    }
    if(!result.paging?.next)return rows;
    const next=String(result.paging?.cursors?.after||'');if(!next||cursor===next)throw new Error('Paginação incompleta na Meta.');cursor=next;
  }
  throw new Error('Consulta de modelos excedeu o limite seguro.');
}
export async function syncMetaTemplates(firm:string,manual=false){
  const admin=createAdminSupabase(),config=await getWhatsAppConfig(firm);
  if(!config.enabled||!config.wabaId||!config.token){if(manual)throw new Error('Configure WhatsApp Business Account ID e Access Token em Integrações.');return {skipped:true,imported:0,updated:0,review:0};}
  try{if(!manual)await enforceRateLimit(admin,'firm:'+firm+':meta-template-auto',1,300);await enforceRateLimit(admin,'firm:'+firm+':meta-template-sync',1,60);}catch(e){if(e instanceof SecurityError&&e.status===429)return {skipped:true,imported:0,updated:0,review:0};throw e;}
  const remote=await fetchMetaTemplates(config);
  const {data,error}=await admin.from('message_templates').select('*').eq('law_firm_id',firm);
  if(error)throw new Error('Não foi possível carregar os modelos locais.');
  const local=data||[],remoteKeys=new Set(remote.map(row=>templateIdentity(row.name,row.language)));
  let imported=0,updated=0,review=0;
  for(const official of remote){
    const key=templateIdentity(official.name,official.language);
    const linked=local.filter(row=>templateIdentity(row.meta_template_name||'',row.meta_template_language||'pt_BR')===key);
    // Preserve existing IDs, shortcuts, custom labels and automation references.
    // Pending models are listed with an unavailable status; they become usable on approval.
    const candidates=linked.length?linked:local.filter(row=>!row.meta_template_name&&row.slug===official.name&&(row.meta_template_language||'pt_BR')===official.language);
    if(candidates.length){
      for(const row of candidates){
        const mapped=metaMapping(official,row.meta_template_name?row:undefined);
        const patch:any={};
        if(row.meta_template_name!==official.name){patch.meta_template_name=official.name;patch.meta_template_language=official.language;}
        if(mapped.ready&&mapped.body!==row.body)patch.body=mapped.body;
        if(row.meta_sync_status!==official.status)patch.meta_sync_status=official.status;
        if(row.meta_sync_ready!==mapped.ready)patch.meta_sync_ready=mapped.ready;
        if(!mapped.ready)review++;
        if(Object.keys(patch).length){const {error}=await admin.from('message_templates').update({...patch,updated_at:new Date().toISOString()}).eq('law_firm_id',firm).eq('id',row.id).eq('updated_at',row.updated_at);if(error)throw new Error('Não foi possível atualizar um modelo.');updated++;}
      }
      continue;
    }
    const mapped=metaMapping(official),base='meta_'+official.name+'_'+official.language.toLowerCase(),slug=base.length<=250?base:base.slice(0,225)+'_'+createHash('sha256').update(base).digest('hex').slice(0,20);
    const desiredShortcut='/'+official.name,shortcut=local.some(row=>row.shortcut===desiredShortcut)?'/'+slug:desiredShortcut;
    if(!mapped.body)continue;
    // Deterministic slug + unique law_firm_id/slug prevents concurrent duplicate imports.
    const {error}=await admin.from('message_templates').upsert({law_firm_id:firm,name:official.name.replace(/_/g,' '),slug,shortcut,category:metaCategory(official.name),body:mapped.body,active:true,meta_template_name:official.name,meta_template_language:official.language,meta_sync_status:official.status,meta_sync_ready:mapped.ready},{onConflict:'law_firm_id,slug',ignoreDuplicates:true});
    if(error)throw new Error('Não foi possível importar um modelo Meta.');imported++;if(!mapped.ready)review++;
  }
  // Only disable a missing linked model after a complete, successful catalog read.
  for(const row of local)if(row.meta_template_name&&row.meta_sync_status!=='DELETED'&&!remoteKeys.has(templateIdentity(row.meta_template_name,row.meta_template_language||'pt_BR'))){
    const {error}=await admin.from('message_templates').update({meta_sync_status:'DELETED',updated_at:new Date().toISOString()}).eq('law_firm_id',firm).eq('id',row.id).eq('updated_at',row.updated_at);if(error)throw new Error('Não foi possível atualizar um modelo removido.');updated++;
  }
  return {skipped:false,imported,updated,review};
}
