-- チャット用の表を追加する（2026-12-20 の更新）。SQL Editor に全部貼り付けて「Run」。何度実行しても大丈夫。
create table if not exists public.team_messages (
  id bigserial primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  author uuid references public.profiles(id) on delete set null,
  author_name text not null default '',
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists team_messages_team on public.team_messages(team_id, id desc);
alter table public.team_messages enable row level security;
revoke all on public.team_messages from anon, authenticated;
grant select, insert, delete on public.team_messages to authenticated;
grant usage, select on sequence public.team_messages_id_seq to authenticated;

drop policy if exists p_msg_read on public.team_messages;
create policy p_msg_read on public.team_messages for select to authenticated using (public.is_member(team_id));
drop policy if exists p_msg_add on public.team_messages;
create policy p_msg_add on public.team_messages for insert to authenticated with check (public.is_member(team_id) and author = auth.uid());
drop policy if exists p_msg_del on public.team_messages;
create policy p_msg_del on public.team_messages for delete to authenticated using (public.is_member(team_id) and (author = auth.uid() or public.is_owner(team_id)));

-- 名前はサーバー側で入れる（他人を名乗れないように）
create or replace function public.tr_msg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author := auth.uid();
  new.author_name := coalesce((select display_name from profiles where id = auth.uid()), '');
  new.created_at := now();
  return new;
end $$;
drop trigger if exists tr_msg on public.team_messages;
create trigger tr_msg before insert on public.team_messages for each row execute function public.tr_msg();

-- 表示名を変えたら、過去の発言の名前も変える
create or replace function public.set_display_name(p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare n text := trim(p_name);
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if char_length(n) not between 1 and 20 then raise exception 'bad_name'; end if;
  perform set_config('rp.internal', 'on', true);
  update profiles set display_name = n where id = auth.uid();
  update team_members set name = n where user_id = auth.uid();
  update team_runs set author_name = n where author = auth.uid();
  update team_messages set author_name = n where author = auth.uid();
  perform set_config('rp.internal', 'off', true);
end $$;

-- 新しい発言をすぐ届ける（Realtime）。使えない環境では何もしない
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'team_messages') then
    alter publication supabase_realtime add table public.team_messages;
  end if;
end $$;
