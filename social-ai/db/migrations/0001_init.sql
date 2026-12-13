-- MARE Social AI 初期スキーマ（Supabase 互換）
-- 全業務テーブルは org_id を持ち、RLS で組織間のデータを分離する。
-- auth.uid() / auth.users は Supabase が提供する（ローカル PGlite では db/local-auth-shim.sql が代替）。

-- gen_random_uuid() は Postgres 13 以降の標準関数（拡張不要）

-- ───────────────────────── 組織・ユーザー ─────────────────────────
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  plan text not null default 'internal',           -- Phase 4: プラン管理
  created_at timestamptz not null default now()
);

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  email text,
  created_at timestamptz not null default now()
);

create table public.memberships (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','approver','editor','viewer')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

-- RLS 用ヘルパー（security definer で memberships 自体の RLS 再帰を避ける）
create or replace function public.is_org_member(target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships m where m.org_id = target and m.user_id = auth.uid());
$$;

create or replace function public.has_org_role(target uuid, roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships m where m.org_id = target and m.user_id = auth.uid() and m.role = any(roles));
$$;

-- ───────────────────────── ブランド ─────────────────────────
create table public.brand_profiles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null unique references public.organizations(id) on delete cascade,
  brand_name text not null,
  concept text not null,                      -- 例: 地域と未来をつなぐ、価値の接続点
  philosophy jsonb not null default '[]',     -- 基本思想（文字列配列）
  vision text,
  colors jsonb not null default '{}',         -- {primary, secondary, accent, background, text}
  fonts jsonb not null default '{}',          -- {heading, body}
  logo_url text,
  tone text,                                  -- 文章トーン
  target_audience jsonb not null default '[]',
  goals jsonb not null default '[]',
  company_info jsonb not null default '{}',
  services jsonb not null default '[]',       -- [{key,name,summary,facts[]}]
  category_mix jsonb not null default '[]',   -- [{key,label,ratio}]
  theme_bank jsonb not null default '{}',     -- {category_key: [テーマ例]}
  updated_by uuid references public.users(id),
  updated_at timestamptz not null default now()
);

create table public.brand_guidelines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('banned_phrase','caution_phrase','required_rule','tone_rule','approved_fact','visual_rule')),
  content text not null,
  note text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.brand_guidelines (org_id, kind) where active;

-- ───────────────────────── エージェント ─────────────────────────
create table public.agents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  key text not null,                         -- orchestrator / brand / competitor ...
  name text not null,
  role_summary text not null,
  responsibilities jsonb not null default '[]',
  phase int not null default 1,
  enabled boolean not null default true,
  config jsonb not null default '{}',        -- モデル・effort 等の組織別設定
  created_at timestamptz not null default now(),
  unique (org_id, key)
);

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  agent_key text not null,
  workflow_run_id uuid,                      -- 同じワークフローの実行をまとめる
  parent_run_id uuid references public.agent_runs(id) on delete set null,
  status text not null check (status in ('queued','running','succeeded','failed','skipped')),
  mode text not null default 'live' check (mode in ('live','rule','offline')),  -- live=Claude, rule=決定的処理, offline=外部API未接続
  instruction text,
  input jsonb,
  output jsonb,
  error text,
  model text,
  input_tokens int,
  output_tokens int,
  web_searches int,
  cost_usd numeric(10,4),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  triggered_by uuid references public.users(id)
);
create index on public.agent_runs (org_id, started_at desc);
create index on public.agent_runs (org_id, agent_key, started_at desc);

-- ───────────────────────── 調査 ─────────────────────────
create table public.competitor_accounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  instagram_handle text,
  website text,
  segment text,                              -- DX支援 / 地方創生 / コンサル 等
  followers int,                             -- 公開情報で確認できた場合のみ
  followers_checked_at date,
  posting_frequency text,
  main_themes text,
  formats text,
  design_tendency text,
  differentiation text,
  notes text,
  source text not null default 'manual',     -- manual / web_research
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.competitor_posts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  competitor_id uuid not null references public.competitor_accounts(id) on delete cascade,
  post_url text,
  posted_on date,
  format text,
  theme text,
  hook text,
  public_reactions text,                     -- 公開されている反応数（取得できた範囲）
  why_it_works text,
  created_at timestamptz not null default now()
);

create table public.research_reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('competitor','trend','market','analytics')),
  title text not null,
  summary text not null,
  body jsonb not null default '{}',
  agent_run_id uuid references public.agent_runs(id) on delete set null,
  period_start date,
  period_end date,
  created_at timestamptz not null default now()
);

create table public.research_sources (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  report_id uuid not null references public.research_reports(id) on delete cascade,
  title text not null,
  url text not null,
  publisher text,
  published_at date,                         -- 不明なら null（古い情報を最新扱いしないため）
  retrieved_at timestamptz not null default now(),
  verified_in_search boolean not null default false  -- Web検索結果に実在したURLか
);

-- ───────────────────────── 戦略・企画・制作 ─────────────────────────
create table public.content_strategies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  period_type text not null check (period_type in ('week','month')),
  period_start date not null,
  period_end date not null,
  objectives jsonb not null default '[]',
  category_mix jsonb not null default '[]',
  posts_per_week int not null default 4,
  kpis jsonb not null default '[]',
  insights jsonb not null default '[]',
  summary text,
  agent_run_id uuid references public.agent_runs(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.content_ideas (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  strategy_id uuid references public.content_strategies(id) on delete set null,
  title text not null,
  category text not null,
  format text not null check (format in ('carousel','single','reel','story')),
  angle text,                                -- 切り口・伝えたいこと
  target text,
  series text,
  planned_date date,
  status text not null default 'idea' check (status in ('idea','in_production','done','dropped')),
  source text not null default 'agent',      -- agent / manual
  created_at timestamptz not null default now()
);
create index on public.content_ideas (org_id, planned_date);

create table public.content_posts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  idea_id uuid references public.content_ideas(id) on delete set null,
  title text not null,
  category text not null,
  format text not null,
  hook text,
  slides jsonb not null default '[]',        -- [{kind,heading,body,bullets[],note}]
  caption text not null default '',
  hashtags text[] not null default '{}',
  cta text,
  reel_script jsonb,                         -- リールの場合: {scenes:[...], narration, captions}
  story_text text,
  status text not null default 'draft' check (status in ('draft','checking','needs_revision','pending_approval','approved','rejected','scheduled','published','failed')),
  version int not null default 1,
  content_hash text,                         -- 承認時の内容ハッシュ（公開前照合用）
  generated_mode text not null default 'live',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.content_posts (org_id, status);

create table public.content_post_versions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  post_id uuid not null references public.content_posts(id) on delete cascade,
  version int not null,
  snapshot jsonb not null,
  reason text not null,                      -- generated / regenerated / edited / revised_by_feedback
  agent_run_id uuid references public.agent_runs(id) on delete set null,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  unique (post_id, version)
);

create table public.content_assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  post_id uuid not null references public.content_posts(id) on delete cascade,
  kind text not null check (kind in ('slide','background','image','video')),
  position int not null default 0,
  post_version int not null,
  width int not null default 1080,
  height int not null default 1350,
  render_spec jsonb,                         -- プログラム描画の入力（文字はここから配置）
  storage_path text,                         -- Supabase Storage / ローカル保存先
  generator text not null,                   -- programmatic / openai:<model> / upload
  prompt text,
  license text not null,                     -- 例: 自社生成 / OpenAI 規約に基づく生成物 / 素材名と利用条件
  is_current boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.content_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  post_id uuid not null references public.content_posts(id) on delete cascade,
  post_version int not null,
  kind text not null check (kind in ('rule','fact','brand')),
  passed boolean not null,
  score int,
  findings jsonb not null default '[]',      -- [{severity, field, excerpt, issue, suggestion, source_url}]
  agent_run_id uuid references public.agent_runs(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.content_approvals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  post_id uuid not null references public.content_posts(id) on delete cascade,
  post_version int not null,
  action text not null check (action in ('requested','approved','rejected','revision_requested')),
  comment text,
  content_hash text,
  actor_id uuid references public.users(id),
  actor_name text not null,
  created_at timestamptz not null default now()
);

-- ───────────────────────── 投稿・Instagram ─────────────────────────
create table public.instagram_accounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  ig_user_id text,
  username text,
  connection_status text not null default 'not_connected' check (connection_status in ('not_connected','connected','expired','error')),
  token_secret_ref text,                     -- トークン本体は保存しない（Vault / 環境変数名）
  token_expires_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.publishing_schedules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  post_id uuid not null references public.content_posts(id) on delete cascade,
  instagram_account_id uuid references public.instagram_accounts(id) on delete set null,
  scheduled_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','publishing','published','failed','canceled')),
  attempts int not null default 0,
  max_attempts int not null default 3,
  approved_hash text not null,
  ig_media_id text,
  permalink text,
  created_at timestamptz not null default now()
);

create table public.publishing_logs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  schedule_id uuid references public.publishing_schedules(id) on delete set null,
  post_id uuid references public.content_posts(id) on delete set null,
  level text not null check (level in ('info','warn','error')),
  message text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

create table public.instagram_insights (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  post_id uuid references public.content_posts(id) on delete set null,
  ig_media_id text,
  captured_at timestamptz not null default now(),
  reach int, impressions int, saves int, shares int, likes int, comments int,
  profile_visits int, follows int,
  raw jsonb
);

create table public.analytics_reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  period_type text not null check (period_type in ('week','month')),
  period_start date not null,
  period_end date not null,
  metrics jsonb not null default '{}',
  findings jsonb not null default '[]',
  recommendations jsonb not null default '[]',
  agent_run_id uuid references public.agent_runs(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null,                        -- approval_request / error / inquiry / report
  title text not null,
  body text,
  link text,
  channel text not null default 'in_app' check (channel in ('in_app','line','email')),
  delivered boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.system_settings (
  org_id uuid not null references public.organizations(id) on delete cascade,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (org_id, key)
);

-- ───────────────────────── 整合性ルール ─────────────────────────
-- 承認済み（内容ハッシュ一致）の投稿以外は予約できない
create or replace function public.guard_schedule_requires_approval() returns trigger
language plpgsql as $$
declare p record;
begin
  select status, content_hash, org_id into p from public.content_posts where id = new.post_id;
  if p is null or p.org_id <> new.org_id then raise exception 'post not found in organization'; end if;
  if p.status not in ('approved','scheduled') then raise exception '承認済みでない投稿は予約できません (status=%)', p.status; end if;
  if p.content_hash is null or p.content_hash <> new.approved_hash then raise exception '承認後に内容が変更されています。再承認が必要です'; end if;
  return new;
end $$;
create trigger trg_schedule_requires_approval before insert on public.publishing_schedules
  for each row execute function public.guard_schedule_requires_approval();

-- 承認履歴は追記のみ
create or replace function public.forbid_change() returns trigger language plpgsql as $$
begin raise exception '承認履歴は変更・削除できません'; end $$;
create trigger trg_approvals_append_only before update or delete on public.content_approvals
  for each row execute function public.forbid_change();

-- ───────────────────────── RLS ─────────────────────────
alter table public.organizations enable row level security;
alter table public.users enable row level security;
alter table public.memberships enable row level security;

create policy org_select on public.organizations for select using (public.is_org_member(id));
create policy org_update on public.organizations for update using (public.has_org_role(id, array['owner']));
create policy users_self on public.users for select using (id = auth.uid() or exists (
  select 1 from public.memberships a join public.memberships b on a.org_id = b.org_id
  where a.user_id = auth.uid() and b.user_id = public.users.id));
create policy users_update_self on public.users for update using (id = auth.uid());
create policy memberships_select on public.memberships for select using (public.is_org_member(org_id));
create policy memberships_manage on public.memberships for all
  using (public.has_org_role(org_id, array['owner','admin']))
  with check (public.has_org_role(org_id, array['owner','admin']));

-- 業務テーブル共通: メンバーは参照、editor 以上は作成・更新、admin 以上は削除
do $$
declare t text;
begin
  foreach t in array array[
    'brand_profiles','brand_guidelines','agents','agent_runs','competitor_accounts','competitor_posts',
    'research_reports','research_sources','content_strategies','content_ideas','content_posts',
    'content_post_versions','content_assets','content_checks','instagram_accounts','publishing_schedules',
    'publishing_logs','instagram_insights','analytics_reports','notifications','system_settings']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (public.is_org_member(org_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert with check (public.has_org_role(org_id, array[''owner'',''admin'',''approver'',''editor'']))', t || '_insert', t);
    execute format('create policy %I on public.%I for update using (public.has_org_role(org_id, array[''owner'',''admin'',''approver'',''editor''])) with check (public.has_org_role(org_id, array[''owner'',''admin'',''approver'',''editor'']))', t || '_update', t);
    execute format('create policy %I on public.%I for delete using (public.has_org_role(org_id, array[''owner'',''admin'']))', t || '_delete', t);
  end loop;
end $$;

-- ブランド方針の変更は owner/admin のみ（エージェントは提案のみ）
drop policy brand_profiles_update on public.brand_profiles;
create policy brand_profiles_update on public.brand_profiles for update
  using (public.has_org_role(org_id, array['owner','admin'])) with check (public.has_org_role(org_id, array['owner','admin']));
drop policy brand_guidelines_insert on public.brand_guidelines;
create policy brand_guidelines_insert on public.brand_guidelines for insert with check (public.has_org_role(org_id, array['owner','admin']));
drop policy brand_guidelines_update on public.brand_guidelines;
create policy brand_guidelines_update on public.brand_guidelines for update
  using (public.has_org_role(org_id, array['owner','admin'])) with check (public.has_org_role(org_id, array['owner','admin']));

-- 承認履歴: 参照はメンバー、追加は承認権限者のみ（ただし 'requested' は editor も可）
alter table public.content_approvals enable row level security;
create policy content_approvals_select on public.content_approvals for select using (public.is_org_member(org_id));
create policy content_approvals_insert on public.content_approvals for insert with check (
  (action = 'requested' and public.has_org_role(org_id, array['owner','admin','approver','editor']))
  or (action <> 'requested' and public.has_org_role(org_id, array['owner','admin','approver']))
);
