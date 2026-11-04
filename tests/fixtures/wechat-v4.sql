
CREATE TABLE platform_wechat_transactions (
  id uuid PRIMARY KEY,
  state_hash text NOT NULL UNIQUE,
  flow text NOT NULL CHECK(flow IN ('qr_connect','embedded')),
  lang text NOT NULL CHECK(lang IN ('cn','en')),
  purpose text NOT NULL CHECK(purpose IN ('login','bind')),
  bind_user_id uuid REFERENCES platform_users(id),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','consumed','expired','cancelled')),
  code_fingerprint text,
  open_id text,
  union_id text,
  nickname text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  resolved_at timestamptz
);
CREATE INDEX platform_wechat_transactions_pending ON platform_wechat_transactions(status,expires_at);
CREATE TABLE platform_wechat_logins (
  open_id text NOT NULL,
  union_id text,
  display_name text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (open_id,union_id)
);