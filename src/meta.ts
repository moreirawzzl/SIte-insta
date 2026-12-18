import { config } from './config.js';

const G = () => 'https://graph.facebook.com/' + config.graphVersion;
export class MetaError extends Error {
  constructor(message: string, public status: number, public code?: number, public subcode?: number) { super(message); }
  get retryable() { return this.status === 0 || this.status >= 500 || this.status === 429 || [4, 17, 32, 613].includes(this.code ?? -1); }
  get tokenInvalid() { return this.code === 190; }
}
async function call(url: string, init: RequestInit = {}): Promise<any> {
  let res: Response;
  try { res = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) }); }
  catch (e: any) { throw new MetaError('Falha de rede: ' + e.message, 0); }
  const text = await res.text(); let json: any = {};
  try { json = JSON.parse(text); } catch {}
  if (!res.ok || json.error || json.error_message) { const er = json.error || {}; throw new MetaError(er.message || json.error_message || ('HTTP ' + res.status), res.status, er.code, er.error_subcode); }
  return json;
}
const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
export type InstagramAsset = { id: string; username: string; name?: string; profile_picture_url?: string; followers_count?: number };

// Facebook Login for Business — Unified Login.
export function authUrl(state: string) {
  if (!config.loginConfigId) throw new Error('META_LOGIN_CONFIG_ID não configurado na Vercel.');
  const p = new URLSearchParams({ client_id: config.appId, config_id: config.loginConfigId, redirect_uri: config.baseUrl + '/oauth/callback', response_type: 'code', state, display: 'popup', override_default_response_type: 'true', prompt: 'login' });
  return 'https://www.facebook.com/dialog/oauth?' + p.toString();
}
export async function exchangeCode(code: string): Promise<{ access_token: string; token_type?: string }> {
  const p = new URLSearchParams({ client_id: config.appId, client_secret: config.appSecret, redirect_uri: config.baseUrl + '/oauth/callback', code });
  return call(G() + '/oauth/access_token?' + p.toString());
}
export async function getAssignedInstagramAccounts(token: string): Promise<InstagramAsset[]> {
  // Este edge não aceita parâmetros; retorna nós IGUser com seus IDs.
  const result = await call(G() + '/me/assigned_instagram_accounts', { headers: bearer(token) });
  return (result.data ?? []).map((a: any) => ({ id: String(a.id), username: String(a.username ?? '') })).filter((a: InstagramAsset) => a.id);
}
export async function getProfile(token: string, igUserId: string) {
  const p = new URLSearchParams({ fields: 'id,username,name,profile_picture_url,followers_count' });
  return call(G() + '/' + encodeURIComponent(igUserId) + '?' + p.toString(), { headers: bearer(token) });
}
export async function getUserProfile(token: string, igsid: string) {
  const p = new URLSearchParams({ fields: 'username,name' });
  return call(G() + '/' + encodeURIComponent(igsid) + '?' + p.toString(), { headers: bearer(token) });
}
export async function listMedia(token: string, igUserId: string, limit = 50) {
  const p = new URLSearchParams({ fields: 'id,permalink,caption,timestamp', limit: String(limit) });
  const j = await call(G() + '/' + encodeURIComponent(igUserId) + '/media?' + p.toString(), { headers: bearer(token) });
  return (j.data ?? []) as { id: string; permalink?: string; caption?: string; timestamp?: string }[];
}

export async function sendAudio(token: string, igUserId: string, to: { comment_id: string } | { id: string }, url: string): Promise<{ message_id?: string }> {
  if (config.dryRun) return { message_id: 'dryrun_' + Date.now() };
  return call(G() + '/' + encodeURIComponent(igUserId) + '/messages', { method: 'POST', headers: { ...bearer(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ recipient: to, message: { attachment: { type: 'audio', payload: { url } } } }) });
}

export type InstagramPageAsset = {
  id: string;
  name?: string;
  access_token: string;
  tasks?: string[];
  instagram_business_account?: { id: string; username?: string };
};

export async function getAssignedPages(token: string): Promise<InstagramPageAsset[]> {
  const params = new URLSearchParams({ fields: 'id,name,access_token,tasks,instagram_business_account{id,username}', limit: '100' });
  const result = await call(G() + '/me/accounts?' + params.toString(), { headers: bearer(token) });
  return (result.data ?? []).filter((page: any) => page.id && page.access_token).map((page: any) => ({
    id: String(page.id),
    name: page.name ? String(page.name) : undefined,
    access_token: String(page.access_token),
    tasks: Array.isArray(page.tasks) ? page.tasks.map(String) : [],
    instagram_business_account: page.instagram_business_account?.id ? {
      id: String(page.instagram_business_account.id),
      username: page.instagram_business_account.username ? String(page.instagram_business_account.username) : undefined,
    } : undefined,
  }));
}

export async function sendText(pageToken: string, pageId: string, recipientId: string, text: string): Promise<{ message_id?: string; recipient_id?: string }> {
  if (config.dryRun) return { message_id: 'dryrun_' + Date.now(), recipient_id: recipientId };
  return call(G() + '/' + encodeURIComponent(pageId) + '/messages', {
    method: 'POST',
    headers: { ...bearer(pageToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { id: recipientId }, messaging_type: 'RESPONSE', message: { text } }),
  });
}

export async function markSeen(pageToken: string, pageId: string, recipientId: string): Promise<void> {
  if (config.dryRun) return;
  await call(G() + '/' + encodeURIComponent(pageId) + '/messages', {
    method: 'POST',
    headers: { ...bearer(pageToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { id: recipientId }, sender_action: 'mark_seen' }),
  });
}
