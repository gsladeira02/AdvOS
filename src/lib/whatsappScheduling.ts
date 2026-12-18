// Shared pure rules: the authoritative window starts at a real inbound Meta timestamp.
export const SCHEDULE_STATES: Record<string,string> = {
  queued:'Agendada',dispatching:'Em processamento',accepted:'Aceita pela Meta',
  sent:'Enviada',delivered:'Entregue',read:'Visualizada',failed:'Falhou',
  uncertain:'Envio não confirmado',cancelled:'Cancelada',
};
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function inCustomerCareWindow(timestamp:unknown, now=Date.now()){
  if(typeof timestamp!=='string'&&typeof timestamp!=='number')return false;
  const ms=Number(timestamp)*1000;
  return Number.isFinite(ms)&&ms>0&&ms<=now&&now-ms<24*60*60*1000;
}
export function parseScheduleDate(value:unknown,now=Date.now()){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))throw new Error('Data e horário inválidos.');
  const ms=Date.parse(value);
  if(!Number.isFinite(ms)||ms<=now+15000||ms>now+365*86400000)throw new Error('Defina um horário futuro em até um ano.');
  return new Date(ms).toISOString();
}
export function validateScheduledText(value:unknown){
  const text=typeof value==='string'?value.trim():'';
  if(!text||text.length>4096||/{{[^}]+}}/.test(text))throw new Error('Informe uma mensagem de até 4.096 caracteres, sem variáveis em aberto.');
  return text;
}
export function schedulerConfigured(){
  return process.env.WHATSAPP_SCHEDULER_ENABLED==='true'&&(process.env.WHATSAPP_SCHEDULER_SECRET||'').length>=32;
}
export function heartbeatIsFresh(value:unknown,now=Date.now()){
  const time=typeof value==='string'?Date.parse(value):NaN;
  return Number.isFinite(time)&&time<=now&&now-time<5*60000;
}
