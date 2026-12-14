-- Phase 2: Instagram 自動公開
-- トークンは APP_SECRET（環境変数）で AES-256-GCM 暗号化して保存する（60日ごとの更新結果を保持するため）。
alter table public.instagram_accounts
  add column if not exists token_encrypted text,
  add column if not exists token_updated_at timestamptz,
  add column if not exists account_type text,
  add column if not exists last_checked_at timestamptz,
  add column if not exists last_error text;

alter table public.publishing_schedules
  add column if not exists next_attempt_at timestamptz,
  add column if not exists last_error text,
  add column if not exists container_id text,
  add column if not exists published_at timestamptz;

create index if not exists publishing_schedules_due on public.publishing_schedules (status, scheduled_at);

-- 予約中の投稿は内容を変更できない（承認時の内容のまま公開するため）
create or replace function public.guard_post_locked() returns trigger language plpgsql as $$
begin
  if old.status in ('scheduled','published') and (new.slides is distinct from old.slides or new.caption is distinct from old.caption
     or new.hashtags is distinct from old.hashtags or new.title is distinct from old.title) then
    raise exception '予約済み・公開済みの投稿は内容を変更できません';
  end if;
  return new;
end $$;
drop trigger if exists trg_post_locked on public.content_posts;
create trigger trg_post_locked before update on public.content_posts for each row execute function public.guard_post_locked();
