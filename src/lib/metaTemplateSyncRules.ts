import {bodyParameterKeys} from './metaTemplateValidation';
import {chargeTemplateOrders} from './messageTemplates';
const validVariables=new Set(['cliente','primeiro_nome','usuario','usuario_nome_completo','servico','parcela','valor','vencimento','data_pagamento','data_agendamento','horario_agendamento','modalidade','documento','prazo_assinatura','link_asaas','link_assinatura','linha_link_asaas','escritorio','telefone_escritorio']);
export function templateIdentity(name:string,language:string){return name+'\u0000'+language;}
export function metaMapping(remote:any,local?:{body:string}){
  const components=Array.isArray(remote.components)?remote.components:[];
  const body=components.find((c:any)=>c.type==='BODY')?.text;
  if(typeof body!=='string'||!body.trim())return {body:'',ready:false};
  let keys:string[];try{keys=bodyParameterKeys(body);}catch{return {body,ready:false};}
  const unsupported=components.some((c:any)=>(c.type==='HEADER'&&(c.format!=='TEXT'||/{{[^}]+}}/.test(c.text||'')))||(c.type==='BUTTONS'&&c.buttons?.some((b:any)=>/{{[^}]+}}/.test(b.url||'')||b.type==='COPY_CODE')));
  if(unsupported)return {body,ready:false};
  if(keys.length===0)return {body,ready:true};
  let previous:string[]=[];try{previous=local?bodyParameterKeys(local.body):[];}catch{}
  if(!keys.every(k=>/^\d+$/.test(k))){
    if(keys.every(k=>validVariables.has(k)))return {body,ready:true};
    if(previous.length===keys.length&&previous.every(k=>validVariables.has(k)))return {body:body.replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g,(_m,k)=>'{{'+previous[keys.indexOf(k)]+'}}'),ready:true};
    return {body,ready:false};
  }
  const known=chargeTemplateOrders[remote.name];
  const mapping=known?.length===keys.length?known:previous.length===keys.length&&previous.every(k=>validVariables.has(k))?previous:[];
  if(!mapping.length)return {body,ready:false};
  return {body:body.replace(/{{\s*(\d+)\s*}}/g,(_m,n)=>'{{'+mapping[Number(n)-1]+'}}'),ready:true};
}
export function metaCategory(name:string){
  if(/cobranc|pagamento|parcela|venciment|financeir/.test(name))return 'cobranca';
  if(/assinatura/.test(name))return 'assinatura';if(/contrato/.test(name))return 'contrato';if(/document/.test(name))return 'documentos';return 'geral';
}
