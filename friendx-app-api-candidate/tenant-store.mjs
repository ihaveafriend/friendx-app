import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';

const DEFAULT_SCOPES = ['day1:read', 'day1:chat'];
const VALID_CATEGORIES = new Set(['profile', 'project', 'pitfall', 'rule']);
const nowIso = () => new Date().toISOString();

export function personalWorkspaceId(issuer, subject) {
  const digest = createHash('sha256').update(issuer + '|' + subject).digest('hex').slice(0, 16);
  return 'ws_' + digest;
}

export function openTenantStore(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec([
    "PRAGMA journal_mode = WAL;",
    "PRAGMA synchronous = FULL;",
    "PRAGMA foreign_keys = ON;",
    "PRAGMA busy_timeout = 5000;",
    "CREATE TABLE IF NOT EXISTS users (issuer TEXT NOT NULL, subject TEXT NOT NULL, nickname TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (issuer, subject));",
    "CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, type TEXT NOT NULL DEFAULT 'personal', name TEXT NOT NULL DEFAULT '个人空间', owner_issuer TEXT NOT NULL, owner_sub TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY (owner_issuer, owner_sub) REFERENCES users(issuer, subject));",
    "CREATE TABLE IF NOT EXISTS memberships (workspace_id TEXT NOT NULL, issuer TEXT NOT NULL, subject TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'owner', scopes_json TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, PRIMARY KEY (workspace_id, issuer, subject), FOREIGN KEY (workspace_id) REFERENCES workspaces(id), FOREIGN KEY (issuer, subject) REFERENCES users(issuer, subject));",
    "CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, issuer TEXT NOT NULL, workspace_id TEXT NOT NULL, owner_sub TEXT NOT NULL, title TEXT NOT NULL DEFAULT '新对话', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);",
    "CREATE INDEX IF NOT EXISTS idx_conv_tenant ON conversations(issuer, workspace_id, owner_sub, updated_at DESC);",
    "CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, issuer TEXT NOT NULL, workspace_id TEXT NOT NULL, owner_sub TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE);",
    "CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversation_id, issuer, workspace_id, owner_sub, created_at ASC);",
    "CREATE TABLE IF NOT EXISTS memories (id TEXT PRIMARY KEY, issuer TEXT NOT NULL, workspace_id TEXT NOT NULL, owner_sub TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'profile', fact TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);",
    "CREATE INDEX IF NOT EXISTS idx_mem_tenant ON memories(issuer, workspace_id, owner_sub, status);",
    "CREATE TABLE IF NOT EXISTS usage_events (id TEXT PRIMARY KEY, issuer TEXT NOT NULL, workspace_id TEXT NOT NULL, owner_sub TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL);"
  ].join('\n'));

  const upsertUser = db.prepare("INSERT INTO users (issuer, subject, nickname, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?) ON CONFLICT(issuer, subject) DO UPDATE SET nickname = CASE WHEN excluded.nickname != '' THEN excluded.nickname ELSE users.nickname END, updated_at = excluded.updated_at");
  const readUser = db.prepare("SELECT issuer, subject, nickname, status, created_at, updated_at FROM users WHERE issuer = ? AND subject = ?");
  const insertWorkspace = db.prepare("INSERT OR IGNORE INTO workspaces (id, type, name, owner_issuer, owner_sub, created_at) VALUES (?, 'personal', '个人空间', ?, ?, ?)");
  const insertMembership = db.prepare("INSERT OR IGNORE INTO memberships (workspace_id, issuer, subject, role, scopes_json, active, created_at) VALUES (?, ?, ?, 'owner', ?, 1, ?)");
  const listWorkspaces = db.prepare("SELECT w.id, w.type, w.name, m.role, m.scopes_json, m.active, w.created_at FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.issuer = ? AND m.subject = ? AND m.active = 1 ORDER BY w.created_at ASC");
  const readMembership = db.prepare("SELECT m.workspace_id, m.issuer, m.subject, m.role, m.scopes_json, m.active, u.status AS user_status FROM memberships m JOIN users u ON u.issuer = m.issuer AND u.subject = m.subject WHERE m.workspace_id = ? AND m.issuer = ? AND m.subject = ?");

  function ensureUserWorkspace({ issuer, subject, nickname = '' }) {
    const t = nowIso();
    const wsId = personalWorkspaceId(issuer, subject);
    db.exec('BEGIN IMMEDIATE');
    try {
      upsertUser.run(issuer, subject, nickname || '', t, t);
      insertWorkspace.run(wsId, issuer, subject, t);
      insertMembership.run(wsId, issuer, subject, JSON.stringify(DEFAULT_SCOPES), t);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    const user = readUser.get(issuer, subject);
    const workspaces = listWorkspaces.all(issuer, subject).map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      role: r.role,
      scopes: JSON.parse(r.scopes_json),
      created_at: r.created_at,
    }));
    return { user, personal_workspace_id: wsId, workspaces };
  }

  function getMembership({ issuer, subject, workspace }) {
    if (workspace === personalWorkspaceId(issuer, subject)) {
      ensureUserWorkspace({ issuer, subject });
    }
    const row = readMembership.get(workspace, issuer, subject);
    if (!row || row.active !== 1 || row.user_status !== 'active') return null;
    return {
      workspace_id: row.workspace_id,
      issuer: row.issuer,
      subject: row.subject,
      role: row.role,
      scopes: JSON.parse(row.scopes_json),
      active: true,
    };
  }

  function listConversations({ issuer, workspace, subject, limit = 30 }) {
    return db.prepare("SELECT id, workspace_id, title, created_at, updated_at FROM conversations WHERE issuer = ? AND workspace_id = ? AND owner_sub = ? ORDER BY updated_at DESC LIMIT ?").all(issuer, workspace, subject, Math.min(Math.max(1, limit), 100));
  }

  function getConversation({ issuer, workspace, subject, conversationId }) {
    return db.prepare("SELECT id, workspace_id, title, created_at, updated_at FROM conversations WHERE id = ? AND issuer = ? AND workspace_id = ? AND owner_sub = ?").get(conversationId, issuer, workspace, subject) || null;
  }

  function createConversation({ issuer, workspace, subject, title = '新对话' }) {
    const id = 'conv_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const t = nowIso();
    const cleanTitle = String(title || '新对话').trim().slice(0, 60) || '新对话';
    db.prepare("INSERT INTO conversations (id, issuer, workspace_id, owner_sub, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, issuer, workspace, subject, cleanTitle, t, t);
    return { id, workspace_id: workspace, title: cleanTitle, created_at: t, updated_at: t };
  }

  function listMessages({ issuer, workspace, subject, conversationId, limit = 50 }) {
    const conv = getConversation({ issuer, workspace, subject, conversationId });
    if (!conv) return null;
    const rows = db.prepare("SELECT id, conversation_id, role, content, created_at FROM messages WHERE conversation_id = ? AND issuer = ? AND workspace_id = ? AND owner_sub = ? ORDER BY created_at ASC, rowid ASC LIMIT ?").all(conversationId, issuer, workspace, subject, Math.min(Math.max(1, limit), 100));
    return { conversation: conv, messages: rows };
  }

  function appendTurn({ issuer, workspace, subject, conversationId, userText, assistantText, capturedMemories = [] }) {
    const conv = getConversation({ issuer, workspace, subject, conversationId });
    if (!conv) return null;
    const t1 = nowIso();
    const t2 = new Date(Date.now() + 1).toISOString();
    const userMsgId = 'msg_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const asstMsgId = 'msg_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const savedMemories = [];

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("INSERT INTO messages (id, conversation_id, issuer, workspace_id, owner_sub, role, content, created_at) VALUES (?, ?, ?, ?, ?, 'user', ?, ?)").run(userMsgId, conversationId, issuer, workspace, subject, userText, t1);
      db.prepare("INSERT INTO messages (id, conversation_id, issuer, workspace_id, owner_sub, role, content, created_at) VALUES (?, ?, ?, ?, ?, 'assistant', ?, ?)").run(asstMsgId, conversationId, issuer, workspace, subject, assistantText, t2);
      db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ? AND issuer = ? AND workspace_id = ? AND owner_sub = ?").run(t2, conversationId, issuer, workspace, subject);

      for (const m of capturedMemories.slice(0, 3)) {
        const fact = String(m?.fact || '').trim().slice(0, 300);
        if (!fact) continue;
        const cat = VALID_CATEGORIES.has(m?.category) ? m.category : 'profile';
        const existing = db.prepare("SELECT id FROM memories WHERE issuer = ? AND workspace_id = ? AND owner_sub = ? AND status = 'active' AND fact = ?").get(issuer, workspace, subject, fact);
        if (existing) continue;
        const memId = 'mem_' + randomUUID().replace(/-/g, '').slice(0, 16);
        db.prepare("INSERT INTO memories (id, issuer, workspace_id, owner_sub, category, fact, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)").run(memId, issuer, workspace, subject, cat, fact, t2, t2);
        savedMemories.push({ id: memId, category: cat, fact });
      }

      db.prepare("INSERT INTO usage_events (id, issuer, workspace_id, owner_sub, kind, created_at) VALUES (?, ?, ?, ?, 'day1_chat', ?)").run('use_' + randomUUID().replace(/-/g, '').slice(0, 16), issuer, workspace, subject, t2);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { user_message_id: userMsgId, assistant_message_id: asstMsgId, saved_memories: savedMemories };
  }

  function listMemories({ issuer, workspace, subject, limit = 50 }) {
    return db.prepare("SELECT id, category, fact, status, created_at, updated_at FROM memories WHERE issuer = ? AND workspace_id = ? AND owner_sub = ? AND status = 'active' ORDER BY updated_at DESC LIMIT ?").all(issuer, workspace, subject, Math.min(Math.max(1, limit), 100));
  }

  function deleteMemory({ issuer, workspace, subject, memoryId }) {
    const res = db.prepare("DELETE FROM memories WHERE id = ? AND issuer = ? AND workspace_id = ? AND owner_sub = ?").run(memoryId, issuer, workspace, subject);
    return res.changes === 1;
  }

  function loadPrivateDay1({ issuer, workspace, subject }) {
    const convs = listConversations({ issuer, workspace, subject, limit: 30 });
    return convs.map((c) => ({
      id: c.id,
      workspace_id: workspace,
      visibility: 'private',
      owner_sub: subject,
      title: c.title,
      body: 'conversation',
      status: 'active',
      created_at: c.created_at,
      updated_at: c.updated_at,
    }));
  }

  return {
    ensureUserWorkspace,
    getMembership,
    listConversations,
    getConversation,
    createConversation,
    listMessages,
    appendTurn,
    listMemories,
    deleteMemory,
    loadPrivateDay1,
    close() {
      db.close();
    },
  };
}
