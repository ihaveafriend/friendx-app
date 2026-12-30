import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createApp } from './server.mjs';
import { openTenantStore } from './tenant-store.mjs';
import { createIntrospectAuthenticator, createStagingDay1Chat } from './staging-server.mjs';

async function main() {
  const port = Number(process.env.PROD_API_PORT || 3965);
  const issuer = process.env.FRIEND_ID_ISSUER || 'https://id.friendx.top';
  const friendIdLoopback = process.env.FRIEND_ID_LOOPBACK || 'http://127.0.0.1:3935';
  const introspectTokenPath = process.env.FRIEND_ID_INTROSPECT_TOKEN_FILE || '/var/lib/friendx-app/friend-id-introspect.token';
  const day1TokenPath = process.env.DAY1_INTERNAL_TOKEN_FILE || '/var/lib/friendx-app/day1-internal.token';
  const dbPath = process.env.PROD_TENANT_DB || '/var/lib/friendx-app/day1-tenants.sqlite';
  const workerUrl = process.env.DAY1_TENANT_WORKER_URL || 'http://127.0.0.1:3966';

  const introspectionSecret = fs.readFileSync(introspectTokenPath, 'utf8').trim();
  const internalToken = fs.readFileSync(day1TokenPath, 'utf8').trim();
  if (!introspectionSecret || !internalToken) throw Error('required internal tokens missing');

  const store = openTenantStore(dbPath);
  const authenticate = createIntrospectAuthenticator({
    friendIdBase: friendIdLoopback,
    introspectionSecret,
  });
  const day1Chat = createStagingDay1Chat({ store, workerUrl, internalToken });

  const server = createApp({
    issuer,
    authenticate,
    ensureUserWorkspace: (args) => store.ensureUserWorkspace(args),
    getMembership: (args) => store.getMembership(args),
    loadPrivate: ({ kind, issuer: iss, workspace, subject }) => {
      if (kind === 'day1') return store.loadPrivateDay1({ issuer: iss, workspace, subject });
      if (kind === 'ideas') return store.listIdeas({ issuer: iss, workspace, subject }).map(r => ({ ...r, visibility: 'private' }));
      if (kind === 'tasks') return store.listTasks({ issuer: iss, workspace, subject }).map(r => ({ ...r, visibility: 'private' }));
      if (kind === 'agents') {
        const now = new Date().toISOString();
        return [
          { id: 'agent_day1', workspace_id: workspace, visibility: 'private', owner_sub: subject, name: 'Day1 教练', description: '你的随身个人顾问，帮你拆解目标、推进第一步、记住重要信息。', status: 'active', updated_at: now },
          { id: 'agent_news', workspace_id: workspace, visibility: 'private', owner_sub: subject, name: 'News 雷达', description: '每日精选 AI 与科技一手动态、关键表态与机会雷达。', status: 'active', updated_at: now },
          { id: 'agent_ideas', workspace_id: workspace, visibility: 'private', owner_sub: subject, name: '灵感整理助手', description: '随时记下闪念和项目想法，沉淀成可执行的下一步。', status: 'active', updated_at: now },
          { id: 'agent_tasks', workspace_id: workspace, visibility: 'private', owner_sub: subject, name: '行动清单助手', description: '把重要事项变成清晰待办，逐条完成。', status: 'active', updated_at: now },
        ];
      }
      return [];
    },
    day1Tenant: store,
    day1Chat,
    newsUpstream: process.env.NEWS_UPSTREAM_URL || 'http://127.0.0.1:18431/feed',
    dailyQuotaLimit: Number(process.env.DAILY_QUOTA_LIMIT || 20),
    deleteIdentityAccount: async (subject) => {
      const r = await fetch(friendIdLoopback + '/internal/accounts/delete', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + introspectionSecret,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ subject }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error('friend_id_delete_failed_' + r.status);
    },
    privateOrigins: ['https://friendx.top'],
    allowLoopbackOrigins: false,
    trustLoopbackProxy: true,
    subjectRateLimit: 40,
    chatRateLimit: 20,
  });

  server.listen(port, '127.0.0.1', () => {
    console.log('FriendX App API (prod) listening on 127.0.0.1:' + port + ' issuer=' + issuer);
  });
  const stop = () => server.close(() => { store.close(); process.exit(0); });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('Prod API startup failed:', e?.message || 'error');
    process.exit(1);
  });
}
