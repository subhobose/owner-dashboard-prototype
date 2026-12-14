-- The inspector's phone page (inspect.html) and walkthrough videos kept outside the database.
--
-- Inspectors don't sign in with Google. Each one gets a private link with a long random key in it.
-- Only a hash of the key is stored, in a table no browser can read; the server functions
-- inspector-api (used by the phone page) and video-access (used by the dashboard) do the work.
--
-- Videos are uploaded straight from the inspector's phone to S3-compatible storage (Cloudflare R2,
-- or Supabase Storage's S3 endpoint), in parts, so a dropped connection only re-sends one part.
-- visit_videos holds what we know about each recording: who made it, when, where, and how big.

-- ---------- Inspector links ----------
create table if not exists public.inspector_links (
  inspector_id  uuid primary key references public.inspectors (id) on delete cascade,
  key_hash      text not null unique,          -- sha256 of the key in the link, hex
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);
alter table public.inspector_links enable row level security;   -- no policies: server functions only
revoke all on public.inspector_links from anon, authenticated;

-- For the admin's inspectors page: who has a link, and when it was last used. Never the key.
create or replace function public.inspector_link_status()
returns table (inspector_id uuid, created_at timestamptz, last_used_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return query select l.inspector_id, l.created_at, l.last_used_at from public.inspector_links l;
end $$;
revoke execute on function public.inspector_link_status() from public, anon;
grant  execute on function public.inspector_link_status() to authenticated;

-- ---------- Walkthrough videos ----------
create table if not exists public.visit_videos (
  id               uuid primary key default gen_random_uuid(),
  booking_id       uuid not null references public.bookings (id) on delete cascade,
  inspector_id     uuid references public.inspectors (id) on delete set null,
  object_key       text not null unique,       -- where the file is in the video bucket
  mime             text not null check (mime in ('video/mp4', 'video/webm', 'video/quicktime')),
  upload_id        text,                        -- the storage's multipart upload id while uploading
  status           text not null default 'uploading' check (status in ('uploading', 'ready', 'discarded')),
  bytes            bigint check (bytes >= 0),
  duration_s       integer check (duration_s >= 0),
  -- The phone's own clock and location when recording started and stopped.
  started_at       timestamptz not null,
  ended_at         timestamptz,
  start_lat        double precision check (start_lat between -90 and 90),
  start_lng        double precision check (start_lng between -180 and 180),
  start_accuracy_m real,
  end_lat          double precision check (end_lat between -90 and 90),
  end_lng          double precision check (end_lng between -180 and 180),
  end_accuracy_m   real,
  -- Our server's clock: when the upload began and finished, which the phone can't change.
  received_at      timestamptz not null default now(),
  completed_at     timestamptz
);
create index if not exists visit_videos_booking on public.visit_videos (booking_id, started_at);

alter table public.visit_videos enable row level security;
revoke all on public.visit_videos from anon, authenticated;
grant  select on public.visit_videos to authenticated;
drop policy if exists "owner and admin read videos" on public.visit_videos;
create policy "owner and admin read videos" on public.visit_videos for select using (
  public.is_admin() or (status = 'ready' and exists (
    select 1 from public.bookings b where b.id = visit_videos.booking_id and b.owner_id = auth.uid())));
