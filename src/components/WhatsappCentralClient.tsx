'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Bell, BellOff, Check, CheckCheck, CheckSquare, Download, Filter, MessageCircle, RefreshCw, Search, Settings2, UserCheck, Users, X } from 'lucide-react';
import { WhatsappThread, type WhatsappTemplateOption } from '@/components/WhatsappThread';
import { createBrowserSupabase } from '@/lib/supabase/browser';
import { WhatsappSettingsCenter } from '@/components/WhatsappSettingsCenter';
import { ClientAvatar } from '@/components/ClientAvatar';
import { templateAvailable } from '@/lib/metaTemplateAvailability';
import { notifyWhatsAppSent } from '@/lib/desktopNotifications';

function titleFor(conversation: any) {
  return conversation?.clients?.name || conversation?.lead?.name || conversation?.lead_name || conversation?.phone || 'Conversa';
}

function initials(name: string) {
  return String(name || '?')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

function shortTime(value?: string) {
  if (!value) return 'Sem mensagens';
  try {
    return new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
  } catch {
    return '';
  }
}

function conversationListTime(value?: string) {
  if (!value) return '';
  try {
    const date = new Date(value);
    const now = new Date();
    const zone = 'America/Sao_Paulo';
    const dayKey = (d:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
    const dateKey=dayKey(date),todayKey=dayKey(now);
    const diffDays=Math.round((Date.parse(todayKey)-Date.parse(dateKey))/86400000);
    if (diffDays === 0) return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit',timeZone:zone });
    if (diffDays === 1) return 'Ontem';
    if (diffDays > 1 && diffDays < 7) {
      const weekday = date.toLocaleDateString('pt-BR', { weekday: 'short',timeZone:zone }).replace('.', '');
      return weekday.charAt(0).toUpperCase() + weekday.slice(1);
    }
    return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: dateKey.slice(0,4) === todayKey.slice(0,4) ? undefined : '2-digit',timeZone:zone });
  } catch {
    return '';
  }
}

function messagePreview(item: any) {
  const type = String(item?.last_message_type || 'text').toLowerCase();
  const rawBody = String(item?.last_message_body || '').trim();
  const fileName = String(item?.last_message_file_name || '').trim();

  if (type === 'image') {
    const caption = rawBody && !/^\[?imagem (recebida|enviada)?\]?$/i.test(rawBody) && rawBody.toLowerCase() !== 'imagem' ? rawBody : '';
    return caption ? `📷 ${caption}` : '📷 Foto';
  }
  if (type === 'audio') return '🎤 Áudio';
  if (type === 'video') {
    const caption = rawBody && !/^\[?vídeo (recebido|enviado)?\]?$/i.test(rawBody) ? rawBody : '';
    return caption ? `🎥 ${caption}` : '🎥 Vídeo';
  }
  if (type === 'document') return `📄 ${fileName || rawBody || 'Documento'}`;
  if (type === 'sticker') return '🖼️ Figurinha';
  if (type === 'reaction') return rawBody ? `Reação ${rawBody}` : 'Reação';
  if (type === 'location') return `📍 ${rawBody || 'Localização'}`;
  if (type === 'poll') return `📊 ${rawBody || 'Enquete'}`;
  if (type === 'event') return `📅 ${rawBody || 'Evento'}`;
  if (type === 'call_permission') return '📞 Solicitação de chamada';
  if (type === 'call_cta') return '📞 Ligar no WhatsApp';
  if (type === 'interactive' || type === 'button') return rawBody || 'Mensagem interativa';
  if (type === 'template') return rawBody || 'Mensagem de modelo';
  return rawBody || 'Mensagem';
}

function normalizeSearch(value: string) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function matchesSearch(item: any, query: string) {
  const term = normalizeSearch(query);
  if (!term) return true;
  const tags = Array.isArray(item?.tags) ? item.tags.join(' ') : '';
  const lead = item?.lead || {};
  const haystack = normalizeSearch(`${titleFor(item)} ${item?.phone || ''} ${item?.clients?.phone || ''} ${item?.clients?.whatsapp || ''} ${item?.last_message_body || ''} ${tags} ${lead?.stage || ''} ${lead?.service_interest || ''} ${lead?.source || ''} ${lead?.source_platform || ''} ${lead?.campaign_id || ''} ${lead?.campaign_name || ''} ${lead?.adgroup_id || ''} ${lead?.adgroup_name || ''} ${lead?.ad_id || ''} ${lead?.ad_name || ''} ${lead?.referral_headline || ''} ${lead?.utm_campaign || ''} ${lead?.utm_term || ''} ${item?.assigned_user?.full_name || ''}`);
  return haystack.includes(term);
}

function leadStageLabel(value: string | null | undefined, stages: any[] = []) {
  const stage = (stages || []).find((item: any) => String(item?.stage_key) === String(value || ''));
  return stage?.name || String(value || 'Novo').replace(/_/g, ' ');
}

type WhatsappTab = 'conversas' | 'leads' | 'contatos';
type WhatsappDepartment = 'atendimento' | 'financeiro_juridico';
type WhatsappWorkspaceView = 'atendimento' | 'financeiro_juridico' | 'encerrados' | 'configuracoes';

function dedupeById(items: any[]) {
  const seen = new Set<string>();
  return (items || []).filter((item) => {
    const key = String(item?.id || item?.conversation_id || item?.client_id || item?.phone || '');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function WhatsappCentralClient({
  initialConversations,
  initialMessages,
  initialSelectedId,
  initialContacts = [],
  initialDraft = '',
  templates = [],
  initialTags = [],
  initialLeadStages = [],
  initialPreferences = {},
  initialAutoReplies = [],
  initialLeadTracking = null,
  initialView = 'atendimento',
  initialTab = '',
  initialSettingsSection = 'tags',
  canConfigure = false,
  teamUsers = [],
  currentUserId = '',
  currentUserName = '',
}: {
  initialConversations: any[];
  initialMessages: any[];
  initialSelectedId: string;
  initialContacts?: any[];
  initialDraft?: string;
  templates?: WhatsappTemplateOption[];
  initialTags?: any[];
  initialLeadStages?: any[];
  initialPreferences?: any;
  initialAutoReplies?: any[];
  initialLeadTracking?: any;
  initialView?: WhatsappWorkspaceView;
  initialTab?: WhatsappTab | '';
  initialSettingsSection?: string;
  canConfigure?: boolean;
  teamUsers?: any[];
  currentUserId?: string;
  currentUserName?: string;
}) {
  const [conversations, setConversations] = useState(dedupeById(initialConversations || []));
  const [contacts, setContacts] = useState(dedupeById(initialContacts || []));
  const [messages, setMessages] = useState(initialMessages || []);
  const [selectedId, setSelectedId] = useState(initialSelectedId || '');
  const [query, setQuery] = useState('');
  const [personalFlags,setPersonalFlags]=useState<Record<string,boolean>>({});
  const [personalAvailable,setPersonalAvailable]=useState(false);
  const [personalFilter,setPersonalFilter]=useState<'all'|'favorite'|'archived'>('all');
  const [conversationMenu,setConversationMenu]=useState<any>(null);
  const [batchMode,setBatchMode]=useState(false);
  const [batchIds,setBatchIds]=useState<Set<string>>(()=>new Set());
  const [batchBusy,setBatchBusy]=useState(false);
  function toggleBatch(id:string){
    setBatchIds(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else if(next.size<30)next.add(id);return next;});
  }
  async function runBatch(action:string){
    if(batchBusy||!batchIds.size)return;
    setBatchBusy(true);setError(null);
    const failures:string[]=[];
    if((action==='mark_read'||action==='mark_unread')&&batchIds.has(selectedIdRef.current))closeConversation();
    for(const id of Array.from(batchIds)){
      try{
        const mark=action==='mark_read'||action==='mark_unread';
        const preference=action==='archive'||action==='unarchive'?'archived':action==='mute'||action==='unmute'?'muted':'pinned';
        const value=['archive','mute','pin'].includes(action);
        const response=await fetch(mark?'/api/whatsapp/conversations/manage':'/api/whatsapp/preferences',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(mark?{conversationId:id,action}:{kind:'conversation',id,preference,value})});
        const result=await response.json();if(!response.ok||!result.ok)throw new Error(result.error||'Falha.');
        if(mark)setConversations(current=>current.map(row=>row.id===id?{...row,unread_count:result.unreadCount}:row));
        else setPersonalFlags(current=>({...current,['conversation:'+id+':'+preference]:value}));
      }catch{failures.push(id);}
    }
    setBatchIds(new Set(failures));setBatchMode(Boolean(failures.length));setBatchBusy(false);
    if(failures.length)setError(failures.length+' conversa(s) não foram atualizadas. Revise e tente novamente.');
    void load(selectedIdRef.current,true);
  }
  const conversationLongPressRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const conversationLongPressConsumed=useRef(false);
  function personalTarget(item:any){return item?.virtual?{kind:'contact',id:String(item.client_id||item.id).replace(/^client:/,'')}:{kind:'conversation',id:String(item.id)};}
  function personalKey(item:any,preference:string){const target=personalTarget(item);return target.kind+':'+target.id+':'+preference;}
  async function updatePersonalFlag(item:any,preference:string){
    const key=personalKey(item,preference),value=!personalFlags[key];
    try {
      const response=await fetch('/api/whatsapp/preferences',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...personalTarget(item),preference,value})});
      const result=await response.json();
      if(!response.ok||!result.ok)throw new Error(result.error||'Não foi possível salvar.');
      setPersonalFlags(current=>({...current,[key]:value}));
    }catch(error:any){setError(error.message||'Não foi possível salvar.');}
    setConversationMenu(null);
  }
  useEffect(()=>{
    let cancelled=false;
    fetch('/api/whatsapp/preferences',{cache:'no-store'}).then(async response=>{
      const result=await response.json();if(cancelled||!response.ok||!result.ok)return;
      const flags:Record<string,boolean>={};for(const item of result.flags||[])flags[item.target_kind+':'+item.target_id+':'+item.preference]=item.value==='true';
      setPersonalFlags(flags);setPersonalAvailable(true);
    }).catch(()=>{});
    return()=>{cancelled=true;if(conversationLongPressRef.current)clearTimeout(conversationLongPressRef.current);};
  },[currentUserId]);

  useEffect(()=>{
    let stopped=false,busy=false;
    async function delayedConfirmations(){
      if(stopped||busy||document.visibilityState==='hidden')return;
      busy=true;
      try{
        const response=await fetch('/api/whatsapp/confirmed-notices',{method:'POST',cache:'no-store'});
        const result=await response.json();if(!stopped&&response.ok&&result.ok)for(const notice of result.notices||[])notifyWhatsAppSent({ok:true,apiSent:true,externalId:notice.externalId},notice.name);
      }catch{}finally{busy=false;}
    }
    void delayedConfirmations();const timer=window.setInterval(delayedConfirmations,20000);
    return()=>{stopped=true;window.clearInterval(timer);};
  },[currentUserId]);

  const [searchMessages, setSearchMessages] = useState(false);
  const [messageHits,setMessageHits]=useState<any[]>([]);
  const [messageHitCursor,setMessageHitCursor]=useState<string|null>(null);
  const [messageHitLoading,setMessageHitLoading]=useState(false);
  const [messageHitError,setMessageHitError]=useState('');
  const [initialThreadSearch,setInitialThreadSearch]=useState('');
  const [waitingFilter,setWaitingFilter]=useState<'all'|'office'|'customer'>('all');
  const globalSearchRef=useRef('');globalSearchRef.current=searchMessages?query.trim():'';

  const [filterOpen, setFilterOpen] = useState(false);
  const [assigneeFilter, setAssigneeFilter] = useState<'all' | 'mine' | 'unassigned' | string>('all');
  const [tagFilter, setTagFilter] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [contactTypeFilter, setContactTypeFilter] = useState<'all' | 'leads' | 'clients' | 'unregistered'>('all');
  const [readStatusFilter, setReadStatusFilter] = useState<'all' | 'read' | 'unread'>('all');
  const [workspaceView, setWorkspaceView] = useState<WhatsappWorkspaceView>(initialView || 'atendimento');
  const [tagCatalog, setTagCatalog] = useState<any[]>(initialTags || []);
  const [leadStages, setLeadStages] = useState<any[]>(initialLeadStages || []);
  const [preferences, setPreferences] = useState<any>(initialPreferences || {});
  const [autoReplies, setAutoReplies] = useState<any[]>(initialAutoReplies || []);
  const [leadTracking, setLeadTracking] = useState<any>(initialLeadTracking || null);
  const [templateOptions, setTemplateOptions] = useState<WhatsappTemplateOption[]>(templates || []);
  useEffect(()=>{
    let stopped=false,busy=false;
    async function sync(){
      if(stopped||busy||document.visibilityState==='hidden')return;
      busy=true;
      try{const response=await fetch('/api/message-templates/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',cache:'no-store'});const result=await response.json();if(!stopped&&response.ok&&result.ok&&Array.isArray(result.templates))setTemplateOptions(current=>JSON.stringify(current)===JSON.stringify(result.templates)?current:result.templates);}catch{}finally{busy=false;}
    }
    void sync();const timer=window.setInterval(sync,300000);
    return()=>{stopped=true;window.clearInterval(timer);};
  },[currentUserId]);
  const initialSelected = [...(initialConversations || []), ...(initialContacts || [])].find((item: any) => item?.id === initialSelectedId);
  const [activeDepartment, setActiveDepartment] = useState<WhatsappDepartment>(() => {
    if (initialView === 'financeiro_juridico') return 'financeiro_juridico';
    if (initialView === 'atendimento') return 'atendimento';
    return initialSelected?.department === 'financeiro_juridico' ? 'financeiro_juridico' : 'atendimento';
  });
  const [activeTab, setActiveTab] = useState<WhatsappTab>(() => {
    if (initialTab === 'leads' || initialTab === 'contatos' || initialTab === 'conversas') return initialTab;
    if (initialSelected?.contact || initialSelected?.virtual) return 'contatos';
    if (initialSelected?.lead && !initialSelected?.client_id) return 'leads';
    return 'conversas';
  });
  const [draft, setDraft] = useState(initialDraft || '');
  const [loading, setLoading] = useState(false);
  const [mobileListOpen, setMobileListOpen] = useState(!initialSelectedId);
  const [lastUpdate, setLastUpdate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'live' | 'fallback'>('connecting');
  const supabase = useMemo(() => createBrowserSupabase(), []);
  const selectedIdRef = useRef(initialSelectedId || '');
  const queryRef = useRef('');
  const loadingRef = useRef(false);
  const refreshQueuedRef = useRef(false);
  const personalFlagsRef=useRef(personalFlags);personalFlagsRef.current=personalFlags;
  const unreadSnapshotRef = useRef<Map<string, number>>(new Map());
  const unreadSnapshotReadyRef = useRef(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState<'selected' | 'all'>('selected');
  const [exportFormat, setExportFormat] = useState<'json' | 'csv'>('json');
  const [selectedExportIds, setSelectedExportIds] = useState<Set<string>>(() => new Set());
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  useEffect(()=>{setBatchMode(false);setBatchIds(new Set());},[workspaceView,activeTab,searchMessages,query]);
  const [notificationPermission, setNotificationPermission] = useState<'default' | 'granted' | 'denied'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'denied';
    return Notification.permission;
  });

  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  useEffect(() => { queryRef.current = query; }, [query]);

  useEffect(()=>{
    const term=searchMessages?query.trim():'';
    setMessageHits([]);setMessageHitCursor(null);setMessageHitError('');setMessageHitLoading(false);
    if(term.length<2)return;
    const controller=new AbortController();setMessageHitLoading(true);
    const timer=window.setTimeout(async()=>{
      try {
        const response=await fetch('/api/whatsapp/search?'+new URLSearchParams({q:term}),{cache:'no-store',signal:controller.signal});
        const result=await response.json();
        if(!response.ok||!result.ok)throw new Error(result.error||'Falha na pesquisa.');
        if(!controller.signal.aborted&&globalSearchRef.current===term){setMessageHits(result.matches||[]);setMessageHitCursor(result.nextCursor||null);}
      }catch(error:any){if(!controller.signal.aborted)setMessageHitError(error.message||'Falha na pesquisa.');}
      finally{if(!controller.signal.aborted)setMessageHitLoading(false);}
    },300);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[query,searchMessages]);
  async function moreMessageHits(){
    const term=globalSearchRef.current;
    if(!messageHitCursor||messageHitLoading)return;
    setMessageHitLoading(true);
    try {
      const response=await fetch('/api/whatsapp/search?'+new URLSearchParams({q:term,before:messageHitCursor}),{cache:'no-store'});
      const result=await response.json();
      if(!response.ok||!result.ok)throw new Error(result.error||'Falha na pesquisa.');
      if(globalSearchRef.current===term){setMessageHits(current=>[...current,...(result.matches||[]).filter((row:any)=>!current.some(item=>item.id===row.id))]);setMessageHitCursor(result.nextCursor||null);}
    }catch(error:any){if(globalSearchRef.current===term)setMessageHitError(error.message||'Falha na pesquisa.');}
    finally{if(globalSearchRef.current===term)setMessageHitLoading(false);}
  }

  const allTargets = useMemo(() => dedupeById([...(conversations || [])]), [conversations]);

 const selected = useMemo(() => {
  if (!selectedId) return null;

  return (
    allTargets.find(
      (item: any) =>
        item.id === selectedId ||
        item.conversation_id === selectedId
    ) ||
    contacts.find(
      (item: any) =>
        item.id === selectedId ||
        item.conversation_id === selectedId
    ) ||
    null
  );
}, [allTargets, contacts, selectedId]);

  useEffect(() => {
    if (!selected || selected?.virtual || selected?.contact) return;
    const selectedDepartment: WhatsappDepartment = selected?.department === 'financeiro_juridico' ? 'financeiro_juridico' : 'atendimento';

    // O setor da conversa e a caixa de entrada que o usuário está visualizando são
    // estados diferentes. Ao transferir uma conversa, não mudamos automaticamente
    // de caixa: a conversa pode continuar aberta, mas a lista permanece na origem.
    if (selected?.closed_at && workspaceView !== 'encerrados') {
      setWorkspaceView('encerrados');
      setActiveTab('conversas');
      window.history.replaceState(null, '', `/app/whatsapp?view=encerrados&conversa=${encodeURIComponent(String(selected?.id || selectedIdRef.current))}`);
    } else if (workspaceView === 'encerrados' && !selected?.closed_at) {
      setActiveDepartment(selectedDepartment);
      setWorkspaceView(selectedDepartment);
      window.history.replaceState(null, '', `/app/whatsapp?view=${selectedDepartment}&conversa=${encodeURIComponent(String(selected?.id || selectedIdRef.current))}`);
    }
  }, [selected, workspaceView]);

  useEffect(() => {
    if ((workspaceView === 'financeiro_juridico' || workspaceView === 'encerrados') && activeTab !== 'conversas') {
      setActiveTab('conversas');
      return;
    }
    if (selected?.client_id && !selected?.lead && activeTab === 'leads') setActiveTab('conversas');
  }, [workspaceView, activeTab, selected?.client_id, selected?.lead]);

  const activeConversations = useMemo(() => {
    return (conversations || []).filter((conversation: any) => !conversation?.closed_at);
  }, [conversations]);

  const closedConversations = useMemo(() => {
    return (conversations || [])
      .filter((conversation: any) => Boolean(conversation?.closed_at))
      .slice()
      .sort((a: any, b: any) => new Date(b?.closed_at || 0).getTime() - new Date(a?.closed_at || 0).getTime());
  }, [conversations]);

  const departmentConversations = useMemo(() => {
    if (workspaceView === 'encerrados') return closedConversations;
    return activeConversations.filter((conversation: any) => (conversation?.department || 'atendimento') === activeDepartment);
  }, [activeConversations, closedConversations, activeDepartment, workspaceView]);

  const activeTeamUsers = useMemo(() => (teamUsers || []).filter((user: any) => user?.status === 'ativo' && user?.auth_user_id), [teamUsers]);

  const matchesOperationalFilters = useCallback((conversation: any) => {
    if (assigneeFilter === 'mine' && String(conversation?.assigned_to || '') !== String(currentUserId || '')) return false;
    if (assigneeFilter === 'unassigned' && conversation?.assigned_to) return false;
    if (assigneeFilter !== 'all' && assigneeFilter !== 'mine' && assigneeFilter !== 'unassigned' && String(conversation?.assigned_to || '') !== String(assigneeFilter)) return false;
    if (tagFilter && !(Array.isArray(conversation?.tag_ids) && conversation.tag_ids.map(String).includes(String(tagFilter)))) return false;
    const leadFiltersVisible = activeTab === 'leads' || (activeTab === 'conversas' && contactTypeFilter === 'leads');
    if (leadFiltersVisible && stageFilter && String(conversation?.lead?.stage || '') !== String(stageFilter)) return false;
    if (leadFiltersVisible && sourceFilter && String(conversation?.lead?.source_platform || '') !== String(sourceFilter)) return false;
    if (activeTab === 'conversas' && contactTypeFilter !== 'all') {
      const stageConfig = (leadStages || []).find((stage: any) => String(stage?.stage_key) === String(conversation?.lead?.stage || ''));
      const isOpenLead = Boolean(conversation?.lead) && String(stageConfig?.outcome || 'open') !== 'won';
      const isClient = Boolean(conversation?.client_id || conversation?.clients?.id);
      if (contactTypeFilter === 'leads' && !isOpenLead) return false;
      if (contactTypeFilter === 'clients' && !isClient) return false;
      if (contactTypeFilter === 'unregistered' && (isOpenLead || isClient)) return false;
    }
    if(personalAvailable){
      const archived=Boolean(personalFlags[personalKey(conversation,'archived')]);
      if(personalFilter==='archived'?!archived:archived)return false;
      if(personalFilter==='favorite'&&!personalFlags[personalKey(conversation,'favorite')])return false;
    }
    if(waitingFilter==='office' &&conversation?.last_message_direction!=='inbound')return false;
    if(waitingFilter==='customer'&&(conversation?.last_message_direction!=='outbound'||conversation?.last_message_status==='failed'))return false;
    const unreadCount = Number(conversation?.unread_count || 0);
    if (readStatusFilter === 'unread' && unreadCount <= 0) return false;
    if (readStatusFilter === 'read' && unreadCount > 0) return false;
    return true;
  }, [assigneeFilter, currentUserId, tagFilter, stageFilter, sourceFilter, contactTypeFilter, activeTab, leadStages, readStatusFilter, waitingFilter, personalFlags, personalFilter, personalAvailable]);

  const filteredConversations = useMemo(() => {
    return departmentConversations.filter((conversation: any) => matchesSearch(conversation, query) && matchesOperationalFilters(conversation)).sort((a:any,b:any)=>Number(Boolean(personalFlags[personalKey(b,'pinned')]))-Number(Boolean(personalFlags[personalKey(a,'pinned')])));
  }, [departmentConversations, query, matchesOperationalFilters, personalFlags]);

  const filteredLeads = useMemo(() => {
    const outcomeByStage = new Map((leadStages || []).map((stage: any) => [String(stage.stage_key), String(stage.outcome || 'open')]));
    return departmentConversations.filter((conversation: any) => conversation?.lead && outcomeByStage.get(String(conversation?.lead?.stage || '')) !== 'won' && matchesSearch(conversation, query) && matchesOperationalFilters(conversation));
  }, [departmentConversations, query, leadStages, matchesOperationalFilters]);

  const filteredContacts = useMemo(() => {
    if (activeDepartment !== 'atendimento') return [];
    return (contacts || []).filter((contact: any) => matchesSearch(contact, query));
  }, [contacts, query, activeDepartment]);

  const conversationCount = departmentConversations.length;
  const leadCount = filteredLeads.length;
  const contactCount = workspaceView === 'atendimento' ? contacts.length : 0;
  const closedCount = closedConversations.length;
  const atendimentoUnread = activeConversations.filter((item: any) => (item?.department || 'atendimento') === 'atendimento').reduce((sum: number, item: any) => sum + Number(item?.unread_count || 0), 0);
  const financeiroUnread = activeConversations.filter((item: any) => item?.department === 'financeiro_juridico').reduce((sum: number, item: any) => sum + Number(item?.unread_count || 0), 0);
  const isSearching = Boolean(query.trim());
  const leadSingular = String(preferences?.lead_label_singular || 'Lead');
  const leadPlural = String(preferences?.lead_label_plural || 'Leads');
  const leadFiltersVisible = activeTab === 'leads' || (activeTab === 'conversas' && contactTypeFilter === 'leads');
  const activeFilterCount = (assigneeFilter !== 'all' ? 1 : 0) + (tagFilter ? 1 : 0) + (leadFiltersVisible && stageFilter ? 1 : 0) + (leadFiltersVisible && sourceFilter ? 1 : 0) + (activeTab === 'conversas' && contactTypeFilter !== 'all' ? 1 : 0) + (readStatusFilter !== 'all' ? 1 : 0)+(waitingFilter!=='all'?1:0)+(personalFilter!=='all'?1:0);

  function clearOperationalFilters() {
    setAssigneeFilter('all');
    setTagFilter('');
    setStageFilter('');
    setSourceFilter('');
    setContactTypeFilter('all');
    setReadStatusFilter('all');setWaitingFilter('all');setPersonalFilter('all');
  }

  function toggleExportConversation(id: string) {
    setSelectedExportIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function selectAllExportable() {
    setSelectedExportIds(new Set(filteredConversations.map((item: any) => String(item?.id || '')).filter(Boolean)));
  }

  async function runConversationExport() {
    if (exportScope === 'selected' && selectedExportIds.size === 0) { setExportError('Selecione ao menos uma conversa.'); return; }
    setExporting(true); setExportError(null);
    try {
      const response = await fetch('/api/whatsapp/conversations/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: exportScope, format: exportFormat, conversationIds: Array.from(selectedExportIds) }) });
      if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result?.error || 'Não foi possível exportar as conversas.'); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = `advos-whatsapp-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.${exportFormat}`; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      setExportOpen(false); setSelectedExportIds(new Set());
    } catch (error: any) { setExportError(error?.message || 'Não foi possível exportar as conversas.'); } finally { setExporting(false); }
  }

  async function enableBrowserNotifications() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotificationPermission('denied');
      return;
    }
    const permission = await Notification.requestPermission();
    setNotificationPermission(permission);

  }

  const load = useCallback(async (targetId?: string, silent = true, searchTerm?: string) => {
    if (loadingRef.current) {
      // Eventos do Realtime podem chegar enquanto a API ainda está respondendo.
      // Em vez de perder o evento, fazemos mais uma leitura assim que a atual terminar.
      refreshQueuedRef.current = true;
      return;
    }

    const effectiveTargetId = typeof targetId === 'string' ? targetId : selectedIdRef.current;
    const effectiveSearch = typeof searchTerm === 'string' ? searchTerm : queryRef.current;
    if (!silent) setLoading(true);
    loadingRef.current = true;

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 10000);

    try {
      const params = new URLSearchParams();
      if (effectiveTargetId) params.set('conversationId', effectiveTargetId);
      params.set('_', String(Date.now()));

      const response = await fetch(`/api/whatsapp/conversations?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result?.ok) throw new Error(result?.error || 'Erro ao carregar mensagens.');

      const nextConversations = dedupeById(result.conversations || []);
      const nextContacts = dedupeById(result.contacts || []);
      const selectionUnchanged = selectedIdRef.current === effectiveTargetId;
      const nextSelectedId = selectionUnchanged ? (result.selectedId || effectiveTargetId || '') : selectedIdRef.current;

      setConversations(nextConversations);
      setContacts(nextContacts);

      const nextUnread = new Map<string, number>();
      nextConversations.forEach((item: any) => nextUnread.set(String(item.id), Number(item?.unread_count || 0)));
      if (unreadSnapshotReadyRef.current && notificationPermission === 'granted' && document.hidden) {
        for (const item of nextConversations) {
          const id = String(item?.id || '');
          const before = unreadSnapshotRef.current.get(id) || 0;
          const after = Number(item?.unread_count || 0);
          if (id && after > before && id !== selectedIdRef.current && !personalFlagsRef.current[personalKey(item,'muted')] && item?.last_message_direction === 'inbound') {
            const title = titleFor(item);
            const department = item?.department === 'financeiro_juridico' ? 'Financeiro/Jurídico' : 'Atendimento';
            try { new Notification(`${department} · ${title}`, { body: messagePreview(item), tag: `advos-whatsapp-${id}`, silent: true }); } catch {}
          }
        }
      }
      unreadSnapshotRef.current = nextUnread;
      unreadSnapshotReadyRef.current = true;

      // Uma resposta antiga não pode reabrir uma conversa que o usuário fechou
      // com Esc ou substituir uma conversa selecionada depois da requisição.
      if (selectionUnchanged) {
        setMessages((result.messages || []).filter((message: any) => {
          if (!nextSelectedId) return false;
          if (!message?.conversation_id) return true;
          return String(message.conversation_id) === String(nextSelectedId);
        }));
      }

      // Se um contato virtual acabou de receber/enviar a primeira mensagem,
      // a API devolve o ID da conversa real e a interface migra automaticamente.
      if (selectionUnchanged && nextSelectedId && nextSelectedId !== selectedIdRef.current) {
        selectedIdRef.current = nextSelectedId;
        setSelectedId(nextSelectedId);
        setActiveTab('conversas');
        window.history.replaceState(null, '', `/app/whatsapp?conversa=${encodeURIComponent(nextSelectedId)}`);
      }

      setLastUpdate(result.fetchedAt || new Date().toISOString());
      setError(null);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'Não foi possível atualizar as conversas.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      loadingRef.current = false;
      if (!silent) setLoading(false);

      if (refreshQueuedRef.current) {
        refreshQueuedRef.current = false;
        window.setTimeout(() => {
          window.dispatchEvent(new Event('advos:whatsapp-refresh'));
        }, 60);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    const refreshFromRealtime = () => {
      void load(selectedIdRef.current, true, queryRef.current);
    };

    const connectRealtime = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!active) return;

        // Depois do hardening, as tabelas do WhatsApp usam RLS para authenticated.
        // O Realtime precisa receber explicitamente o JWT antes de avaliar essas policies.
        if (session?.access_token) {
          await supabase.realtime.setAuth(session.access_token);
        } else {
          setRealtimeStatus('fallback');
        }

        channel = supabase
          .channel('advos-whatsapp-live')
          .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_conversations' }, refreshFromRealtime)
           .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_messages' }, payload => {
            if (payload.eventType === 'INSERT' && payload.new?.direction === 'inbound') {
              if (window.parent !== window) window.parent.postMessage({ type: 'advos:whatsapp-incoming-refresh' }, window.location.origin);
              else window.dispatchEvent(new Event('advos:whatsapp-incoming-refresh'));
            }
            refreshFromRealtime();
          })
          .subscribe((status) => {
            if (!active) return;
            if (status === 'SUBSCRIBED') {
              setRealtimeStatus('live');
              refreshFromRealtime();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              // O polling abaixo continua mantendo a tela atualizada mesmo se o WebSocket cair.
              setRealtimeStatus('fallback');
            }
          });
      } catch {
        if (active) setRealtimeStatus('fallback');
      }
    };

    void connectRealtime();

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (session?.access_token) {
        void supabase.realtime.setAuth(session.access_token);
      }
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
      if (channel) void supabase.removeChannel(channel);
    };
  }, [supabase, load]);

  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const schedule = (delay: number) => {
      if (cancelled) return;
      if (timerId) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => { void poll(); }, delay);
    };

    const poll = async () => {
      if (cancelled) return;
      await load(selectedIdRef.current, true, queryRef.current);
      // Realtime é o caminho rápido; polling é a rede de segurança.
      // Em primeiro plano, no máximo ~2 s para refletir uma mensagem recebida.
      schedule(document.hidden ? 8000 : 2000);
    };

    const refreshNow = () => {
      if (timerId) window.clearTimeout(timerId);
      void poll();
    };

    void poll();
    window.addEventListener('focus', refreshNow);
    window.addEventListener('advos:whatsapp-refresh', refreshNow);
    document.addEventListener('visibilitychange', refreshNow);

    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
      window.removeEventListener('focus', refreshNow);
      window.removeEventListener('advos:whatsapp-refresh', refreshNow);
      document.removeEventListener('visibilitychange', refreshNow);
    };
  }, [load]);

  useEffect(() => {
    const id = window.setTimeout(() => load(selectedIdRef.current, true, query), 250);
    return () => window.clearTimeout(id);
  }, [query, load]);

  const closeConversation = useCallback(() => {
    selectedIdRef.current = '';
    setSelectedId('');
    setMessages([]);
    setDraft('');
    setMobileListOpen(true);
    const view = workspaceView === 'encerrados' ? 'encerrados' : activeDepartment;
    window.history.replaceState(null, '', `/app/whatsapp?view=${view}`);
  }, [activeDepartment, workspaceView]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !selectedIdRef.current) return;
      event.preventDefault();
      closeConversation();
    };

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [closeConversation]);

  async function markConversationRead(item:any){
    const unread=Number(item.unread_count||0)>0;
    if(selectedIdRef.current===String(item.id))closeConversation();
    try{
      const response=await fetch('/api/whatsapp/conversations/manage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({conversationId:item.id,action:unread?'mark_read':'mark_unread'})});
      const result=await response.json();if(!response.ok||!result.ok)throw new Error(result.error||'Não foi possível atualizar.');
      setConversations(current=>current.map(row=>row.id===item.id?{...row,unread_count:result.unreadCount}:row));
      void load(selectedIdRef.current,true);
    }catch(error:any){setError(error.message||'Não foi possível atualizar.');}
    setConversationMenu(null);
  }
  function selectConversation(item: any, kind?: WhatsappTab, threadSearch = '') {
    const id = String(item?.id || '');
    if (!id) return;
    selectedIdRef.current = id;
    setSelectedId(id);setInitialThreadSearch(threadSearch);
    if(threadSearch&&!allTargets.some(target=>target.id===id))setConversations(current=>dedupeById([item,...current]));
    const nextDepartment: WhatsappDepartment = item?.contact || item?.virtual ? 'atendimento' : item?.department === 'financeiro_juridico' ? 'financeiro_juridico' : 'atendimento';
    const nextWorkspace: WhatsappWorkspaceView = item?.closed_at ? 'encerrados' : nextDepartment;
    setActiveDepartment(nextDepartment);
    setWorkspaceView(nextWorkspace);
    if (item?.contact || item?.virtual) setActiveTab('contatos');
    else setActiveTab(item?.closed_at ? 'conversas' : (kind || (item?.lead && !item?.client_id ? 'leads' : 'conversas')));
    window.history.replaceState(null, '', `/app/whatsapp?view=${nextWorkspace}&conversa=${encodeURIComponent(id)}`);
    setDraft('');
    setMobileListOpen(false);
    setMessages([]);
    load(id, false, queryRef.current);
  }

  function switchDepartment(department: WhatsappDepartment) {
    selectedIdRef.current = '';
    setSelectedId('');
    setMessages([]);
    setDraft('');
    setMobileListOpen(true);
    setActiveDepartment(department);
    setWorkspaceView(department);
    setActiveTab('conversas');
    setQuery('');
    window.history.replaceState(null, '', `/app/whatsapp?view=${department}`);
  }

  function switchWorkspace(view: WhatsappWorkspaceView) {
    if (view === 'atendimento' || view === 'financeiro_juridico') {
      switchDepartment(view);
      return;
    }
    selectedIdRef.current = '';
    setSelectedId('');
    setMessages([]);
    setDraft('');
    setMobileListOpen(true);
    setWorkspaceView(view);
    setQuery('');
    window.history.replaceState(null, '', `/app/whatsapp?view=${view}`);
  }

  function handleThreadSent(nextConversationId?: string) {
    const target = nextConversationId || selected?.id || selectedId;
    if (target && target !== selectedIdRef.current) {
      selectedIdRef.current = target;
      setSelectedId(target);
      setActiveTab('conversas');
      window.history.replaceState(null, '', `/app/whatsapp?view=${workspaceView === 'encerrados' ? 'encerrados' : activeDepartment}&conversa=${encodeURIComponent(target)}`);
    }
    load(target, false, queryRef.current);
  }

  function handleConversationChanged(change?: any) {
    if (change?.closed) {
      setWorkspaceView('encerrados');
      setActiveTab('conversas');
      setQuery('');
      window.history.replaceState(null, '', `/app/whatsapp?view=encerrados&conversa=${encodeURIComponent(selectedIdRef.current)}`);
    } else if (change?.reopened) {
      const department: WhatsappDepartment = change?.department === 'financeiro_juridico' ? 'financeiro_juridico' : 'atendimento';
      setActiveDepartment(department);
      setWorkspaceView(department);
      setActiveTab('conversas');
      setQuery('');
      window.history.replaceState(null, '', `/app/whatsapp?view=${department}&conversa=${encodeURIComponent(selectedIdRef.current)}`);
    }
    void load(selectedIdRef.current, false, queryRef.current);
  }

  function renderListItem(item: any, kind: WhatsappTab) {
    const active = selected?.id === item.id || selected?.conversation_id === item.id;
    const title = titleFor(item);
    const isContact = kind === 'contatos' || item.contact || item.virtual;
    const isLead = kind === 'leads' || Boolean(!item?.client_id && item?.lead);
    const itemTags = Array.isArray(item?.tags) ? item.tags.filter(Boolean).slice(0, 2) : [];
    return (
      <button
        type="button"
        key={`${kind}-${item.id}`}
        onClick={() => {if(conversationLongPressConsumed.current){conversationLongPressConsumed.current=false;return;}if(batchMode){if(!batchBusy&&!item.virtual&&!isContact)toggleBatch(String(item.id));return;}selectConversation(item,kind);}}
        aria-pressed={batchMode?batchIds.has(String(item.id)):undefined}
        onContextMenu={event=>{if(personalAvailable){event.preventDefault();setConversationMenu(item);}}}
        onTouchStart={()=>{if(!personalAvailable)return;conversationLongPressConsumed.current=false;conversationLongPressRef.current=setTimeout(()=>{conversationLongPressConsumed.current=true;setConversationMenu(item);},520);}}
        onTouchEnd={()=>{if(conversationLongPressRef.current)clearTimeout(conversationLongPressRef.current);}}
        onTouchMove={()=>{if(conversationLongPressRef.current)clearTimeout(conversationLongPressRef.current);}}
        onTouchCancel={()=>{if(conversationLongPressRef.current)clearTimeout(conversationLongPressRef.current);}}
        className={`whatsapp-list-item flex w-full items-center gap-2 border-b border-[#eef1ef] px-2.5 py-2 text-left transition hover:bg-[#f5f6f6] ${(batchMode?batchIds.has(String(item.id)):active) ? 'bg-[#e7f3ef]' : 'bg-white'}`}
      >
        {batchMode&&!isContact&&<span aria-hidden="true" className={'grid h-4 w-4 shrink-0 place-items-center rounded border '+(batchIds.has(String(item.id))?'border-[#075e54] bg-[#075e54] text-white':'border-slate-300 bg-white')}>{batchIds.has(String(item.id))&&<Check size={12}/>}</span>}
        {item?.client_id || item?.clients?.id ? (
          <ClientAvatar
            clientId={item?.client_id || item?.clients?.id}
            name={title}
            avatarPath={item?.clients?.avatar_path}
            avatarUpdatedAt={item?.clients?.avatar_updated_at}
            className="h-9 w-9"
            fallbackClassName={isContact ? 'bg-[#25D366] text-white' : 'bg-[#075e54] text-white'}
          />
        ) : (
          <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-[10px] font-black text-white ${isLead ? 'bg-[#d97706]' : 'bg-[#075e54]'}`}>
            {initials(title)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          {isContact ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <b className="truncate text-[11px] text-slate-950">{title}{personalFlags[personalKey(item,'favorite')]?' ★':''}</b>
                <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[8px] font-black uppercase text-emerald-700">contato</span>
              </div>
              <p className="mt-0.5 truncate text-[10px] font-bold text-slate-500">{item.phone}</p>

            </>
          ) : (
            <>
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1">
                  <b className="min-w-0 flex-1 truncate text-[11px] text-slate-950">{title}</b>
                  {personalFlags[personalKey(item,'pinned')]&&<span title="Conversa fixada">📌</span>}{personalFlags[personalKey(item,'favorite')]&&<span title="Favorita">★</span>}{personalFlags[personalKey(item,'muted')]&&<BellOff size={11} className="shrink-0 text-slate-400"/>}
                  {item?.closed_at && <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[7px] font-black uppercase text-slate-600">{item?.closed_from_department === 'financeiro_juridico' ? 'Jur./Fin.' : 'Atendimento'}</span>}
                  {isLead && !item?.closed_at && <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[7px] font-black uppercase text-amber-700">{leadStageLabel(item?.lead?.stage, leadStages)}</span>}
                  {isLead && item?.lead?.source_platform === 'meta' && <span className="shrink-0 rounded-full bg-blue-50 px-1.5 py-0.5 text-[7px] font-black uppercase text-blue-700">Meta Ads</span>}
                  {isLead && item?.lead?.source_platform === 'google' && <span className="shrink-0 rounded-full bg-red-50 px-1.5 py-0.5 text-[7px] font-black uppercase text-red-700">Google Ads</span>}
                </div>
                <span className={`shrink-0 text-[9px] font-bold ${Number(item.unread_count || 0) > 0 ? 'text-[#1fa855]' : 'text-slate-400'}`}>
                  {conversationListTime(item.closed_at || item.last_message_at)}
                </span>
              </div>
              <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                <div className={`flex min-w-0 flex-1 items-center gap-1 ${Number(item.unread_count || 0) > 0 ? 'font-bold text-slate-700' : 'text-slate-500'}`}>
                  {item.last_message_direction === 'outbound' && (
                    item.last_message_status === 'read' || item.last_message_status === 'delivered'
                      ? <CheckCheck size={12} className={`shrink-0 ${item.last_message_status === 'read' ? 'text-sky-500' : 'text-slate-400'}`} aria-hidden="true" />
                      : <Check size={12} className="shrink-0 text-slate-400" aria-hidden="true" />
                  )}
                  <p className="min-w-0 flex-1 truncate text-[10px]" title={messagePreview(item)}>{messagePreview(item)}</p>
                </div>
                {Number(item.unread_count || 0) > 0 && (
                  <span className="grid min-h-4 min-w-4 shrink-0 place-items-center rounded-full bg-[#25D366] px-1 text-[8px] font-black leading-none text-white">
                    {Number(item.unread_count) > 99 ? '99+' : item.unread_count}
                  </span>
                )}
              </div>
              <div className="whatsapp-list-meta mt-1 flex min-w-0 items-center gap-1 text-[8px] font-bold text-slate-400">
                <UserCheck size={9} className="shrink-0" />
                <span className={`truncate ${item?.assigned_user?.full_name ? 'text-slate-500' : 'text-amber-600'}`}>{item?.assigned_user?.full_name ? (item.assigned_to&&String(item.assigned_to)!==currentUserId?'Responsável: ':'')+item.assigned_user.full_name : 'Sem responsável'}</span>
              </div>
              {isLead && item?.lead?.qualified_automatically && (
                <div className="whatsapp-list-meta mt-1 flex min-w-0 items-center gap-1 text-[8px] font-black text-emerald-700">
                  <span className="shrink-0">Qualificado {Number(item?.lead?.qualification_score || 0)}/100</span>
                  {item?.lead?.service_interest && <span className="truncate font-bold text-slate-500">· {item.lead.service_interest}</span>}
                </div>
              )}
              {itemTags.length > 0 && (
                <div className="whatsapp-list-meta mt-1 flex min-w-0 gap-1 overflow-hidden">
                  {itemTags.map((tag: string) => <span key={tag} className="max-w-[88px] truncate rounded-full bg-slate-100 px-1.5 py-0.5 text-[7px] font-bold text-slate-600">#{tag}</span>)}
                  {Array.isArray(item?.tags) && item.tags.length > itemTags.length && <span className="text-[7px] font-bold text-slate-400">+{item.tags.length - itemTags.length}</span>}
                </div>
              )}
            </>
          )}
        </div>
      </button>
    );
  }

  function renderList() {
    if(searchMessages) {
      if(query.trim().length<2)return <p className="p-3 text-xs text-slate-500">Digite pelo menos 2 caracteres.</p>;
      return <>{messageHitError&&<p className="p-3 text-xs text-red-700">{messageHitError}</p>}{messageHits.map(hit=><button type="button" key={hit.id} className="block w-full border-b border-slate-100 bg-white p-2.5 text-left hover:bg-slate-50" onClick={()=>selectConversation(hit.conversation,'conversas',query.trim())}><div className="flex items-center justify-between gap-2"><b className="truncate text-xs">{titleFor(hit.conversation)}</b><span className="shrink-0 text-[9px] text-slate-500">{conversationListTime(hit.created_at)}</span></div><p className="mt-1 line-clamp-2 break-words text-[11px] text-slate-600">{hit.body}</p></button>)}{!messageHitLoading&&!messageHits.length&&!messageHitError&&<p className="p-3 text-xs text-slate-500">Nenhuma mensagem encontrada.</p>}{messageHitLoading&&<p className="p-3 text-xs text-slate-500">Pesquisando…</p>}{messageHitCursor&&!messageHitLoading&&<button type="button" className="w-full p-2 text-xs font-semibold text-[#075e54]" onClick={()=>void moreMessageHits()}>Mais resultados</button>}</>;
    }
    if (isSearching) {
      const result = activeTab === 'leads' ? filteredLeads : activeTab === 'contatos' ? filteredContacts : filteredConversations;
      if (!result.length) return <p className="p-3 text-xs font-bold text-slate-500">Nenhum resultado encontrado neste setor.</p>;
      return result.map((item: any) => renderListItem(item, activeTab));
    }

    if (activeTab === 'leads') {
      if (!filteredLeads.length) return <p className="p-3 text-xs font-bold text-slate-500">{`Nenhum ${leadSingular.toLowerCase()} neste setor. Números desconhecidos que enviarem mensagem entram aqui automaticamente.`}</p>;
      return filteredLeads.map((item: any) => renderListItem(item, 'leads'));
    }

    if (activeTab === 'contatos') {
      if (!filteredContacts.length) return <p className="p-3 text-xs font-bold text-slate-500">Nenhum contato com WhatsApp cadastrado em Clientes.</p>;
      return filteredContacts.map((item: any) => renderListItem(item, 'contatos'));
    }

    if (!filteredConversations.length) return <p className="p-3 text-xs font-bold text-slate-500">{workspaceView === 'encerrados' ? 'Nenhuma conversa encerrada.' : 'Nenhuma conversa neste setor ainda.'}</p>;
    return filteredConversations.map((item: any) => renderListItem(item, 'conversas'));
  }

  return (
    <div className="whatsapp-workspace flex min-h-0 flex-col gap-2">
      <nav className="whatsapp-workspace-nav flex flex-wrap gap-2 rounded-2xl border border-[#e6dccb] bg-white p-2 shadow-sm" aria-label="Áreas do WhatsApp">
        <button type="button" onClick={() => switchWorkspace('atendimento')} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${workspaceView === 'atendimento' ? 'is-selected bg-[#075e54] text-white' : 'text-slate-700 hover:bg-[#fbf7ef]'}`}><MessageCircle size={14}/>Atendimento{atendimentoUnread > 0 && <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-black ${workspaceView === 'atendimento' ? 'bg-white text-[#075e54]' : 'bg-[#25d366] text-white'}`}>{atendimentoUnread > 99 ? '99+' : atendimentoUnread}</span>}</button>
        <button type="button" onClick={() => switchWorkspace('financeiro_juridico')} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${workspaceView === 'financeiro_juridico' ? 'is-selected bg-[#075e54] text-white' : 'text-slate-700 hover:bg-[#fbf7ef]'}`}><Users size={14}/>Financeiro/Jurídico{financeiroUnread > 0 && <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-black ${workspaceView === 'financeiro_juridico' ? 'bg-white text-[#075e54]' : 'bg-[#25d366] text-white'}`}>{financeiroUnread > 99 ? '99+' : financeiroUnread}</span>}</button>
        <button type="button" onClick={() => switchWorkspace('encerrados')} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${workspaceView === 'encerrados' ? 'is-selected bg-[#075e54] text-white' : 'text-slate-700 hover:bg-[#fbf7ef]'}`}><Archive size={14}/>Encerrados{closedCount > 0 && <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${workspaceView === 'encerrados' ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-500'}`}>{closedCount}</span>}</button>
        {typeof window !== 'undefined' && 'Notification' in window && <button type="button" onClick={() => notificationPermission === 'granted' ? setNotificationPermission('granted') : void enableBrowserNotifications()} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${notificationPermission === 'granted' ? 'bg-emerald-50 text-emerald-700' : 'text-slate-600 hover:bg-[#fbf7ef]'}`} title={notificationPermission === 'granted' ? 'Notificações ativadas' : 'Ativar notificações do WhatsApp'}>{notificationPermission === 'granted' ? <Bell size={14}/> : <BellOff size={14}/>}<span className="hidden sm:inline">{notificationPermission === 'granted' ? 'Notificações' : 'Ativar notificações'}</span></button>}
        <button type="button" title="Exportar conversas" aria-label="Exportar conversas" onClick={() => { setExportOpen(true); setExportScope('selected'); setExportError(null); if (selectedId) setSelectedExportIds(new Set([String(selectedId)])); }} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black text-slate-600 transition hover:bg-[#fbf7ef]"><Download size={14}/><span className="hidden sm:inline">Exportar</span></button>
        {canConfigure && <button type="button" onClick={() => switchWorkspace('configuracoes')} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black transition ${workspaceView === 'configuracoes' ? 'is-selected bg-[#075e54] text-white' : 'text-slate-700 hover:bg-[#fbf7ef]'}`}><Settings2 size={14}/>Configurações</button>}
      </nav>

      {exportOpen && (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-label="Exportar conversas">
          <div className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-2xl border border-[#e6dccb] bg-white p-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-black text-slate-950">Exportar conversas</h3><p className="mt-0.5 text-[10px] font-semibold text-slate-500">Exporte todas ou apenas as conversas selecionadas.</p></div><button type="button" onClick={() => setExportOpen(false)} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100" aria-label="Fechar"><X size={14}/></button></div>
            <div className="mt-4 grid grid-cols-2 gap-2">{([['selected','Conversas selecionadas'],['all','Todas as conversas']] as const).map(([value,label]) => (<button key={value} type="button" onClick={() => { setExportScope(value); setExportError(null); }} className={`rounded-xl border px-3 py-2.5 text-xs font-black ${exportScope === value ? 'border-[#075e54] bg-[#e8f4f0] text-[#075e54]' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>{label}</button>))}</div>
            {exportScope === 'selected' && (<div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-xl border border-slate-200"><div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-3 py-2"><span className="text-[10px] font-black text-slate-600">{selectedExportIds.size} selecionada(s)</span><button type="button" onClick={selectAllExportable} className="text-[10px] font-black text-[#075e54]">Selecionar todas</button></div><div className="divide-y divide-slate-100">{filteredConversations.map((item: any) => { const id = String(item?.id || ''); return (<button key={id} type="button" onClick={() => toggleExportConversation(id)} className={`flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-50 ${selectedExportIds.has(id) ? 'bg-[#f0f8f5]' : ''}`}><span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${selectedExportIds.has(id) ? 'border-[#075e54] bg-[#075e54] text-white' : 'border-slate-300 bg-white'}`}>{selectedExportIds.has(id) && '✓'}</span><span className="min-w-0 flex-1"><span className="block truncate text-xs font-black text-slate-800">{item?.client?.name || item?.contact_name || item?.phone || 'Conversa'}</span><span className="block truncate text-[9px] font-bold text-slate-400">{item?.phone || ''}</span></span></button>); })}</div></div>)}
            <div className="mt-3 grid grid-cols-[1fr_auto] items-end gap-3"><label className="text-[10px] font-black text-slate-600">Formato<select value={exportFormat} onChange={(e) => setExportFormat(e.target.value as 'json' | 'csv')} className="input mt-1 w-full"><option value="json">JSON completo</option><option value="csv">CSV</option></select></label><button type="button" disabled={exporting || (exportScope === 'selected' && selectedExportIds.size === 0)} onClick={() => void runConversationExport()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#075e54] px-4 py-2.5 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-50">{exporting ? 'Exportando…' : 'Exportar'}</button></div>
            {exportError && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-[10px] font-bold text-red-700">{exportError}</p>}
          </div>
        </div>
      )}

      {workspaceView === 'configuracoes' && canConfigure ? (
        <div className="whatsapp-settings-scroll"><WhatsappSettingsCenter
          tags={tagCatalog}
          stages={leadStages}
          preferences={preferences}
          autoReplies={autoReplies}
          leadTracking={leadTracking}
          templates={templateOptions as any}
          initialSection={initialSettingsSection}
          onSettingsChanged={(next) => { setTagCatalog(next.tags || []); setLeadStages(next.stages || []); setPreferences(next.preferences || {}); setAutoReplies(next.autoReplies || []); setLeadTracking(next.leadTracking || null); }}
          onTemplatesChanged={(next) => setTemplateOptions(next as WhatsappTemplateOption[])}
        /></div>
      ) : (
    <div className="whatsapp-central grid min-h-0 min-w-0 gap-3 overflow-hidden xl:grid-cols-[320px_minmax(0,1fr)]">
      <section className={`whatsapp-panel whatsapp-conversation-list flex min-h-0 flex-col overflow-hidden rounded-[18px] border border-[#d6ddd6] bg-white shadow-sm ${mobileListOpen ? 'is-list-open' : ''}`}>
        <div className="shrink-0 border-b border-[#d6ddd6] bg-[#f0f2f5] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1"><h2 className="truncate text-sm font-black text-slate-950">Conversas</h2></div>
            {personalAvailable&&activeTab!=='contatos'&&!searchMessages&&<button type="button" aria-label={batchMode?'Sair da seleção':'Selecionar conversas'} title={batchMode?'Sair da seleção':'Selecionar conversas'} disabled={batchBusy} onClick={()=>{setBatchMode(value=>!value);setBatchIds(new Set());}} className={'grid h-8 w-8 shrink-0 place-items-center rounded-lg border '+(batchMode?'border-[#075e54] bg-[#e7f3ef] text-[#075e54]':'border-[#d6ddd6] bg-white text-slate-600')}><CheckSquare size={14}/></button>}
            <button
              type="button"
              title="Atualizar agora"
              aria-label="Atualizar agora"
              onClick={() => load(selectedId, false)}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#d6ddd6] bg-white text-slate-600 hover:bg-[#fbf7ef]"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>


          {workspaceView === 'encerrados' ? (
            <div className="mt-2 rounded-xl bg-slate-100 px-3 py-2 text-[9px] font-bold text-slate-600">Atendimentos concluídos</div>
          ) : activeDepartment === 'atendimento' ? (
            <div className="mt-2 grid grid-cols-3 rounded-full bg-[#e2e8e5] p-1 text-[9px] font-black text-slate-600">
              <button type="button" onClick={() => setActiveTab('conversas')} className={`whatsapp-main-tab inline-flex items-center justify-center gap-1 rounded-full px-1.5 py-1.5 transition ${activeTab === 'conversas' ? 'is-active' : ''}`}>
                <MessageCircle size={11} /> Conversas <span className="text-[8px] opacity-70">{conversationCount}</span>
              </button>
              <button type="button" onClick={() => setActiveTab('leads')} className={`whatsapp-main-tab inline-flex items-center justify-center gap-1 rounded-full px-1.5 py-1.5 transition ${activeTab === 'leads' ? 'is-active' : ''}`}>
                {leadPlural} <span className="text-[8px] opacity-70">{leadCount}</span>
              </button>
              <button type="button" onClick={() => setActiveTab('contatos')} className={`whatsapp-main-tab inline-flex items-center justify-center gap-1 rounded-full px-1.5 py-1.5 transition ${activeTab === 'contatos' ? 'is-active' : ''}`}>
                <Users size={11} /> Contatos <span className="text-[8px] opacity-70">{contactCount}</span>
              </button>
            </div>
          ) : (
            <div className="mt-2 rounded-xl bg-indigo-50 px-3 py-2 text-[9px] font-bold text-indigo-700">Financeiro/Jurídico</div>
          )}

          <div className="relative mt-2">
            <div className="flex items-center gap-1.5">
              <div className="field-with-icon min-w-0 flex-1">
                <Search size={13} className="field-with-icon__icon text-slate-400" aria-hidden="true" />
                <input
                  className="input field-with-icon__input rounded-[20px] border-transparent bg-white text-[11px] shadow-sm"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={searchMessages?'Pesquisar em todas as mensagens':workspaceView === 'encerrados' ? 'Pesquisar conversa encerrada ou tag' : activeTab === 'leads' ? `Pesquisar ${leadSingular.toLowerCase()} ou tag` : 'Pesquisar conversa, contato ou tag'}
                  aria-label="Pesquisar no WhatsApp"
                />
              </div>
              <button type="button" aria-pressed={searchMessages} aria-label="Pesquisar todas as mensagens" title="Pesquisar todas as mensagens" onClick={()=>setSearchMessages(value=>!value)} className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border ${searchMessages?'border-[#075e54] bg-[#e7f3ef] text-[#075e54]':'border-transparent bg-white text-slate-500'}`}><MessageCircle size={14}/></button>
              {activeTab !== 'contatos' && !searchMessages && (
                <button type="button" onClick={() => setFilterOpen((value) => !value)} className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-full border shadow-sm ${filterOpen || activeFilterCount ? 'border-[#075e54] bg-[#e7f3ef] text-[#075e54]' : 'border-transparent bg-white text-slate-500'}`} title="Filtrar conversas" aria-label="Filtrar conversas">
                  <Filter size={13} />
                  {activeFilterCount > 0 && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-[#075e54] px-1 text-[8px] font-black text-white">{activeFilterCount}</span>}
                </button>
              )}
            </div>

            {activeTab !== 'contatos' && !searchMessages && (
              <div className="whatsapp-quick-filters mt-2 flex items-center gap-1.5 overflow-x-auto pb-1">
                {personalAvailable&&<><button type="button" className={`whatsapp-filter-chip ${personalFilter==='favorite'?'is-active':''}`} onClick={()=>setPersonalFilter(value=>value==='favorite'?'all':'favorite')}>Favoritas</button><button type="button" className={`whatsapp-filter-chip ${personalFilter==='archived'?'is-active':''}`} onClick={()=>setPersonalFilter(value=>value==='archived'?'all':'archived')}>Arquivadas</button></>}
                <button type="button" className={`whatsapp-filter-chip ${readStatusFilter === 'unread' ? 'is-active' : ''}`} onClick={() => setReadStatusFilter(readStatusFilter === 'unread' ? 'all' : 'unread')}>Não lidas</button>
                <button type="button" title="Última mensagem recebida" className={`whatsapp-filter-chip ${waitingFilter==='office'?'is-active':''}`} onClick={()=>setWaitingFilter(waitingFilter==='office'?'all':'office')}>Aguardando escritório</button>
                <button type="button" title="Última mensagem enviada" className={`whatsapp-filter-chip ${waitingFilter==='customer'?'is-active':''}`} onClick={()=>setWaitingFilter(waitingFilter==='customer'?'all':'customer')}>Aguardando cliente</button>
                <button type="button" className={`whatsapp-filter-chip ${assigneeFilter === 'mine'  ? 'is-active' : ''}`} onClick={() => setAssigneeFilter(assigneeFilter === 'mine' ? 'all' : 'mine')}>Minhas</button>
                {activeTab === 'conversas' && <button type="button" className={`whatsapp-filter-chip ${contactTypeFilter === 'leads' ? 'is-active' : ''}`} onClick={() => setContactTypeFilter(contactTypeFilter === 'leads' ? 'all' : 'leads')}>Leads</button>}
                {activeTab === 'conversas' && <button type="button" className={`whatsapp-filter-chip ${contactTypeFilter === 'clients' ? 'is-active' : ''}`} onClick={() => setContactTypeFilter(contactTypeFilter === 'clients' ? 'all' : 'clients')}>Clientes</button>}
                <button type="button" className={`whatsapp-filter-chip ${assigneeFilter === 'unassigned' ? 'is-active' : ''}`} onClick={() => setAssigneeFilter(assigneeFilter === 'unassigned' ? 'all' : 'unassigned')}>Sem responsável</button>
              </div>
            )}

            {filterOpen && activeTab !== 'contatos' && (
              <div className="whatsapp-filter-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setFilterOpen(false); }}>
                <section className="whatsapp-filter-panel" role="dialog" aria-modal="true" aria-label="Filtros de conversas">
                  <div className="whatsapp-filter-heading"><div><span className="text-[10px] font-bold uppercase tracking-[.16em] text-slate-400">Personalizar busca</span><h3 className="mt-1 text-lg font-black text-slate-900">Filtros</h3></div><button type="button" onClick={() => setFilterOpen(false)} className="grid h-9 w-9 place-items-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200" aria-label="Fechar filtros"><X size={16}/></button></div>
                  <div className="whatsapp-filter-section"><div className="whatsapp-filter-section-title">Pessoas e atendimento</div>
                    {activeTab === 'conversas' && <label className="whatsapp-filter-field"><span>Tipo de contato</span><select value={contactTypeFilter} onChange={(event) => setContactTypeFilter(event.target.value as 'all' | 'leads' | 'clients' | 'unregistered')} className="input whatsapp-filter-control" aria-label="Filtrar por tipo de contato"><option value="all">Todos os contatos</option><option value="leads">Somente leads</option><option value="clients">Somente clientes</option><option value="unregistered">Sem cadastro</option></select></label>}
                    <label className="whatsapp-filter-field"><span>Responsável</span><select value={assigneeFilter} onChange={(event) => setAssigneeFilter(event.target.value)} className="input whatsapp-filter-control" aria-label="Filtrar por responsável"><option value="all">Todos os responsáveis</option><option value="mine">Minhas conversas</option><option value="unassigned">Sem responsável</option>{activeTeamUsers.map((user: any) => <option key={user.auth_user_id} value={user.auth_user_id}>{user.full_name || user.email}</option>)}</select></label>
                  </div>
                  <div className="whatsapp-filter-section"><div className="whatsapp-filter-section-title">Classificação</div>
                    <label className="whatsapp-filter-field"><span>Etiqueta</span><select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)} className="input whatsapp-filter-control" aria-label="Filtrar por tag"><option value="">Todas as tags</option>{(tagCatalog || []).filter((tag: any) => tag.active !== false).map((tag: any) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</select></label>
                    {leadFiltersVisible && <label className="whatsapp-filter-field"><span>Etapa do lead</span><select value={stageFilter} onChange={(event) => setStageFilter(event.target.value)} className="input whatsapp-filter-control" aria-label="Filtrar por etapa do lead"><option value="">Todas as etapas</option>{(leadStages || []).filter((stage: any) => stage.active !== false).map((stage: any) => <option key={stage.stage_key} value={stage.stage_key}>{stage.name}</option>)}</select></label>}
                    {leadFiltersVisible && <label className="whatsapp-filter-field"><span>Origem</span><select value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)} className="input whatsapp-filter-control" aria-label="Filtrar por origem do lead"><option value="">Todas as origens</option><option value="meta">Meta Ads</option><option value="google">Google Ads</option></select></label>}
                  </div>
                  <div className="whatsapp-filter-section"><div className="whatsapp-filter-section-title">Status da conversa</div><label className="whatsapp-filter-field"><span>Leitura</span><select value={readStatusFilter} onChange={(event) => setReadStatusFilter(event.target.value as 'all' | 'read' | 'unread')} className="input whatsapp-filter-control" aria-label="Filtrar por status de leitura"><option value="all">Todas as mensagens</option><option value="read">Lidas</option><option value="unread">Não lidas</option></select></label></div>
                  <div className="whatsapp-filter-footer"><button type="button" onClick={clearOperationalFilters} className="text-sm font-bold text-slate-600 underline underline-offset-4">Limpar tudo</button><button type="button" onClick={() => setFilterOpen(false)} className="rounded-full bg-[#172033] px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#29364c]">Mostrar resultados</button></div>
                </section>
              </div>
            )}
          </div>
        </div>

        {conversationMenu&&<div className="absolute inset-0 z-50 flex items-center justify-center bg-black/20 p-3" onClick={()=>setConversationMenu(null)}><div role="dialog" aria-label="Ações da conversa" className="max-w-full w-64 rounded-xl border bg-white p-2 shadow-xl" onClick={event=>event.stopPropagation()}><div className="flex items-center justify-between px-2 py-1"><b className="truncate text-xs">{titleFor(conversationMenu)}</b><button type="button" aria-label="Fechar ações" onClick={()=>setConversationMenu(null)}><X size={14}/></button></div>{[['favorite','Favoritar','Remover favorito'],...(conversationMenu.virtual?[]:[['pinned','Fixar conversa','Desafixar conversa'],['archived','Arquivar para mim','Desarquivar'],['muted','Silenciar para mim','Ativar notificações']])].map(([flag,off,on])=><button type="button" key={flag} className="block w-full rounded-lg px-3 py-2 text-left text-xs hover:bg-slate-100" onClick={()=>void updatePersonalFlag(conversationMenu,flag)}>{personalFlags[personalKey(conversationMenu,flag)]?on:off}</button>)}{!conversationMenu.virtual&&<button type="button" className="block w-full rounded-lg px-3 py-2 text-left text-xs hover:bg-slate-100" onClick={()=>void markConversationRead(conversationMenu)}>{Number(conversationMenu.unread_count||0)>0?'Marcar como lida':'Marcar como não lida'}</button>}</div></div>}
        {batchMode&&<div className="shrink-0 border-b border-slate-200 bg-white p-2 text-xs">
          <div className="mb-1 flex items-center justify-between"><b>{batchIds.size}/30 selecionadas</b><button type="button" disabled={batchBusy} onClick={()=>{setBatchIds(new Set());setBatchMode(false);}} className="rounded p-1" aria-label="Cancelar seleção"><X size={14}/></button></div>
          <div className="flex flex-wrap gap-1">{[['mark_read','Lidas'],['mark_unread','Não lidas'],[personalFilter==='archived'?'unarchive':'archive',personalFilter==='archived'?'Desarquivar':'Arquivar'],['mute','Silenciar'],['unmute','Reativar'],['pin','Fixar'],['unpin','Desafixar']].map(([action,label])=><button type="button" key={action} disabled={batchBusy||!batchIds.size} className="rounded bg-slate-100 px-2 py-1.5 disabled:opacity-40" onClick={()=>void runBatch(action)}>{label}</button>)}</div>
        </div>}
        <div className="whatsapp-list-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          {renderList()}
        </div>

        <div className="whatsapp-sync-status shrink-0 border-t border-[#d6ddd6] bg-[#f0f2f5] px-2.5 py-1.5 text-[9px] font-bold text-slate-500">
          {error ? error : lastUpdate ? `${realtimeStatus === 'live' ? 'Ao vivo' : 'Atualização automática'} · ${shortTime(lastUpdate)}` : 'Conectando atualização automática...' }
        </div>
      </section>

      {selected ? (
        <div key={String(selected?.id || selectedId)} className={`whatsapp-thread-pane h-full min-w-0 ${mobileListOpen ? '' : 'is-thread-open'}`}>
          <WhatsappThread conversation={selected} messages={messages || []} templates={templateOptions.filter(templateAvailable)} availableTags={tagCatalog} leadStages={leadStages} leadLabel={leadSingular} teamUsers={teamUsers} forwardTargets={allTargets} currentUserId={currentUserId} currentUserName={currentUserName} canConfigure={canConfigure} live={realtimeStatus === 'live'} initialSearch={initialThreadSearch} initialDraft={draft} onDraftApplied={() => setDraft('')} onSent={handleThreadSent} onBack={closeConversation} onConversationChanged={handleConversationChanged} />
        </div>
      ) : (
        <section className="whatsapp-empty-thread whatsapp-panel hidden min-h-[320px] rounded-[16px] border border-[#e8dfcf] bg-white p-8 text-sm font-bold text-slate-500 shadow-sm md:block">
          <div className="mx-auto grid max-w-sm place-items-center gap-3 text-center">
            <MessageCircle size={34} className="text-[#075e54]" />
            <p>Selecione uma conversa</p>
          </div>
        </section>
      )}
    </div>
      )}
    </div>
  );
}

