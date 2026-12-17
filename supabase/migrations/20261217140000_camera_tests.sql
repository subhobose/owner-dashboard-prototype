-- Phone tests for sakha applicants. An admin makes a one-time link; the applicant opens it on their
-- phone, records a walkaround with the live camera (no picking a file) and it uploads to the same
-- storage as visit videos. The link works for 48 hours and for one finished recording.
-- The link key is kept only as a hash. Admins read the test rows (not the hash or upload details)
-- and play the video from the Sakhas page.
create table if not exists public.camera_tests (
  id             uuid primary key default gen_random_uuid(),
  key_hash       text not null unique,
  name           text check (name is null or char_length(name) <= 80),
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '48 hours',
  opened_at      timestamptz,
  status         text not null default 'waiting' check (status in ('waiting', 'uploading', 'ready')),
  storage        text check (storage in ('drive', 's3')),
  object_key     text,
  mime           text,
  started_at     timestamptz,
  completed_at   timestamptz,
  bytes          bigint,
  duration_s     int,
  width          int,
  height         int,
  frame_rate     numeric,
  device         text check (device is null or char_length(device) <= 120),
  camera         text check (camera is null or char_length(camera) <= 120),
  drive_file_id  text
);
alter table public.camera_tests enable row level security;
revoke all on public.camera_tests from anon, authenticated;
grant select (id, name, created_at, expires_at, opened_at, status, storage, mime, started_at, completed_at, bytes,
  duration_s, width, height, frame_rate, device, camera) on public.camera_tests to authenticated;
grant delete on public.camera_tests to authenticated;
drop policy if exists "camera tests admin read" on public.camera_tests;
create policy "camera tests admin read" on public.camera_tests for select to authenticated using (public.is_admin());
drop policy if exists "camera tests admin delete" on public.camera_tests;
create policy "camera tests admin delete" on public.camera_tests for delete to authenticated using (public.is_admin());

-- An upload in progress: the Drive session address or the S3 multipart id. Server functions only.
create table if not exists public.camera_test_uploads (
  test_id      uuid primary key references public.camera_tests (id) on delete cascade,
  session_url  text,
  upload_id    text,
  total_bytes  bigint,
  created_at   timestamptz not null default now()
);
alter table public.camera_test_uploads enable row level security;
revoke all on public.camera_test_uploads from anon, authenticated;

notify pgrst, 'reload schema';
