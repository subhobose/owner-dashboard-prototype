-- Photos taken during the walkthrough (a visit, or an applicant's phone test): a problem worth reporting, or the meter reading.
-- Each photo carries the room the sakha had picked and the second in the video it was taken at.
-- The files sit in a private bucket that only the server functions reach; the dashboard gets
-- short-lived links from video-access (admins see every photo, owners only those attached to a
-- finding in their published report).
create table if not exists public.visit_photos (
  id           uuid primary key default gen_random_uuid(),
  booking_id   uuid references public.bookings (id) on delete cascade,      -- a visit's photo
  test_id      uuid references public.camera_tests (id) on delete cascade,  -- or an applicant's phone-test photo
  inspector_id uuid references public.inspectors (id) on delete set null,
  client_id    text not null unique,            -- made on the phone, so a re-sent photo isn't kept twice
  rec_key      text,                            -- the phone's id for the recording it was taken during
  kind         text not null default 'photo' check (kind in ('photo', 'meter')),
  room         text not null default 'Other',
  at_s         integer check (at_s >= 0),       -- seconds into that recording
  taken_at     timestamptz,                     -- the phone's clock
  path         text not null,                   -- in the visit-photos bucket
  bytes        integer check (bytes > 0),
  width        integer,
  height       integer,
  note         text check (char_length(note) <= 300),
  created_at   timestamptz not null default now(),
  constraint visit_photos_one_owner check ((booking_id is null) <> (test_id is null))
);
create index if not exists visit_photos_test on public.visit_photos (test_id) where test_id is not null;
create index if not exists visit_photos_booking on public.visit_photos (booking_id, created_at);

alter table public.visit_photos enable row level security;
revoke all on public.visit_photos from anon, authenticated;
grant select, delete on public.visit_photos to authenticated;
grant update (note, room) on public.visit_photos to authenticated;
drop policy if exists "admin reads photos" on public.visit_photos;
create policy "admin reads photos" on public.visit_photos for select to authenticated using (public.is_admin());
drop policy if exists "admin edits photos" on public.visit_photos;
create policy "admin edits photos" on public.visit_photos for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin deletes photos" on public.visit_photos;
create policy "admin deletes photos" on public.visit_photos for delete to authenticated using (public.is_admin());

-- Which phone recording a video is (to line photos up with it), and the rooms the sakha tapped
-- while recording: [{ "r": "Kitchen", "s": 95 }, ...] where s is seconds into the video.
alter table public.visit_videos add column if not exists rec_key text;
alter table public.visit_videos add column if not exists room_marks jsonb;
alter table public.camera_tests add column if not exists room_marks jsonb;
grant select (room_marks) on public.camera_tests to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visit-photos', 'visit-photos', false, 8388608, array['image/jpeg'])
on conflict (id) do nothing;

notify pgrst, 'reload schema';
