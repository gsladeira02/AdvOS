'use client';
import { AppleDateField } from '@/components/AppleDateField';
type Client = Record<string, any>;
type Service = { id: string; name: string; active?: boolean };
function Field({label,name,value,type='text',maxLength,required=false,placeholder=''}:{label:string;name:string;value:any;type?:string;maxLength?:number;required?:boolean;placeholder?:string}) {
  return <label className="block text-xs font-semibold text-slate-600">{label}{type === 'date' ? <AppleDateField className="input compact-input mt-1 w-full" name={name} defaultValue={value ?? ''} required={required}/> : <input className="input compact-input mt-1 w-full" name={name} type={type} defaultValue={value ?? ''} maxLength={maxLength} required={required} placeholder={placeholder}/>}</label>;
}
export function ClientFullEditor({client,services}:{client:Client;services:Service[]}) {
 return <section className="card mb-6 p-5">
  <div className="mb-4"><h2 className="text-xl font-black">Editar cadastro completo</h2><p className="mt-1 text-xs text-slate-500">Atualize identificação, contatos, endereço e contrato em um único lugar.</p></div>
  <form action="/api/clients/update" method="post" className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
   <input type="hidden" name="client_id" value={client.id}/>
   <div className="md:col-span-2 xl:col-span-3"><h3 className="border-b border-[#eee8df] pb-2 text-sm font-black">Identificação</h3></div>
   <Field label="Nome completo / Razão social" name="name" value={client.name} maxLength={180} required/>
   <Field label="Nacionalidade" name="nationality" value={client.nationality || "brasileiro(a)"} maxLength={80} required/>
   <Field label="CPF / CNPJ" name="doc" value={client.doc} maxLength={24}/>
   <label className="block text-xs font-semibold text-slate-600">Tipo de pessoa<select className="input compact-input mt-1 w-full" name="client_type" defaultValue={client.client_type || 'pessoa física'}><option value="pessoa física">Pessoa física</option><option value="pessoa jurídica">Pessoa jurídica</option></select></label>
   <Field label="RG" name="rg" value={client.rg} maxLength={40}/>
   <Field label="Órgão emissor / UF do RG" name="rg_uf" value={client.rg_uf} maxLength={60} placeholder="SSP/ES"/>
   <Field label="Naturalidade (cidade/UF)" name="naturalidade" value={client.naturalidade} maxLength={120}/>
   <Field label="Estado civil" name="civil_status" value={client.civil_status} maxLength={120}/>
   <Field label="Profissão" name="profession" value={client.profession} maxLength={160}/>
   <div className="md:col-span-2 xl:col-span-3 mt-2"><h3 className="border-b border-[#eee8df] pb-2 text-sm font-black">Contato e endereço</h3></div>
   <Field label="Telefone" name="phone" value={client.phone} maxLength={40}/>
   <Field label="WhatsApp" name="whatsapp" value={client.whatsapp} maxLength={40}/>
   <Field label="E-mail" name="email" value={client.email} type="email" maxLength={180}/>
   <label className="block text-xs font-semibold text-slate-600 md:col-span-2 xl:col-span-3">Endereço (logradouro, número, complemento e bairro)<textarea className="input compact-input mt-1 min-h-20 w-full" name="address" maxLength={500} defaultValue={client.address || ''}/></label>
   <Field label="Cidade" name="city" value={client.city} maxLength={120}/>
   <Field label="Estado (UF)" name="state" value={client.state} maxLength={2} placeholder="ES"/>
   <Field label="CEP" name="postal_code" value={client.postal_code} maxLength={12}/>
   <div className="md:col-span-2 xl:col-span-3 mt-2"><h3 className="border-b border-[#eee8df] pb-2 text-sm font-black">Contrato e serviço</h3></div>
   <label className="block text-xs font-semibold text-slate-600">Serviço prestado<select className="input compact-input mt-1 w-full" name="service_id" defaultValue={client.service_id || ''}><option value="">Sem serviço definido</option>{services.map(s=><option key={s.id} value={s.id}>{s.name}{s.active===false?' (inativo)':''}</option>)}</select></label>
   <Field label="Data de assinatura" name="contract_signed_on" value={client.contract_signed_on} type="date"/>
   <Field label="Valor total do contrato (R$)" name="contract_total_amount" value={client.contract_total_amount} type="number"/>
   <Field label="Quantidade de parcelas" name="contract_installment_count" value={client.contract_installment_count} type="number"/>
   <label className="block text-xs font-semibold text-slate-600 md:col-span-2 xl:col-span-3">Observações<textarea className="input compact-input mt-1 min-h-20 w-full" name="notes" maxLength={5000} defaultValue={client.notes || ''}/></label>
   <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#eee8df] pt-3 md:col-span-2 xl:col-span-3"><p className="text-[11px] text-slate-500">Salvar o cadastro não altera cobranças, parcelas pagas ou documentos já gerados.</p><button type="submit" className="btn btn-primary">Salvar cadastro completo</button></div>
  </form>
 </section>;
}
