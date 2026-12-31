import { getCurrentProfile, isAdminRole } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { SessionSecurityGuard } from '@/components/SessionSecurityGuard';
import { AppShellClient } from '@/components/AppShellClient';

export async function AppShell({ children }: { children: React.ReactNode }) {
  const { session, profile } = await getCurrentProfile();
  const adminClient = createAdminSupabase();
  const { data: profileWithFirm } = await adminClient
    .from('profiles')
    .select('*, law_firms(name)')
    .eq('id', profile.id)
    .maybeSingle();

  const firmName = profileWithFirm?.law_firms?.name || 'AdvOS interno';
  const userName = profile.full_name || session.user.email || 'Usuário';
  const isAdmin = isAdminRole(profile.role);

  return (
    <>
      <SessionSecurityGuard />
      <AppShellClient key={String(profile.id)} profileId={String(profile.id)} userName={userName} firmName={firmName} isAdmin={isAdmin}>
        {children}
      </AppShellClient>
    </>
  );
}
