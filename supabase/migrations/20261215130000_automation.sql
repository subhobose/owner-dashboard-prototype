-- Automatic messages and Google Drive video storage, kept as free as possible.
--
-- * Videos go to a Google Drive the business owns (a storage Google account, connected once by
--   an admin). The server keeps only a refresh token for Google's narrowest Drive permission
--   (drive.file: files this site made) and permission to send email from that account.
-- * Owners get emails from that Google account when a booking is paid, a visit is set, the
--   walkthrough video is ready and the report is ready.
-- * Inspectors get a Telegram message from the business's own bot, with their visit and their
--   private upload link, when a visit is assigned or moved. Telegram bots cost nothing.
--
-- Everything is queued in public.notifications by triggers, and the "integrations" server
-- function sends the queue: right away through pg_net, and again every 10 minutes through
-- pg_cron for anything that failed.

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ---------- Private settings, readable only by the server functions ----------
create table if not exists public.app_config (
  key    text primary key,
  value  text
);
alter table public.app_config enable row level security;   -- no policies: server functions only
revoke all on public.app_config from anon, authenticated;
-- notify_secret: the queue sender checks it. functions_url: where the server functions live.
insert into public.app_config (key, value)
values ('notify_secret', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;

-- The connected storage Google account. One row.
create table if not exists public.google_link (
  id             integer primary key default 1 check (id = 1),
  email          text not null,
  refresh_token  text not null,
  folder_id      text,                    -- the "mamaBARI videos" folder the site made
  scopes         text,
  connected_at   timestamptz not null default now(),
  connected_by   uuid references public.profiles (id) on delete set null
);
alter table public.google_link enable row level security;
revoke all on public.google_link from anon, authenticated;

-- One-time values that tie Google's answer back to the admin who pressed Connect.
create table if not exists public.oauth_states (
  state       text primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);
alter table public.oauth_states enable row level security;
revoke all on public.oauth_states from anon, authenticated;

-- The plain key of each inspector's phone link, so their link can go out in their messages.
-- inspector_links is already unreadable from browsers.
alter table public.inspector_links add column if not exists link_key text;

-- How to reach each inspector. Admins only: owners never see these.
create table if not exists public.inspector_contacts (
  inspector_id      uuid primary key references public.inspectors (id) on delete cascade,
  telegram_chat_id  bigint,
  telegram_name     text,
  telegram_code     text unique,           -- in the inspector's one-time "start" link to the bot
  telegram_linked_at timestamptz,
  email             text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  updated_at        timestamptz not null default now()
);
alter table public.inspector_contacts enable row level security;
revoke all on public.inspector_contacts from anon;
grant select, insert, update on public.inspector_contacts to authenticated;
drop policy if exists "admin manages inspector contacts" on public.inspector_contacts;
create policy "admin manages inspector contacts" on public.inspector_contacts for all
  using (public.is_admin()) with check (public.is_admin());

-- ---------- Videos: which storage holds each one ----------
alter table public.visit_videos add column if not exists storage text not null default 's3';
alter table public.visit_videos drop constraint if exists visit_videos_storage_check;
alter table public.visit_videos add constraint visit_videos_storage_check check (storage in ('s3', 'drive'));
alter table public.visit_videos add column if not exists drive_file_id text;
alter table public.visit_videos add column if not exists shared_with text;     -- the owner's address it's shared with
alter table public.visit_videos add column if not exists share_error text;     -- why sharing with the owner failed

-- An upload in progress to Drive. The session address lets anyone holding it add bytes, so it
-- stays here, out of browsers' reach, and goes only to the inspector who started it.
create table if not exists public.drive_uploads (
  video_id     uuid primary key references public.visit_videos (id) on delete cascade,
  session_url  text not null,
  total_bytes  bigint not null check (total_bytes > 0),
  created_at   timestamptz not null default now()
);
alter table public.drive_uploads enable row level security;
revoke all on public.drive_uploads from anon, authenticated;

-- ---------- The message queue ----------
create table if not exists public.notifications (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('booking_paid', 'visit_set', 'visit_assigned', 'video_ready', 'report_ready')),
  booking_id    uuid references public.bookings (id) on delete cascade,
  inspector_id  uuid references public.inspectors (id) on delete cascade,
  dedupe_key    text not null unique,      -- the same news is never queued twice
  status        text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  channel       text,                      -- email or telegram, once sent
  sent_to       text,                      -- an email address, or "Telegram"
  attempts      integer not null default 0,
  claimed_at    timestamptz,               -- when a sender took it
  last_error    text,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);
create index if not exists notifications_due on public.notifications (status, created_at);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
drop policy if exists "admin reads notifications" on public.notifications;
create policy "admin reads notifications" on public.notifications for select using (public.is_admin());

-- Asks the sender to run now. Quietly does nothing until the functions address is known.
create or replace function public.kick_notifications() returns void
language plpgsql security definer set search_path = public as $$
declare url text; secret text;
begin
  select value into url from public.app_config where key = 'functions_url';
  select value into secret from public.app_config where key = 'notify_secret';
  if url is null or secret is null then return; end if;
  perform net.http_post(
    url := url || '/integrations',
    body := '{"action":"send_queue"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', secret),
    timeout_milliseconds := 30000);
exception when others then
  raise warning 'kick_notifications: %', sqlerrm;   -- never block the change that queued a message
end $$;
revoke execute on function public.kick_notifications() from public, anon, authenticated;

create or replace function public.queue_notification(p_kind text, p_booking uuid, p_inspector uuid, p_key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (kind, booking_id, inspector_id, dedupe_key)
  values (p_kind, p_booking, p_inspector, p_key)
  on conflict (dedupe_key) do nothing;
end $$;
revoke execute on function public.queue_notification(text, uuid, uuid, text) from public, anon, authenticated;

create or replace function public.notifications_kick_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.kick_notifications();
  return null;
end $$;
drop trigger if exists notifications_kick on public.notifications;
create trigger notifications_kick after insert on public.notifications
  for each statement execute function public.notifications_kick_trigger();

-- Bookings: paid, visit set or moved, inspector assigned or changed, report ready.
create or replace function public.bookings_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare slot text;
begin
  slot := coalesce(new.visit_at::text, new.visit_date::text || ' ' || new.time_slot);
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') and new.paid_at is not null then
    perform public.queue_notification('booking_paid', new.id, null, 'paid:' || new.id);
  end if;
  if new.status in ('paid', 'scheduled') and new.inspector_id is not null and (tg_op = 'INSERT'
      or old.inspector_id is distinct from new.inspector_id or old.visit_date is distinct from new.visit_date
      or old.time_slot is distinct from new.time_slot or old.visit_at is distinct from new.visit_at
      or old.status not in ('paid', 'scheduled')) then
    perform public.queue_notification('visit_assigned', new.id, new.inspector_id,
      'assigned:' || new.id || ':' || new.inspector_id || ':' || slot);
    perform public.queue_notification('visit_set', new.id, new.inspector_id,
      'set:' || new.id || ':' || new.inspector_id || ':' || slot);
  end if;
  if new.status = 'report_ready' and (tg_op = 'INSERT' or old.status is distinct from 'report_ready') then
    perform public.queue_notification('report_ready', new.id, null, 'report:' || new.id);
  end if;
  return null;
end $$;
drop trigger if exists bookings_notify on public.bookings;
create trigger bookings_notify after insert or update on public.bookings
  for each row execute function public.bookings_notify();

-- Videos: the first walkthrough of a visit that's ready.
create or replace function public.videos_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'ready' and (tg_op = 'INSERT' or old.status is distinct from 'ready') then
    perform public.queue_notification('video_ready', new.booking_id, null, 'video:' || new.booking_id);
  end if;
  return null;
end $$;
drop trigger if exists videos_notify on public.visit_videos;
create trigger videos_notify after insert or update of status on public.visit_videos
  for each row execute function public.videos_notify();

-- Anything that failed gets another go every 10 minutes (up to 5 tries, set by the sender).
do $$
begin
  perform cron.unschedule('mamabari-send-queue') where exists (select 1 from cron.job where jobname = 'mamabari-send-queue');
  perform cron.schedule('mamabari-send-queue', '*/10 * * * *',
    $c$select public.kick_notifications() where exists (select 1 from public.notifications
       where (status in ('pending', 'failed') and attempts < 5) or (status = 'sending' and claimed_at < now() - interval '10 minutes'))$c$);
end $$;
