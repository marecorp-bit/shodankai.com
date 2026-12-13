-- ローカル（PGlite）専用: Supabase の auth スキーマの最小代替。Supabase には適用しない。
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
