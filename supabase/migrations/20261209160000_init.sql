-- mamaBARI: owners, their places, bookings, payments and inspection reports.
-- Every table has row-level security on: an owner only ever sees their own rows,
-- and only an admin (profiles.is_admin) can see and edit everyone's.

create extension if not exists pgcrypto;

-- ---------- Profiles: one per signed-in user ----------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text,
  phone       text,
  lives_in    text,
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- Make a profile row as soon as someone signs up (Google or email link).
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'));
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- True when the signed-in user is an admin. Security definer so policies that call it
-- don't recurse into the profiles policies.
create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

-- ---------- Places an owner has in Kolkata ----------
create table public.properties (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  label       text not null check (length(label) between 1 and 120),
  locality    text check (length(locality) <= 120),
  address     text check (length(address) <= 400),
  details     text check (length(details) <= 200),   -- e.g. "2 BHK · 3rd floor"
  key_holder  text check (length(key_holder) <= 120),
  created_at  timestamptz not null default now()
);
create index on public.properties (owner_id);

-- ---------- Services and prices (the server reads prices from here, never from the browser) ----------
create table public.services (
  id           text primary key,
  name         text not null,
  price_paise  integer,              -- null while a service is not bookable
  bookable     boolean not null default false
);
insert into public.services (id, name, price_paise, bookable) values
  ('inspection', 'Inspection video', 199900, true),
  ('tenant',     'Find a tenant',    null,   false),
  ('rent',       'Rent collection',  null,   false),
  ('repairs',    'Repairs',          null,   false),
  ('cleaning',   'Deep cleaning',    null,   false),
  ('handover',   'Handover check',   null,   false);

-- ---------- Bookings ----------
create type public.booking_status as enum
  ('awaiting_payment', 'paid', 'scheduled', 'visited', 'report_ready', 'cancelled');

create table public.bookings (
  id                   uuid primary key default gen_random_uuid(),
  ref                  text not null unique,
  owner_id             uuid not null references public.profiles (id) on delete cascade,
  property_id          uuid not null references public.properties (id) on delete restrict,
  service_id           text not null references public.services (id),
  visit_date           date not null,
  time_slot            text not null,
  key_holder_kind      text,
  key_contact_name     text,
  key_contact_phone    text,
  focus                text[] not null default '{}',
  notes                text,
  summary_language     text,
  amount_paise         integer not null,
  currency             text not null default 'INR',
  status               public.booking_status not null default 'awaiting_payment',
  razorpay_order_id    text unique,
  razorpay_payment_id  text,
  paid_at              timestamptz,
  inspector_name       text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index on public.bookings (owner_id, created_at desc);

-- ---------- Inspection reports: written by the admin, shown to the owner once published ----------
create table public.reports (
  booking_id    uuid primary key references public.bookings (id) on delete cascade,
  headline      text,
  summary       text,
  findings      jsonb not null default '[]'::jsonb,   -- [{ "s": "ok|watch|bad", "t": "text" }]
  video_path    text,      -- file in the private inspection-videos bucket
  video_url     text,      -- or a link (e.g. an unlisted YouTube or Drive link)
  published_at  timestamptz,
  updated_at    timestamptz not null default now()
);

-- ---------- Waitlist for services that are not live yet ----------
create table public.waitlist (
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  service_id  text not null references public.services (id),
  created_at  timestamptz not null default now(),
  primary key (user_id, service_id)
);

-- ---------- Row-level security ----------
alter table public.profiles   enable row level security;
alter table public.properties enable row level security;
alter table public.services   enable row level security;
alter table public.bookings   enable row level security;
alter table public.reports    enable row level security;
alter table public.waitlist   enable row level security;

-- Profiles: read and edit your own; admins read all. Nobody can make themselves admin from the browser.
create policy "own profile read"   on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy "own profile update" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
revoke update on public.profiles from authenticated, anon;
grant  update (full_name, phone, lives_in) on public.profiles to authenticated;

-- Places: owners manage their own; admins read all.
create policy "own places read"   on public.properties for select using (owner_id = auth.uid() or public.is_admin());
create policy "own places insert" on public.properties for insert with check (owner_id = auth.uid());
create policy "own places update" on public.properties for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "own places delete" on public.properties for delete using (owner_id = auth.uid());

-- Services: anyone can read the catalogue and prices.
create policy "catalogue read" on public.services for select using (true);

-- Bookings: owners only read theirs. Bookings are created and marked paid by the server
-- functions (service role), so the browser can't set its own price or status.
create policy "own bookings read" on public.bookings for select using (owner_id = auth.uid() or public.is_admin());
create policy "admin bookings update" on public.bookings for update using (public.is_admin()) with check (public.is_admin());
revoke insert, update, delete on public.bookings from authenticated, anon;
grant  update (status, inspector_name, visit_date, time_slot, updated_at) on public.bookings to authenticated;

-- Reports: owners read published reports on their own bookings; admins do everything.
create policy "owner reads published report" on public.reports for select using (
  public.is_admin() or (
    published_at is not null and exists (
      select 1 from public.bookings b where b.id = booking_id and b.owner_id = auth.uid())));
create policy "admin writes reports" on public.reports for all using (public.is_admin()) with check (public.is_admin());

-- Waitlist: your own rows only.
create policy "own waitlist" on public.waitlist for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Keep updated_at fresh.
create function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger bookings_touch before update on public.bookings for each row execute function public.touch_updated_at();
create trigger reports_touch  before update on public.reports  for each row execute function public.touch_updated_at();

-- When a report is published, move the booking to report_ready.
create function public.mark_report_ready() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.published_at is not null and (old is null or old.published_at is null) then
    update public.bookings set status = 'report_ready' where id = new.booking_id;
  end if;
  return new;
end $$;
create trigger reports_ready after insert or update on public.reports
  for each row execute function public.mark_report_ready();

-- ---------- Private storage for inspection videos ----------
-- Files go under <booking id>/<file name>. Admins upload; an owner can only read
-- files for their own bookings, and only once the report is published.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inspection-videos', 'inspection-videos', false, 52428800,
        array['video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do nothing;

create policy "admin manages videos" on storage.objects for all
  using (bucket_id = 'inspection-videos' and public.is_admin())
  with check (bucket_id = 'inspection-videos' and public.is_admin());

create policy "owner reads own videos" on storage.objects for select using (
  bucket_id = 'inspection-videos' and exists (
    select 1 from public.bookings b join public.reports r on r.booking_id = b.id
    where b.id::text = (storage.foldername(name))[1]
      and b.owner_id = auth.uid() and r.published_at is not null));
