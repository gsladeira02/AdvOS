# WhatsApp — ativação do agendador

O agendador não é ativado em preview e as migrações não criam cron automaticamente.
Use somente a produção aprovada, após testes com dados fictícios. Não reutilize segredos do webhook da Meta.

1. Confirmar backup/snapshot e checar as migrações v9_85, v9_86, v9_87, v9_88 e v9_89 em ordem, incluindo funções/roles.
2. Configurar `WHATSAPP_SCHEDULER_SECRET` (valor aleatório de pelo menos 32 caracteres, apenas servidor/produção) e `WHATSAPP_SCHEDULER_ENABLED=true` no mesmo deploy aprovado. Inserir o mesmo segredo em Supabase Vault, sem SQL contendo segredo em logs.
3. Configurar Supabase Cron (pg_cron + pg_net) para POST HTTPS a `/api/whatsapp/scheduled/dispatch` no domínio de produção a cada minuto, com `x-advos-timestamp` (epoch em segundos) e `x-advos-signature` (HMAC-SHA256 hexadecimal de `advos-whatsapp-schedule:<timestamp>` usando o segredo do Vault). Não incluir o segredo nos cabeçalhos da fila pg_net. Usar timeout HTTP de 60 segundos. Verificar que não existe outro job com o mesmo destino. Nunca configurar preview apontando para produção.
4. Confirmar HTTP 200, heartbeat recente e ausência de mensagens agendadas durante o teste inicial. A tela não permite novos agendamentos sem heartbeat dos últimos cinco minutos.
5. Monitorar os estados; o worker processa um item por chamada. Um item que ficou em processamento por mais de 10 minutos passa a incerto, nunca volta à fila automaticamente. Eventos oficiais podem reconciliar o status e recuperar o histórico. Contatos devem ter autorizado o recebimento; texto livre requer janela vigente de 24 horas, senão use modelo oficial.
6. Desativação operacional: interromper o cron e revogar/rotacionar seu segredo; a UI bloqueia novos agendamentos após o heartbeat expirar. Não excluir tabelas, linhas ou histórico.

Não executar antes da publicação final. O relógio de negócio é America/Sao_Paulo; as datas persistidas são UTC (timestamptz). Agendamentos são distintos de mensagens realmente enviadas.
