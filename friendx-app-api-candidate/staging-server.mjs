import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createApp } from './server.mjs';
import { openTenantStore } from './tenant-store.mjs';

export function createStagingDay1Chat({ store, workerUrl, internalToken, fetcher = fetch }) {
  return async function day1Chat({ issuer, subject, workspace, userMessage, conversationId, signal, emit }) {
    let conv;
    if (conversationId) {
      conv = store.getConversation({ issuer, workspace, subject, conversationId });
      if (!conv) throw { code: 404 };
    } else {
      const existing = store.listConversations({ issuer, workspace, subject, limit: 1 });
      conv = existing[0] || store.createConversation({ issuer, workspace, subject, title: userMessage.slice(0, 24) });
    }

    const histData = store.listMessages({ issuer, workspace, subject, conversationId: conv.id, limit: 30 });
    const history = (histData?.messages || []).map((m) => ({ role: m.role, content: m.content }));
    const memories = store.listMemories({ issuer, workspace, subject, limit: 30 }).map((m) => ({
      id: m.id,
      category: m.category,
      fact: m.fact,
    }));

    const resp = await fetcher(new URL('/internal/v1/tenant/chat/stream', workerUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'X-Internal-Service-Token': internalToken,
      },
      body: JSON.stringify({
        message: userMessage,
        history,
        memories,
        advisor_name: 'Day1 教练',
      }),
      signal,
    });
    if (!resp.ok || !resp.body) throw { code: 502 };

    const decoder = new TextDecoder();
    let buf = '';
    let donePayload = null;
    for await (const chunk of resp.body) {
      buf += decoder.decode(chunk, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() || '';
      for (const part of parts) {
        const line = part.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        let ev;
        try { ev = JSON.parse(line.slice(6)); } catch { continue; }
        if (ev.type === 'status') {
          emit({ type: 'status', stage: ev.stage, text: ev.text });
        } else if (ev.type === 'done' && ev.payload && typeof ev.payload.reply === 'string') {
          donePayload = ev.payload;
        } else if (ev.type === 'error') {
          emit({ type: 'error', status: ev.status || 502, detail: ev.detail || '对话失败' });
          return;
        }
      }
    }
    if (!donePayload) throw { code: 502 };

    const saved = store.appendTurn({
      issuer,
      workspace,
      subject,
      conversationId: conv.id,
      userText: userMessage,
      assistantText: donePayload.reply,
      capturedMemories: Array.isArray(donePayload.captured_memories) ? donePayload.captured_memories : [],
    });

    emit({
      type: 'done',
      payload: {
        conversation_id: conv.id,
        workspace_id: workspace,
        user_message_id: saved?.user_message_id,
        assistant_message_id: saved?.assistant_message_id,
        provider: donePayload.provider,
        model: donePayload.model,
        reply: donePayload.reply,
        captured_memories: saved?.saved_memories || [],
        search_sources: Array.isArray(donePayload.search_sources) ? donePayload.search_sources : [],
      },
    });
  };
}

export function createIntrospectAuthenticator({ friendIdBase, introspectionSecret, fetcher = fetch }) {
  return async function authenticate(token) {
    const r = await fetcher(new URL('/internal/introspect', friendIdBase), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + introspectionSecret,
      },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const data = await r.json();
    if (!data || data.active !== true) return null;
    return {
      iss: data.iss,
      sub: data.sub,
      aud: data.aud,
      exp: data.exp,
      scopes: Array.isArray(data.scopes) ? data.scopes : [],
      nickname: data.nickname || '',
    };
  };
}

async function main() {
  const port = Number(process.env.STAGING_API_PORT || 14003);
  const friendIdConfigPath = process.env.FRIEND_ID_CONFIG || '/var/lib/friendx-app-staging/friend-id-staging.json';
  const dbPath = process.env.STAGING_TENANT_DB || '/var/lib/friendx-app-staging/day1-tenants.sqlite';
  const workerUrl = process.env.DAY1_TENANT_WORKER_URL || 'http://127.0.0.1:14020';
  const internalToken = (process.env.DAY1_TENANT_INTERNAL_TOKEN || '').trim();
  const previewPort = Number(process.env.STAGING_PREVIEW_PORT || 14004);

  if (!internalToken) throw Error('DAY1_TENANT_INTERNAL_TOKEN is required');
  const fidCfg = JSON.parse(fs.readFileSync(friendIdConfigPath, 'utf8'));
  if (!fidCfg.introspection_secret) throw Error('introspection_secret missing in Friend ID staging config');

  const store = openTenantStore(dbPath);
  const authenticate = createIntrospectAuthenticator({
    friendIdBase: fidCfg.issuer,
    introspectionSecret: fidCfg.introspection_secret,
  });
  const day1Chat = createStagingDay1Chat({ store, workerUrl, internalToken });

  const server = createApp({
    issuer: fidCfg.issuer,
    authenticate,
    ensureUserWorkspace: (args) => store.ensureUserWorkspace(args),
    getMembership: (args) => store.getMembership(args),
    loadPrivate: ({ kind, issuer, workspace, subject }) => {
      if (kind === 'day1') return store.loadPrivateDay1({ issuer, workspace, subject });
      return [];
    },
    day1Tenant: store,
    day1Chat,
    privateOrigins: ['http://127.0.0.1:' + previewPort, 'http://localhost:' + previewPort],
    allowLoopbackOrigins: true,
  });

  server.listen(port, '127.0.0.1', () => {
    console.log('FriendX App API (staging) listening on 127.0.0.1:' + port + ' issuer=' + fidCfg.issuer);
  });
  const stop = () => server.close(() => { store.close(); process.exit(0); });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('Staging API startup failed:', e?.message || 'error');
    process.exit(1);
  });
}
