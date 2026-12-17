import { handleSchedule } from '@vercel/schedules';
import { drain } from '../src/queue.js';
import { handlers, scheduleMaintenance } from '../src/processor.js';
export const maxDuration = 60;
export const POST = handleSchedule(async (metadata) => {
  console.log(`PANELEIRO SOCIAL worker: ${metadata.name} · ${metadata.executionId}`);
  await scheduleMaintenance();
  const processed = await drain(handlers, { budgetMs: 45_000, batch: 10, spacingMs: 250 });
  console.log(`PANELEIRO SOCIAL worker finalizado: ${processed} jobs processados.`);
});