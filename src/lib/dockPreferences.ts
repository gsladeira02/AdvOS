// Keep these IDs stable: they are persisted for each signed-in profile.
export const DOCK_APP_IDS = [
  'dashboard','clientes','cobrancas','whatsapp','agenda','relatorios','asaas','configuracoes',
  'servicos','processos','execucoes','prazos','tarefas','atividades','assinaturas','documentos',
  'crm','integracoes','modelos','usuarios','seguranca','auditoria',
] as const;
export const ADMIN_DOCK_APPS = ['asaas','integracoes','usuarios','seguranca','auditoria'];
export const DEFAULT_DOCK = DOCK_APP_IDS.slice(0,18);

export function allowedDockApps(isAdmin:boolean):string[] {
  return DOCK_APP_IDS.filter(id => isAdmin || !ADMIN_DOCK_APPS.includes(id));
}

export function normalizeDock(value:unknown, isAdmin:boolean):string[] | null {
  if (!Array.isArray(value) || value.length > DOCK_APP_IDS.length || value.some(id => typeof id !== 'string')) return null;
  const allowed=allowedDockApps(isAdmin);
  return Array.from(new Set(value.filter((id):id is string => allowed.includes(id))));
}

export function defaultDock(isAdmin:boolean):string[] {
  return normalizeDock(DEFAULT_DOCK,isAdmin)!;
}

export function dockStorageKey(profileId:string):string {
  return 'advos-dock:v2:'+profileId;
}
