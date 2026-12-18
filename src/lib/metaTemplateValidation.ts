// Derive body parameters from the approved template, not from a generic list.
export function bodyParameterKeys(body:string):string[]{
 const keys=Array.from(new Set(Array.from(body.matchAll(/{{\s*([a-zA-Z0-9_]+)\s*}}/g),m=>m[1])));
 if(keys.every(k=>/^\d+$/.test(k))){
  const sorted=keys.sort((a,b)=>Number(a)-Number(b));
  if(sorted.some((k,i)=>Number(k)!==i+1))throw new Error('O modelo Meta possui índices de variáveis inválidos.');
  return sorted;
 }
 if(keys.some(k=>/^\d+$/.test(k)))throw new Error('O modelo mistura variáveis nomeadas e posicionais.');
 return keys;
}
export function validateTemplateParameters(body:string, values:string[]){
 const keys=bodyParameterKeys(body);
 if(keys.length!==values.length)throw new Error(`O modelo Meta exige ${keys.length} parâmetro(s); foram informados ${values.length}. Revise o corpo do modelo.`);
 if(values.some(value=>!value.trim()||value.trim()==='—'||/{{[^}]+}}/.test(value)))throw new Error('Preencha todas as variáveis obrigatórias do modelo Meta.');
 return keys;
}
export function validateApprovedTemplate(template:any,values:string[]){
 if(!template||String(template.status).toUpperCase()!=='APPROVED')throw new Error('Modelo não aprovado ou não encontrado na Meta para este idioma.');
 const components=Array.isArray(template.components)?template.components:[];
 const body=components.find((component:any)=>component.type==='BODY');
 if(!body||typeof body.text!=='string')throw new Error('Corpo do modelo Meta indisponível.');
 const keys=validateTemplateParameters(body.text,values);
 const unsupported=components.some((component:any)=>(component.type==='HEADER'&&(component.format!=='TEXT'||/{{[^}]+}}/.test(component.text||'')))||(component.type==='BUTTONS'&&component.buttons?.some((button:any)=>/{{[^}]+}}/.test(button.url||'')||button.type==='COPY_CODE')));
 if(unsupported)throw new Error('Este modelo exige parâmetros adicionais de cabeçalho ou botão ainda não configurados no ADV-OS.');
 return keys.every(key=>/^\d+$/.test(key))?undefined:keys;
}
