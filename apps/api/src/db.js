import { accountAccessSchema } from './account-access.js';
import { usageSchema } from './product-usage.js';
import { permissionSchema } from './account-permissions.js';
import pg from 'pg';
const { Pool } = pg;
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function migrate(db = pool) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'viewer',
      status TEXT NOT NULL DEFAULT 'active',
      totp_secret TEXT,
      two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS password_recovery (
      user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      version INTEGER NOT NULL, proof BYTEA NOT NULL, expires TIMESTAMPTZ NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, verified BOOLEAN NOT NULL DEFAULT FALSE
    );
    CREATE TABLE IF NOT EXISTS guest_restarts (
      id UUID PRIMARY KEY, owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cluster TEXT NOT NULL, node TEXT NOT NULL, kind TEXT NOT NULL, guest TEXT NOT NULL,
      name TEXT NOT NULL, reason TEXT NOT NULL, operation TEXT NOT NULL, task TEXT,
      phase TEXT NOT NULL DEFAULT 'submitting', power TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), stopped_since TIMESTAMPTZ,
      revision INTEGER NOT NULL DEFAULT 0, dismissed BOOLEAN NOT NULL DEFAULT FALSE
    );
    CREATE UNIQUE INDEX IF NOT EXISTS guest_restart_active ON guest_restarts(cluster,guest)
      WHERE phase NOT IN ('complete','failed','reviewed');
    CREATE INDEX IF NOT EXISTS guest_restart_owner ON guest_restarts(owner_id,cluster) WHERE NOT dismissed;
    CREATE TABLE IF NOT EXISTS owner_setup_link (
      singleton BOOLEAN PRIMARY KEY CHECK (singleton),
      token_digest TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL
    );
    ${usageSchema}
    ${accountAccessSchema}
    ${permissionSchema}
    ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_picture BYTEA;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS profile JSONB NOT NULL DEFAULT '{}';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS cluster_roles JSONB;
    ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_username_ci ON users(lower(username));
    DO $$
    DECLARE account RECORD; base TEXT; candidate TEXT; suffix INTEGER;
    BEGIN
      LOCK TABLE users IN EXCLUSIVE MODE;
      FOR account IN SELECT id,email FROM users WHERE username IS NULL ORDER BY created_at,id LOOP
        base := left(regexp_replace(lower(split_part(COALESCE(account.email,'user'),'@',1)), '[^a-z0-9_.-]', '_', 'g'),48);
        IF length(base)<3 THEN base := 'user_' || base; END IF;
        candidate := base; suffix := 1;
        WHILE EXISTS(SELECT 1 FROM users WHERE lower(username)=candidate) LOOP
          candidate := base || '_' || suffix; suffix := suffix+1;
        END LOOP;
        UPDATE users SET username=candidate WHERE id=account.id;
      END LOOP;
    END $$;
    ALTER TABLE users ALTER COLUMN username SET NOT NULL;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT NOT NULL DEFAULT -1;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_pending_secret TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_pending_expires TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ, device TEXT NOT NULL DEFAULT 'Browser'
    );
    ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions(user_id);
    CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, code_hash TEXT NOT NULL,
      PRIMARY KEY(user_id,code_hash)
    );
    CREATE TABLE IF NOT EXISTS mfa_login_challenges (
      token_hash TEXT PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_version INTEGER NOT NULL, remember BOOLEAN NOT NULL DEFAULT FALSE,
      expires_at TIMESTAMPTZ NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    );
    DELETE FROM mfa_login_challenges WHERE expires_at<NOW();
    DELETE FROM auth_sessions WHERE expires_at<NOW()-INTERVAL '30 days';
    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGSERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      user_id UUID,
      user_email TEXT,
      action TEXT NOT NULL,
      resource TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL,
      ip TEXT,
      request_id TEXT
    );
    ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS cluster_id TEXT NOT NULL DEFAULT 'default';
    CREATE INDEX IF NOT EXISTS audit_account_time ON audit_logs(cluster_id,user_id,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS audit_logs_cluster_time ON audit_logs(cluster_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS action_approvals (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL,
      provider TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      action TEXT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      phrase_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}
