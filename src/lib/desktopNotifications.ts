export type DesktopNotice={ id:string; text:string; kind:'success'|'error'; at:number };
export const NOTICE_EVENT='advos:desktop-notice';
export function addNotice(current:DesktopNotice[],notice:DesktopNotice):DesktopNotice[]{
  return current.some(n=>n.id===notice.id)?current:[notice,...current].slice(0,50);
}
export function isDesktopNotice(value:unknown):value is DesktopNotice{
  if(!value||typeof value!=='object')return false;
  const n=value as DesktopNotice;
  return typeof n.id==='string'&&n.id.length>0&&n.id.length<512&&typeof n.text==='string'&&n.text.length>0&&n.text.length<500&&['success','error'].includes(n.kind)&&Number.isFinite(n.at);
}
export function notifyWhatsAppSent(result:any, name?:string|null){
  if(!result?.ok||result.apiSent!==true||result.replayed)return;
  const id=String(result.externalId||result.payload?.messages?.[0]?.id||'');
  if(!id.startsWith('wamid.')||result.localOnly||result.message?.status==='failed'||result.payload?.messages?.[0]?.message_status==='held_for_quality_assessment')return;
  publish({id:'whatsapp:'+id,text:'Mensagem enviada para '+(name?.trim()||'cliente'),kind:'success',at:Date.now()});
}
export function notifyWhatsAppError(text:string){
  publish({id:'error:'+Date.now()+':'+Math.random().toString(36).slice(2),text:'Falha no envio: '+text.slice(0,450),kind:'error',at:Date.now()});
}
function publish(notice:DesktopNotice){
  if(typeof window==='undefined')return;
  if(window.parent!==window)window.parent.postMessage({type:NOTICE_EVENT,notice},window.location.origin);
  else window.dispatchEvent(new CustomEvent(NOTICE_EVENT,{detail:notice}));
}

