import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Router } from 'express';
import { waitUntil } from '@vercel/functions';
import { config } from './config.js';
import { enqueue, drain } from './queue.js';
import { log } from './db.js';
import { handlers } from './processor.js';

export function verifySignature(rawBody: Buffer, header: string | undefined, secret: string) {
  if (!header || !secret) return false;
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(header);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

export type JobSpec = { type: 'comment' | 'message' | 'seen'; payload: any; key: string };

/** Structural metadata only: never include message text, sender IDs, tokens or signatures. */
export function summarizeWebhook(body: any) {
  const entries = Array.isArray(body?.entry) ? body.entry : [];
  const messaging = entries.flatMap((entry: any) => Array.isArray(entry?.messaging) ? entry.messaging : []);
  const messageEvents = messaging.filter((item: any) => item?.message);
  const changes = entries.flatMap((entry: any) => Array.isArray(entry?.changes) ? entry.changes : []);
  const seenEvents = messaging.filter((item: any) => item?.read).length + changes.filter((change: any) => change?.field === 'messaging_seen').length;
  const messageChanges = changes.filter((change: any) => change?.field === 'messages' && change?.value?.message);
  const allMessageEvents = [...messageEvents, ...messageChanges.map((change: any) => ({ message: change.value.message, sender: change.value.sender, timestamp: change.value.timestamp, is_self: change.value.is_self }))];
  const changeFields = [...new Set(changes.map((change: any) => String(change?.field ?? 'unknown')))].slice(0, 8);
  return {
    object: typeof body?.object === 'string' ? body.object : null,
    rootKeys: body && typeof body === 'object' ? Object.keys(body).slice(0, 12) : [],
    entryCount: entries.length,
    messagingEvents: messaging.length,
    messageChanges: messageChanges.length,
    messageEvents: allMessageEvents.length,
    messagesWithMid: allMessageEvents.filter((item: any) => Boolean(item.message?.mid)).length,
    messagesWithoutMid: allMessageEvents.filter((item: any) => !item.message?.mid).length,
    echoMessages: allMessageEvents.filter((item: any) => item.message?.is_echo === true || item.is_self === true).length,
    messagesWithoutSender: allMessageEvents.filter((item: any) => !item.sender?.id).length,
    seenEvents,
    commentChanges: changes.filter((change: any) => change?.field === 'comments').length,
    changeFields,
    sampleWrapper: Boolean(body?.sample),
    sampleField: typeof body?.sample?.field === 'string' ? body.sample.field : null,
  };
}

export function extractJobs(body: any): JobSpec[] {
  const jobs: JobSpec[] = [];
  if (body?.object !== 'instagram') return jobs;
  const addSeen = (igId: string, senderId: string, read: any, timestamp?: number) => {
    const mid = read?.mid ? String(read.mid) : undefined;
    const watermark = Number(read?.watermark ?? 0) || undefined;
    const eventTimestamp = Number(timestamp ?? 0) || undefined;
    if (!senderId || (!mid && !watermark && !eventTimestamp)) return;
    const identity = mid ?? watermark ?? eventTimestamp;
    jobs.push({ type: 'seen', key: `seen:${igId}:${senderId}:${identity}`, payload: { igId, senderId, mid, watermark, timestamp: eventTimestamp } });
  };
  const addMessage = (igId: string, senderId: string, msg: any, timestamp?: number, isSelf = false) => {
    if (!msg?.mid || msg.is_echo || msg.is_self || isSelf || !senderId) return;
    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    const attachmentTypes = attachments.map((a: any) => String(a?.type ?? '')).filter(Boolean);
    const hasAudio = attachmentTypes.includes('audio');
    const kind = typeof msg.text === 'string' && msg.text.length ? 'text' : hasAudio ? 'audio' : attachmentTypes[0] || 'attachment';
    const text = typeof msg.text === 'string' ? msg.text : undefined;
    jobs.push({
      type: 'message',
      key: `m:${msg.mid}`,
      payload: { igId, senderId, mid: String(msg.mid), text, kind, hasAudio, timestamp: Number(timestamp ?? 0) || undefined },
    });
  };
  for (const entry of body.entry ?? []) {
    if (!entry?.id) continue;
    const igId = String(entry.id);
    for (const ch of entry.changes ?? []) {
      const v = ch.value ?? {};
      if (ch.field === 'comments' && v.id && v.from?.id && !v.parent_id) {
        jobs.push({
          type: 'comment',
          key: `c:${v.id}`,
          payload: { igId, commentId: String(v.id), mediaId: v.media?.id ? String(v.media.id) : undefined, fromId: String(v.from.id), username: v.from.username, text: String(v.text ?? '') },
        });
      } else if (ch.field === 'messages') {
        // Instagram's messages webhook uses entry.changes[].value, not only entry.messaging[].
        addMessage(igId, String(v.sender?.id ?? ''), v.message, Number(v.timestamp ?? entry.time ?? 0) || undefined, Boolean(v.is_self));
      } else if (ch.field === 'messaging_seen') {
        const senderId = String(v.sender?.id ?? ''), recipientId = String(v.recipient?.id ?? '');
        const readerId = senderId && senderId !== igId ? senderId : recipientId && recipientId !== igId ? recipientId : senderId;
        addSeen(igId, readerId, v.read ?? v, Number(v.timestamp ?? entry.time ?? 0) || undefined);
      }
    }
    for (const m of entry.messaging ?? []) {
      if (m?.read) {
        const senderId = String(m.sender?.id ?? ''), recipientId = String(m.recipient?.id ?? '');
        const readerId = senderId && senderId !== igId ? senderId : recipientId && recipientId !== igId ? recipientId : senderId;
        addSeen(igId, readerId, m.read, Number(m.timestamp ?? entry.time ?? 0) || undefined);
      }
      addMessage(igId, String(m.sender?.id ?? ''), m.message, Number(m.timestamp ?? entry.time ?? 0) || undefined, Boolean(m.is_self));
    }
  }
  return jobs;
}

function readRaw(req: IncomingMessage, limit = 2_000_000) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('corpo grande demais'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function safeErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/access_token=[^& ]+/gi, 'access_token=[redacted]')
    .replace(/Bearer +[^ ]+/gi, 'Bearer [redacted]')
    .slice(0, 240);
}

export const webhookRouter = Router();

webhookRouter.get('/', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === config.verifyToken) {
    return res.status(200).send(String(req.query['hub.challenge']));
  }
  console.warn('[webhook] verificação GET recusada: token de verificação não confere.');
  return res.sendStatus(403);
});

webhookRouter.post('/', async (req, res) => {
  const startedAt = Date.now();
  try {
    let rawBody: Buffer;
    try {
      rawBody = await readRaw(req);
    } catch (error) {
      console.warn('[webhook] corpo recusado:', safeErrorMessage(error));
      return res.sendStatus(413);
    }

    const signature = req.get('x-hub-signature-256');
    console.info('[webhook] POST recebido', JSON.stringify({
      bytes: rawBody.length,
      signatureHeaderPresent: Boolean(signature),
    }));

    if (!verifySignature(rawBody, signature, config.appSecret)) {
      console.warn('[webhook] assinatura inválida', JSON.stringify({
        bytes: rawBody.length,
        signatureHeaderPresent: Boolean(signature),
      }));
      await log(null, 'warn', 'webhook_assinatura_invalida', `bytes=${rawBody.length}; assinatura_presente=${Boolean(signature)}`);
      return res.sendStatus(401);
    }

    let json: any;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      console.warn('[webhook] JSON inválido após validação da assinatura.');
      return res.sendStatus(400);
    }

    const summary = summarizeWebhook(json);
    const jobs = extractJobs(json);
    console.info('[webhook] evento validado', JSON.stringify({ ...summary, jobsExtraidos: jobs.length }));

    if (!jobs.length) {
      await log(null, 'warn', 'webhook_sem_tarefas', JSON.stringify(summary));
    }

    let queued = 0;
    let duplicates = 0;
    const jobCounts: Record<string, number> = {};
    for (const job of jobs) {
      jobCounts[job.type] = (jobCounts[job.type] ?? 0) + 1;
      if (await enqueue(job.type, job.payload, job.key)) queued++;
      else duplicates++;
    }

    const queueSummary = { ...summary, jobsExtraidos: jobs.length, enfileirados: queued, duplicados: duplicates, tipos: jobCounts };
    console.info('[webhook] fila atualizada', JSON.stringify(queueSummary));
    if (jobs.length) await log(null, 'info', 'webhook_jobs_enfileirados', JSON.stringify(queueSummary));

    res.sendStatus(200);
    const work = drain(handlers, { budgetMs: 20_000 })
      .then((processed) => console.info('[webhook] processamento da fila finalizado', JSON.stringify({ processed, elapsedMs: Date.now() - startedAt })))
      .catch((error) => console.error('[webhook] falha ao processar fila:', safeErrorMessage(error)));
    try { waitUntil(work); } catch { void work; }
  } catch (error) {
    console.error('[webhook] erro interno no endpoint:', safeErrorMessage(error));
    await log(null, 'error', 'webhook_erro_interno', safeErrorMessage(error));
    if (!res.headersSent) return res.sendStatus(500);
  }
});
