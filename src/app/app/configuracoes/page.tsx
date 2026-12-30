import { AppleDateField } from '@/components/AppleDateField';
export const dynamic = 'force-dynamic';
import { PageHeader } from '@/components/PageHeader';
import { getCurrentProfile, isAdminRole } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';

export default async function Configuracoes(){
  const {profile}=await getCurrentProfile();
  const admin=createAdminSupabase();
  const {data:firm}=await admin.from('law_firms').select('*').eq('id',profile.law_firm_id).maybeSingle();
  const {data:sub}=await admin.from('subscriptions').select('*').eq('law_firm_id',profile.law_firm_id).maybeSingle();
  const needsSetup = !firm?.name || !firm?.email || !firm?.phone;
  const canAdmin = isAdminRole(profile.role);

  return <div>
    <PageHeader title="Configurações" subtitle="Atualize os dados do escritório, do seu usuário e do acesso ao sistema." />
    {needsSetup && <section className="card mb-6 border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
      Complete os dados principais do escritório para manter cadastros, documentos e comunicações corretamente identificados.
    </section>}
    <div className="grid gap-6 lg:grid-cols-2">
      {canAdmin && <form action="/api/settings" method="post" className="card p-6">
        <input type="hidden" name="section" value="firm" />
        <h2 className="text-xl font-black">Escritório</h2>
        <div className="mt-5 space-y-4">
          <div><label className="label">Nome do escritório</label><input name="name" defaultValue={firm?.name||''} className="input mt-1" required /></div>
          <div className="grid gap-4 md:grid-cols-2">
            <div><label className="label">CNPJ</label><input name="cnpj" defaultValue={firm?.cnpj||''} className="input mt-1" /></div>
            <div><label className="label">OAB responsável</label><input name="oab_responsible" defaultValue={firm?.oab_responsible||''} className="input mt-1" /></div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div><label className="label">Telefone</label><input name="phone" defaultValue={firm?.phone||''} className="input mt-1" /></div>
            <div><label className="label">E-mail</label><input name="email" defaultValue={firm?.email||''} className="input mt-1" /></div>
          </div>
          <div><label className="label">Endereço</label><input name="address" defaultValue={firm?.address||''} className="input mt-1" /></div>
        </div>
        <button className="btn btn-primary mt-6">Salvar escritório</button>
      </form>}

      <form action="/api/settings" method="post" className="card p-6">
        <input type="hidden" name="section" value="profile" />
        <h2 className="text-xl font-black">Meu usuário</h2>
        <div className="mt-5 space-y-4">
          <div><label className="label">Nome completo</label><input name="full_name" defaultValue={profile.full_name||''} className="input mt-1" required /></div>
          <div className="grid gap-4 md:grid-cols-2">
            <div><label className="label">E-mail</label><input value={profile.email||''} className="input mt-1 bg-slate-50" readOnly /></div>
            <div><label className="label">Celular</label><input name="phone" defaultValue={profile.phone||''} className="input mt-1" /></div>
          </div>
          <div><label className="label">OAB</label><input name="oab_number" defaultValue={profile.oab_number||''} className="input mt-1" /></div>
        </div>
        <button className="btn btn-primary mt-6">Salvar usuário</button>
      </form>

      {canAdmin && <form action="/api/settings" method="post" className="card p-6 lg:col-span-2">
        <input type="hidden" name="section" value="subscription" />
        <h2 className="text-xl font-black">Acesso interno</h2>
        <p className="mt-1 text-sm text-slate-500">Controle interno do período de acesso do escritório.</p>
        <div className="mt-5 grid gap-4 md:grid-cols-4">
          <div><label className="label">Plano</label><input name="plan" defaultValue={sub?.plan||'interno'} className="input mt-1" /></div>
          <div><label className="label">Status</label><select name="status" defaultValue={sub?.status||'ativa'} className="input mt-1"><option value="ativa">Ativa</option><option value="vencida">Vencida</option><option value="suspensa">Suspensa</option></select></div>
          <div><label className="label">Fim do período</label><AppleDateField name="current_period_end" type="date" defaultValue={sub?.current_period_end||''} className="input mt-1" /></div>
          <div><label className="label">Tolerância até</label><AppleDateField name="grace_until" type="date" defaultValue={sub?.grace_until||''} className="input mt-1" /></div>
        </div>
        <button className="btn btn-primary mt-6">Salvar acesso</button>
      </form>}
    </div>
  </div>
}
