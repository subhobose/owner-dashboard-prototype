-- A dust rating for each room: 1 clean, 2 some dust, 3 heavy dust.
-- The sakha marks it on the photo review screen (bookings.sakha_dust); the admin checks it in the
-- report editor and publishes it with the report (reports.dust), which the owner sees.
alter table public.reports add column if not exists dust jsonb not null default '[]'::jsonb;
alter table public.reports drop constraint if exists reports_dust_array;
alter table public.reports add constraint reports_dust_array
  check (jsonb_typeof(dust) = 'array' and jsonb_array_length(dust) <= 40);

alter table public.bookings add column if not exists sakha_dust jsonb;
alter table public.bookings drop constraint if exists bookings_sakha_dust_array;
alter table public.bookings add constraint bookings_sakha_dust_array
  check (sakha_dust is null or (jsonb_typeof(sakha_dust) = 'array' and jsonb_array_length(sakha_dust) <= 40));
