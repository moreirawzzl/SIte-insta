// Servidor local: sobe o app e roda o worker em loop.
import { config } from '../src/config.js';
import app, { startupProblems } from '../src/index.js';
import { drain } from '../src/queue.js';
import { handlers, scheduleMaintenance } from '../src/processor.js';
app.listen(config.port, () => {
  console.log(`PANELEIRO SOCIAL rodando em http://localhost:${config.port}`);
  console.log(config.databaseUrl ? 'Banco: Postgres (DATABASE_URL)' : 'Banco: PGlite local em ' + config.pgliteDir + ' (apenas desenvolvimento)');
  if (config.dryRun) console.log('[MODO DRY-RUN] Envios à Meta são simulados.');
  for (const p of startupProblems) console.warn('⚠ ' + p);
  let running = false;
  setInterval(async () => { if (running) return; running = true; try { await drain(handlers, { budgetMs: 10_000 }); } catch (e: any) { console.error('worker:', e.message); } finally { running = false; } }, 2000);
  scheduleMaintenance().catch((e) => console.error(e.message));
  setInterval(() => scheduleMaintenance().catch(() => {}), 3600 * 1000);
});