# PANELEIRO SOCIAL

Painel de automação e CRM para contas profissionais do Instagram, com múltiplas contas, campanhas por publicação, biblioteca de áudios, leads, ranking e registro de mensagens. A integração usa a API oficial da Meta.

## Arquitetura

- **Vercel:** hospeda o painel e a aplicação Express como Function.
- **Supabase PostgreSQL:** guarda contas, tokens criptografados, publicações, automações, leads, comentários, mensagens, fila e logs.
- **Supabase Storage:** guarda áudios em bucket privado. O servidor gera URLs assinadas temporárias quando precisa entregar o arquivo à Meta.
- **Vercel Schedules:** executa o worker de manutenção e reprocessamento da fila. No plano Hobby, a cadência mínima é de 15 minutos e existe uma janela de atraso (jitter) de até 15 minutos; o webhook também tenta processar os eventos logo após recebê-los.
- **Desenvolvimento local:** usa PGlite e armazenamento em disco, sem exigir um banco remoto para abrir o painel e testar os fluxos simulados.

A aplicação exporta o Express em `src/index.ts`, formato reconhecido pela Vercel. Arquivos de interface ficam em `public/`, servidos pela CDN da Vercel.

## Rodar no Windows (CMD)

Requer Node.js 20 ou mais novo.

```bat
npm install
copy .env.example .env
notepad .env
npm run typecheck
npm test
npm run dev
```

Para demonstração sem chamar a Meta, deixe `META_DRY_RUN=1`, mantenha `PUBLIC_BASE_URL` vazio e preencha `META_APP_SECRET` com um segredo local. Rode `npm run seed:demo`, depois `npm run dev` e `npm run simulate`. Abra `http://localhost:3000`. Não use dados de demonstração em produção.

## Configurar Supabase

1. Em Project Settings → Database → Connect, copie a URI Shared Pooler / Transaction mode para `DATABASE_URL`.
2. Copie a URI Session Pooler para `MIGRATION_DATABASE_URL`.
3. Em Project Settings → API, copie a URL para `SUPABASE_URL` e a chave `service_role` para `SUPABASE_SERVICE_ROLE_KEY`.
4. Defina `SUPABASE_BUCKET=audios` e execute `npm run db:migrate`.

A chave `service_role` é secreta: use somente no servidor, nunca no navegador ou GitHub. As tabelas usam RLS sem políticas públicas e o bucket de áudios é privado.

## Configurar Vercel

1. Importe este repositório na Vercel.
2. Cadastre `PUBLIC_BASE_URL`, `META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_VERSION`, `WEBHOOK_VERIFY_TOKEN`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `TOKEN_ENC_KEY`, `CRON_SECRET`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` e `META_DRY_RUN=0` nas Environment Variables.
3. Faça deploy e valide `/healthz`.
4. Para uso comercial, use plano Vercel compatível com uso comercial (Pro) ou outro provedor.

Gere segredos diferentes com `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Guarde `TOKEN_ENC_KEY`: perdê-la impede descriptografar tokens existentes.

## Configurar a Meta

Crie/configure o app em [Meta for Developers](https://developers.facebook.com/), configure Instagram API com Login Unificado do Facebook para Empresas (Facebook Login for Business), informe o ID da configuração em META_LOGIN_CONFIG_ID, adicione `https://SEU-DOMINIO/oauth/callback` como URI OAuth e `https://SEU-DOMINIO/webhooks/instagram` como webhook. A Meta pode exigir App Review e verificação da empresa para operar com contas de terceiros. Teste antes de liberar para clientes.

No painel Meta, em Webhooks → Instagram, cadastre `https://SEU-DOMINIO/webhooks/instagram`, use o token de verificação configurado em `WEBHOOK_VERIFY_TOKEN` (visível em Configurações no painel) e assine os campos `comments` e `messages`. A assinatura de Webhooks do Instagram é configurada no Painel de Apps; não é feita por uma chamada `subscribed_apps` por conta.

## Limitações conhecidas

- A Meta pode recusar áudio em resposta privada a comentário; nesse caso o sistema registra indisponibilidade e encaminha o lead para atendimento humano.
- A API não oferece evento individual geral de novo seguidor para iniciar DM; o sistema não raspa listas.
- Respostas respeitam as janelas e limites da Meta.
- Esta versão usa login administrativo compartilhado; gestão de usuários e multi-tenancy completa ficam para etapa posterior.
- Políticas da Meta podem restringir contas, automações e divulgação de conteúdo adulto. A operação depende de conformidade e aprovação; não há garantia de aprovação.
- Áudios: limite do painel de 4 MB; confirme formatos e duração aceitos pela API antes de ativar campanhas.

## Scripts

- `npm run dev` — servidor local + worker.
- `npm run typecheck` — TypeScript.
- `npm test` — testes.
- `npm run db:migrate` — migrations Supabase.
- `npm run seed:demo` — dados falsos locais.
- `npm run simulate` — webhooks simulados.
