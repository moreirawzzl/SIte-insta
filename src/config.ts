import 'dotenv/config';
const env=(key:string,fallback='')=>process.env[key]??fallback;
const projectRef=env('SUPABASE_PROJECT_REF');
const isPostgresUrl=(value:string)=>{try{const u=new URL(value);return (u.protocol==='postgres:'||u.protocol==='postgresql:')&&!!u.hostname&&!!u.username&&u.pathname.length>1;}catch{return false;}};
const normalizeDatabaseUrl=(value:string)=>{if(!isPostgresUrl(value))return '';try{const url=new URL(value);if(url.hostname.toLowerCase().endsWith('.pooler.supabase.com')&&projectRef&&!decodeURIComponent(url.username).includes('.'))url.username=`${decodeURIComponent(url.username)}.${projectRef}`;return url.toString();}catch{return '';}};
const explicitDatabaseUrl=[env('DATABASE_URL'),env('POSTGRES_URL')].map(normalizeDatabaseUrl).find(Boolean)??'';
const port=Number(env('PORT','3000')), productionHost=env('VERCEL_PROJECT_PRODUCTION_URL');
const pgHost=env('POSTGRES_POOLER_HOST')||env('POSTGRES_HOST');
const rawPgUser=env('POSTGRES_USER');
const pgUser=pgHost?.toLowerCase().endsWith('.pooler.supabase.com')&&rawPgUser&&!rawPgUser.includes('.')&&projectRef?`${rawPgUser}.${projectRef}`:rawPgUser;
const pgPassword=env('POSTGRES_PASSWORD');
const pgDatabase=env('POSTGRES_DATABASE','postgres');
const pgPort=env('POSTGRES_PORT',env('POSTGRES_POOLER_HOST')?'6543':'5432');
const pgAuthority=pgHost?(pgHost.includes(':')?pgHost:`${pgHost}:${pgPort}`):'';
const assembledDatabaseUrl=pgAuthority&&pgUser&&pgPassword
  ? `postgresql://${encodeURIComponent(pgUser)}:${encodeURIComponent(pgPassword)}@${pgAuthority}/${encodeURIComponent(pgDatabase)}?sslmode=require`
  : '';
export const config={
  port:Number.isFinite(port)?port:3000,
  production:env('NODE_ENV')==='production',
  baseUrl:(env('PUBLIC_BASE_URL')||(productionHost?`https://${productionHost}`:`http://localhost:${port}`)).replace(/\/$/,''),
  appId:env('META_APP_ID'),
  appSecret:env('META_APP_SECRET'),
  loginConfigId:env('META_LOGIN_CONFIG_ID'),
  graphVersion:env('META_GRAPH_VERSION','v27.0'),
  verifyToken:env('WEBHOOK_VERIFY_TOKEN','troque-este-token'),
  adminPassword:env('ADMIN_PASSWORD','admin123'),
  sessionSecret:env('SESSION_SECRET','dev-session-secret'),
  tokenKey:env('TOKEN_ENC_KEY','dev-token-key'),
  cronSecret:env('CRON_SECRET'),
  databaseUrl:explicitDatabaseUrl||assembledDatabaseUrl,
  pgliteDir:env('PGLITE_DIR','data/pglite'),
  supabaseUrl:env('SUPABASE_URL').replace(/\/$/,''),
  supabaseKey:env('SUPABASE_SERVICE_ROLE_KEY')||env('SUPABASE_SECRET_KEY'),
  supabaseBucket:env('SUPABASE_BUCKET','audios'),
  localAudioDir:env('UPLOAD_DIR','data/audios'),
  dryRun:env('META_DRY_RUN')==='1'&&env('NODE_ENV')!=='production'
};
export function checkConfig():string[]{
  const problems:string[]=[];
  if(!config.databaseUrl&&config.production)problems.push('Configure POSTGRES_PASSWORD (ou DATABASE_URL) para conectar ao banco.');
  if(!config.baseUrl.startsWith('https://')&&config.production)problems.push('PUBLIC_BASE_URL deve ser HTTPS.');
  if(config.production&&!config.cronSecret)problems.push('CRON_SECRET não definido.');
  if(config.production&&config.dryRun)problems.push('META_DRY_RUN não pode estar ativo.');
  const weak:[string,string,string][]=[
    ['ADMIN_PASSWORD',config.adminPassword,'admin123'],
    ['SESSION_SECRET',config.sessionSecret,'dev-session-secret'],
    ['TOKEN_ENC_KEY',config.tokenKey,'dev-token-key'],
    ['WEBHOOK_VERIFY_TOKEN',config.verifyToken,'troque-este-token']
  ];
  for(const [name,value,fallback] of weak){const minLength=name==='ADMIN_PASSWORD'?12:24;if(value===fallback||value.length<minLength||/COLOQUE|DEFINA|TROQUE|SEU[_-]?/i.test(value))problems.push(`${name} está ausente, fraco ou contém placeholder.`);}
  if(config.production&&problems.length)throw new Error('Configuração inválida em produção:\\n- '+problems.join('\\n- '));
  return problems;
}
