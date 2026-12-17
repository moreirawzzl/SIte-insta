import 'dotenv/config';
const env=(key:string,fallback='')=>process.env[key]??fallback;
const port=Number(env('PORT','3000')), productionHost=env('VERCEL_PROJECT_PRODUCTION_URL');
export const config={
  port:Number.isFinite(port)?port:3000,
  production:env('NODE_ENV')==='production',
  baseUrl:(env('PUBLIC_BASE_URL')||(productionHost?`https://${productionHost}`:`http://localhost:${port}`)).replace(/\/$/,''),
  appId:env('META_APP_ID'),
  appSecret:env('META_APP_SECRET'),
  graphVersion:env('META_GRAPH_VERSION','v27.0'),
  verifyToken:env('WEBHOOK_VERIFY_TOKEN','troque-este-token'),
  adminPassword:env('ADMIN_PASSWORD','admin123'),
  sessionSecret:env('SESSION_SECRET','dev-session-secret'),
  tokenKey:env('TOKEN_ENC_KEY','dev-token-key'),
  cronSecret:env('CRON_SECRET'),
  databaseUrl:env('DATABASE_URL')||env('POSTGRES_URL'),
  pgliteDir:env('PGLITE_DIR','data/pglite'),
  supabaseUrl:env('SUPABASE_URL').replace(/\/$/,''),
  supabaseKey:env('SUPABASE_SERVICE_ROLE_KEY'),
  supabaseBucket:env('SUPABASE_BUCKET','audios'),
  localAudioDir:env('UPLOAD_DIR','data/audios'),
  dryRun:env('META_DRY_RUN')==='1'&&env('NODE_ENV')!=='production'
};
export function checkConfig():string[]{
  const problems:string[]=[];
  if(!config.databaseUrl&&config.production)problems.push('DATABASE_URL / POSTGRES_URL não definida.');
  if(config.production&&(!config.supabaseUrl||!config.supabaseKey))problems.push('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY não definidos.');
  if(!config.baseUrl.startsWith('https://')&&config.production)problems.push('PUBLIC_BASE_URL deve ser HTTPS.');
  if(config.production&&!config.cronSecret)problems.push('CRON_SECRET não definido.');
  if(config.production&&config.dryRun)problems.push('META_DRY_RUN não pode estar ativo.');
  const weak:[string,string,string][]=[
    ['ADMIN_PASSWORD',config.adminPassword,'admin123'],
    ['SESSION_SECRET',config.sessionSecret,'dev-session-secret'],
    ['TOKEN_ENC_KEY',config.tokenKey,'dev-token-key'],
    ['WEBHOOK_VERIFY_TOKEN',config.verifyToken,'troque-este-token']
  ];
  for(const [name,value,fallback] of weak)if(value===fallback||value.length<24||/COLOQUE|DEFINA|TROQUE|SEU[_-]?/i.test(value))problems.push(`${name} está ausente, fraco ou contém placeholder.`);
  if(config.production&&problems.length)throw new Error('Configuração inválida em produção:\n- '+problems.join('\n- '));
  return problems;
}