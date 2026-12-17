-- One shared phone-test link for every sakha applicant. Each person who opens it and starts
-- recording gets their own camera_tests row, so every video shows separately in Admin.
create table if not exists public.camera_test_share (
  id smallint primary key default 1 check (id = 1),
  key text not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.camera_test_share enable row level security;
revoke all on public.camera_test_share from anon, authenticated;

alter table public.camera_tests add column if not exists via_shared boolean not null default false;
create index if not exists camera_tests_shared_recent on public.camera_tests (created_at) where via_shared;
grant select (via_shared) on public.camera_tests to authenticated;

notify pgrst, 'reload schema';
