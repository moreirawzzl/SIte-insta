import 'dotenv/config';
const migrationUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!migrationUrl) throw new Error('Defina MIGRATION_DATABASE_URL ou DATABASE_URL no .env.');
process.env.DATABASE_URL = migrationUrl;
const { applyMigrations } = await import('../src/db.js');
const { config } = await import('../src/config.js');
const done = await applyMigrations();
console.log(done.length ? `Migrations aplicadas: ${done.join(', ')}` : 'Banco já está atualizado.');
if (config.supabaseUrl && config.supabaseKey) {
  const { createClient } = await import('@supabase/supabase-js');
  const storage = createClient(config.supabaseUrl, config.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } }).storage;
  const options = { public:false, fileSizeLimit:'4MB', allowedMimeTypes:['audio/mpeg','audio/mp4','audio/aac','audio/wav','video/mp4','application/octet-stream'] };
  const { error } = await storage.createBucket(config.supabaseBucket, options);
  if (error && !/already exists/i.test(error.message)) throw new Error(`Não foi possível criar bucket privado: ${error.message}`);
  const { error: updateError } = await storage.updateBucket(config.supabaseBucket, options);
  if (updateError) throw new Error(`Não foi possível configurar bucket privado: ${updateError.message}`);
  console.log(`Bucket privado "${config.supabaseBucket}" pronto.`);
} else console.log('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ausentes: bucket não foi criado.');