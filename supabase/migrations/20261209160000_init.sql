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
  time_zone   text check (length(time_zone) <= 64),   -- e.g. America/New_York, from the browser; visit times show in it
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

-- ---------- Places an owner has in Kolkata (an owner can have many) ----------
create table public.properties (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  label         text not null check (length(label) between 1 and 120),
  kind          text not null default 'flat' check (kind in ('flat', 'house')),
  bedrooms      smallint not null check (bedrooms between 0 and 20),       -- the B in BHK
  living_rooms  smallint not null default 1 check (living_rooms between 0 and 10),
  kitchens      smallint not null default 1 check (kitchens between 0 and 5),
  bathrooms     smallint not null check (bathrooms between 0 and 20),
  -- Rooms the price counts: bedrooms, living rooms, kitchens and bathrooms.
  rooms         smallint generated always as (bedrooms + living_rooms + kitchens + bathrooms) stored,
  carpet_sqft   integer not null check (carpet_sqft between 100 and 20000),
  floor_no      smallint check (floor_no between 0 and 100),   -- a flat: which floor (0 = ground)
  floors        smallint check (floors between 1 and 10),      -- a house: how many floors
  has_terrace   boolean not null default false,
  has_garden    boolean not null default false,
  pincode       text not null check (pincode ~ '^[1-9][0-9]{5}$'),
  occupancy     text not null default 'empty' check (occupancy in ('empty', 'rented', 'family')),
  locality      text check (length(locality) <= 120),
  address       text check (length(address) <= 400),
  key_holder    text check (length(key_holder) <= 120),
  -- Proof the owner owns it: a property tax receipt or a deed page, in the private ownership-docs bucket.
  -- Owners attach it with attach_ownership_doc; only an admin can mark it checked (review_ownership).
  ownership_doc_path   text,
  ownership_status     text not null default 'none' check (ownership_status in ('none', 'uploaded', 'verified', 'rejected')),
  ownership_checked_at timestamptz,
  created_at    timestamptz not null default now()
);
create index on public.properties (owner_id);

-- ---------- Services (inspection prices come from the pricing section below, worked out on the server) ----------
create table public.services (
  id           text primary key,
  name         text not null,
  price_paise  integer,              -- null while a service is not bookable
  bookable     boolean not null default false
);
insert into public.services (id, name, price_paise, bookable) values
  ('inspection', 'Inspection video', 149900, true),
  ('tenant',     'Find a tenant',    null,   false),
  ('rent',       'Rent collection',  null,   false),
  ('repairs',    'Repairs',          null,   false),
  ('cleaning',   'Deep cleaning',    null,   false),
  ('handover',   'Handover check',   null,   false);

-- ---------- Inspectors: police-verified, assigned to bookings by the admin ----------
-- No phone numbers here: owners can read the inspector assigned to their own booking.
create table public.inspectors (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (length(name) between 1 and 80),
  photo_path          text,          -- file in the private inspector-photos bucket
  police_verified_on  date,          -- when their police verification came through
  active              boolean not null default true,
  created_at          timestamptz not null default now()
);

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
  visit_no             integer,             -- this owner's nth inspection
  inspector_paise      integer,             -- the inspector's share of amount_paise
  price_detail         jsonb,               -- how the price was worked out, kept as it was at booking
  onsite_detail        jsonb,               -- rooms and area the inspector counted on site
  adjusted_amount_paise integer,            -- price with the on-site count
  adjustment_paise     integer,             -- adjusted minus paid: above 0 is a top-up, below 0 a refund
  currency             text not null default 'INR',
  status               public.booking_status not null default 'awaiting_payment',
  razorpay_order_id    text unique,
  razorpay_payment_id  text,
  paid_at              timestamptz,
  inspector_id         uuid references public.inspectors (id) on delete set null,
  visit_code           text,               -- read aloud by the inspector on camera at the door; set on insert
  visit_at             timestamptz,        -- the exact visit time, once the admin confirms it
  live_link            text check (live_link ~ '^https://[^\s<>"]+$' and length(live_link) <= 500),  -- video call to join live
  redo_requested_at    timestamptz,        -- the owner asked for a free redo (within 7 days of the report)
  redo_note            text check (length(redo_note) <= 500),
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
grant  update (full_name, phone, lives_in, time_zone) on public.profiles to authenticated;

-- Places: owners manage their own; admins read all.
create policy "own places read"   on public.properties for select using (owner_id = auth.uid() or public.is_admin());
create policy "own places insert" on public.properties for insert with check (owner_id = auth.uid());
create policy "own places update" on public.properties for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "own places delete" on public.properties for delete using (owner_id = auth.uid());
-- Owners can't mark their own ownership proof as checked: those columns change only through the functions below.
revoke insert, update on public.properties from authenticated, anon;
grant  insert (owner_id, label, kind, bedrooms, living_rooms, kitchens, bathrooms, carpet_sqft, floor_no, floors,
               has_terrace, has_garden, pincode, occupancy, locality, address, key_holder) on public.properties to authenticated;
grant  update (label, kind, bedrooms, living_rooms, kitchens, bathrooms, carpet_sqft, floor_no, floors,
               has_terrace, has_garden, pincode, occupancy, locality, address, key_holder) on public.properties to authenticated;

-- Services: anyone can read the catalogue and prices.
create policy "catalogue read" on public.services for select using (true);

-- Bookings: owners only read theirs. Bookings are created and marked paid by the server
-- functions (service role), so the browser can't set its own price or status.
create policy "own bookings read" on public.bookings for select using (owner_id = auth.uid() or public.is_admin());
create policy "admin bookings update" on public.bookings for update using (public.is_admin()) with check (public.is_admin());
revoke insert, update, delete on public.bookings from authenticated, anon;
grant  update (status, inspector_id, visit_date, time_slot, visit_at, live_link, updated_at) on public.bookings to authenticated;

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

-- ---------- Inspection pricing ----------
-- Each owner's first few inspections (5 to start) cost a flat introductory price. After that:
--   (base + per room + per sq ft) × a value step,
-- where the place's rough value is its carpet area × the going rate per sq ft for its pin code
-- (or the citywide rate). The inspector's pay is a fixed share of the price.
-- All of it is worked out here, on the server, so the browser can't change a price.
create table public.pricing_settings (
  id                     smallint primary key default 1 check (id = 1),
  intro_visits           smallint not null default 5 check (intro_visits between 0 and 100),
  intro_price_paise      integer  not null default 149900 check (intro_price_paise > 0),
  base_paise             integer  not null default 50000  check (base_paise >= 0),
  per_room_paise         integer  not null default 20000  check (per_room_paise >= 0),
  per_sqft_paise         integer  not null default 50     check (per_sqft_paise >= 0),
  default_rate_per_sqft  integer  not null default 6950   check (default_rate_per_sqft > 0),  -- rupees, citywide
  band1_upto_rupees      bigint   not null default 5000000,    -- value under ₹50 lakh
  band1_multiplier       numeric(4,2) not null default 1.00,
  band2_upto_rupees      bigint   not null default 15000000,   -- ₹50 lakh up to ₹1.5 crore
  band2_multiplier       numeric(4,2) not null default 1.20,
  top_multiplier         numeric(4,2) not null default 1.50,   -- above ₹1.5 crore
  inspector_share        numeric(4,3) not null default 0.300 check (inspector_share between 0 and 1),
  updated_at             timestamptz not null default now()
);
insert into public.pricing_settings (id) values (1);

-- Going rate per sq ft by pin code. Pin codes not listed use the citywide rate above.
-- Rough starting figures (squareyards.com, Sept 2026): correct them on the admin page.
create table public.area_rates (
  pincode        text primary key check (pincode ~ '^[1-9][0-9]{5}$'),
  locality       text check (length(locality) <= 120),
  rate_per_sqft  integer not null check (rate_per_sqft between 500 and 500000),
  updated_at     timestamptz not null default now()
);
insert into public.area_rates (pincode, locality, rate_per_sqft) values
  ('700064', 'Salt Lake', 17500),
  ('700091', 'Salt Lake', 17500),
  ('700019', 'Ballygunge', 17500);

alter table public.pricing_settings enable row level security;
alter table public.area_rates enable row level security;
create policy "pricing read"  on public.pricing_settings for select using (true);
create policy "pricing admin" on public.pricing_settings for update using (public.is_admin()) with check (public.is_admin());
create policy "rates read"    on public.area_rates for select using (true);
create policy "rates admin"   on public.area_rates for all using (public.is_admin()) with check (public.is_admin());
create trigger pricing_touch before update on public.pricing_settings for each row execute function public.touch_updated_at();
create trigger rates_touch   before update on public.area_rates      for each row execute function public.touch_updated_at();

-- The price for a place of this size and value on an owner's nth inspection.
create function public.price_core(p_rooms int, p_sqft int, p_rate int, p_visit_no int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  s public.pricing_settings;
  subtotal bigint; valuation bigint; mult numeric; formula bigint; amount bigint; intro boolean;
begin
  select * into s from public.pricing_settings where id = 1;
  subtotal  := s.base_paise + s.per_room_paise::bigint * p_rooms + s.per_sqft_paise::bigint * p_sqft;
  valuation := p_sqft::bigint * p_rate;
  mult := case when valuation < s.band1_upto_rupees then s.band1_multiplier
               when valuation <= s.band2_upto_rupees then s.band2_multiplier
               else s.top_multiplier end;
  formula := round(subtotal * mult / 100) * 100;            -- whole rupees
  intro := p_visit_no <= s.intro_visits;
  amount := case when intro then s.intro_price_paise else formula end;
  return jsonb_build_object(
    'visit_no', p_visit_no, 'intro', intro, 'intro_visits', s.intro_visits,
    'intro_left_after', greatest(s.intro_visits - p_visit_no, 0),
    'intro_price_paise', s.intro_price_paise,
    'rooms', p_rooms, 'sqft', p_sqft, 'rate_per_sqft', p_rate, 'valuation_rupees', valuation,
    'base_paise', s.base_paise, 'per_room_paise', s.per_room_paise, 'per_sqft_paise', s.per_sqft_paise,
    'subtotal_paise', subtotal, 'multiplier', mult,
    'formula_paise', formula,                                  -- the size-and-value price
    'amount_paise', amount,                                    -- what this visit costs
    'inspector_paise', round(amount * s.inspector_share / 100) * 100);
end $$;

-- Which inspection this would be for the owner: paid ones, plus unpaid ones started in the
-- last 2 hours (so a few unpaid bookings opened at once can't all get the introductory price).
create function public.next_visit_no(p_owner uuid, p_exclude uuid default null) returns int
language sql stable security definer set search_path = public as $$
  select 1 + count(*)::int from public.bookings b
  where b.owner_id = p_owner and b.service_id = 'inspection'
    and (p_exclude is null or b.id <> p_exclude)
    and (b.status in ('paid', 'scheduled', 'visited', 'report_ready')
         or (b.status = 'awaiting_payment' and b.created_at > now() - interval '2 hours'))
$$;

-- The quote for one place: what this inspection costs and how it was worked out.
-- Only the server functions can call this directly; owners use quote_inspection below.
create function public.quote_place(p_property uuid, p_exclude uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pl public.properties; r public.area_rates; rate int; v int; q jsonb; nxt jsonb;
begin
  select * into pl from public.properties where id = p_property;
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
  select * into r from public.area_rates where pincode = pl.pincode;
  rate := coalesce(r.rate_per_sqft, (select default_rate_per_sqft from public.pricing_settings where id = 1));
  v := public.next_visit_no(pl.owner_id, p_exclude);
  q := public.price_core(pl.rooms, pl.carpet_sqft, rate, v);
  -- What the first inspection after the introductory ones will cost for this place.
  nxt := public.price_core(pl.rooms, pl.carpet_sqft, rate, greatest(v, (q ->> 'intro_visits')::int + 1));
  return q || jsonb_build_object(
    'property_id', pl.id, 'pincode', pl.pincode,
    'rate_source', case when r.pincode is null then 'citywide' else 'pincode' end,
    'rate_locality', r.locality,
    'after_intro_paise', (nxt ->> 'amount_paise')::int);
end $$;

-- What an owner sees at booking for one of their own places (an admin can see any).
create function public.quote_inspection(p_property uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.properties
                 where id = p_property and (owner_id = auth.uid() or public.is_admin())) then
    raise exception 'Place not found' using errcode = 'P0002';
  end if;
  return public.quote_place(p_property, null);
end $$;

-- Admin: record the rooms and area the inspector counted on site and work out any top-up or refund.
-- Uses the rate per sq ft and the visit number saved with the booking.
create function public.apply_onsite_count(p_booking uuid, p_bedrooms int, p_living int, p_kitchens int,
                                          p_bathrooms int, p_sqft int, p_update_place boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.bookings; q jsonb; adjusted int;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if least(p_bedrooms, p_living, p_kitchens, p_bathrooms) < 0 or p_sqft not between 100 and 20000 then
    raise exception 'Check the room counts and area' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = p_booking;
  if not found then raise exception 'Booking not found' using errcode = 'P0002'; end if;
  q := public.price_core(p_bedrooms + p_living + p_kitchens + p_bathrooms, p_sqft,
                         coalesce((b.price_detail ->> 'rate_per_sqft')::int,
                                  (select default_rate_per_sqft from public.pricing_settings where id = 1)),
                         coalesce(b.visit_no, 1));
  adjusted := (q ->> 'amount_paise')::int;
  update public.bookings set
    onsite_detail = jsonb_build_object('bedrooms', p_bedrooms, 'living_rooms', p_living, 'kitchens', p_kitchens,
                                       'bathrooms', p_bathrooms, 'sqft', p_sqft, 'quote', q),
    adjusted_amount_paise = adjusted,
    adjustment_paise = adjusted - b.amount_paise,
    inspector_paise = (q ->> 'inspector_paise')::int
  where id = b.id;
  if p_update_place then
    update public.properties set bedrooms = p_bedrooms, living_rooms = p_living, kitchens = p_kitchens,
      bathrooms = p_bathrooms, carpet_sqft = p_sqft where id = b.property_id;
  end if;
  return jsonb_build_object('adjusted_amount_paise', adjusted, 'adjustment_paise', adjusted - b.amount_paise,
                            'inspector_paise', (q ->> 'inspector_paise')::int);
end $$;

revoke execute on function public.price_core(int, int, int, int) from public, anon, authenticated;
revoke execute on function public.next_visit_no(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.quote_place(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.quote_inspection(uuid) from public, anon;
revoke execute on function public.apply_onsite_count(uuid, int, int, int, int, int, boolean) from public, anon;
grant  execute on function public.quote_inspection(uuid) to authenticated;
grant  execute on function public.quote_place(uuid, uuid) to service_role;
grant  execute on function public.apply_onsite_count(uuid, int, int, int, int, int, boolean) to authenticated;
grant  execute on function public.price_core(int, int, int, int) to service_role;
grant  execute on function public.next_visit_no(uuid, uuid) to service_role;

-- ---------- Visit safeguards ----------
-- Visit code: a word and two digits, e.g. "LOTUS 48". The admin sends it to the key holder and the
-- inspector; the inspector reads it aloud on camera before the door opens, and the owner sees it on
-- their dashboard, so the owner and the key holder both know it's our visit.
create function public.new_visit_code() returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  words text[] := array['LOTUS','MANGO','RIVER','TIGER','LANTERN','PEACOCK','MONSOON','JASMINE','HARBOUR','COMET',
    'MAPLE','CEDAR','ORCHID','FALCON','BANYAN','CORAL','SAFFRON','PEBBLE','THUNDER','MEADOW',
    'ANCHOR','BISON','CANDLE','DOLPHIN','EMBER','FERRY','GINGER','HILLTOP','IVORY','JUNGLE',
    'KITE','LAGOON','MARBLE','NUTMEG','OTTER','PEPPER','QUARTZ','ROCKET','SPARROW','TULIP',
    'VELVET','WALNUT','YAK','ZEBRA','BAMBOO','CAMEL','DAISY','EAGLE','FROST','GARNET'];
  code text;
begin
  for i in 1..30 loop
    code := words[1 + floor(random() * array_length(words, 1))::int] || ' ' || (10 + floor(random() * 90)::int);
    -- Not the same as another booking that's still open.
    exit when not exists (select 1 from public.bookings where visit_code = code
                          and status in ('awaiting_payment', 'paid', 'scheduled', 'visited'));
  end loop;
  return code;
end $$;

create function public.set_visit_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.visit_code := public.new_visit_code();   -- always made here, never taken from the request
  return new;
end $$;
create trigger bookings_visit_code before insert on public.bookings
  for each row execute function public.set_visit_code();
revoke execute on function public.new_visit_code() from public, anon, authenticated;

-- Inspectors: admins manage them; an owner reads only the inspector on one of their own bookings.
alter table public.inspectors enable row level security;
create policy "admin manages inspectors" on public.inspectors for all using (public.is_admin()) with check (public.is_admin());
create policy "owner reads own inspector" on public.inspectors for select using (
  exists (select 1 from public.bookings b where b.inspector_id = inspectors.id and b.owner_id = auth.uid()
          and b.status in ('paid', 'scheduled', 'visited', 'report_ready')));

-- Inspector photos: private. Admins upload; an owner can see the photo of the inspector on their booking.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inspector-photos', 'inspector-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "admin manages inspector photos" on storage.objects for all
  using (bucket_id = 'inspector-photos' and public.is_admin())
  with check (bucket_id = 'inspector-photos' and public.is_admin());
create policy "owner sees own inspector photo" on storage.objects for select using (
  bucket_id = 'inspector-photos' and exists (
    select 1 from public.bookings b join public.inspectors i on i.id = b.inspector_id
    where i.photo_path = objects.name and b.owner_id = auth.uid()
      and b.status in ('paid', 'scheduled', 'visited', 'report_ready')));

-- Proof of ownership: private files under <owner id>/<place id>/<file>. An owner uploads and reads
-- their own; admins read all. Nobody can change or delete a file from the browser.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ownership-docs', 'ownership-docs', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do nothing;
create policy "owner uploads ownership proof" on storage.objects for insert with check (
  bucket_id = 'ownership-docs'
  and (storage.foldername(name))[1] = auth.uid()::text
  and exists (select 1 from public.properties p
              where p.id::text = (storage.foldername(name))[2] and p.owner_id = auth.uid()));
create policy "owner reads ownership proof" on storage.objects for select using (
  bucket_id = 'ownership-docs' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- Owner: attach an uploaded file as the place's proof of ownership. It waits for an admin to check it.
create function public.attach_ownership_doc(p_property uuid, p_path text) returns text
language plpgsql security definer set search_path = public as $$
declare pl public.properties;
begin
  select * into pl from public.properties where id = p_property and owner_id = auth.uid();
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
  if pl.ownership_status = 'verified' then raise exception 'Already checked' using errcode = '22023'; end if;
  if p_path is null or p_path not like auth.uid()::text || '/' || p_property::text || '/%'
     or not exists (select 1 from storage.objects where bucket_id = 'ownership-docs' and name = p_path) then
    raise exception 'Upload the file first' using errcode = '22023';
  end if;
  update public.properties set ownership_doc_path = p_path, ownership_status = 'uploaded', ownership_checked_at = null
  where id = p_property;
  return 'uploaded';
end $$;

-- Admin: mark a place's proof of ownership as checked, or ask the owner for a clearer one.
create function public.review_ownership(p_property uuid, p_ok boolean) returns text
language plpgsql security definer set search_path = public as $$
declare st text := case when p_ok then 'verified' else 'rejected' end;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  update public.properties set ownership_status = st, ownership_checked_at = now()
  where id = p_property and ownership_doc_path is not null;
  if not found then raise exception 'No proof uploaded for this place' using errcode = 'P0002'; end if;
  return st;
end $$;

-- Owner: ask for a free redo when a room was missed, within 7 days of the report.
create function public.request_redo(p_booking uuid, p_note text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare b public.bookings; r public.reports; note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into b from public.bookings where id = p_booking and owner_id = auth.uid();
  if not found then raise exception 'Booking not found' using errcode = 'P0002'; end if;
  select * into r from public.reports where booking_id = b.id;
  if b.status <> 'report_ready' or r.published_at is null then raise exception 'The report isn''t ready yet' using errcode = '22023'; end if;
  if r.published_at < now() - interval '7 days' then raise exception 'Redos can be asked for within 7 days of the report' using errcode = '22023'; end if;
  if b.redo_requested_at is not null then raise exception 'You''ve already asked for a redo' using errcode = '22023'; end if;
  if note is null then raise exception 'Say which room was missed' using errcode = '22023'; end if;
  update public.bookings set redo_requested_at = now(), redo_note = left(note, 500) where id = b.id;
  return now();
end $$;

revoke execute on function public.attach_ownership_doc(uuid, text) from public, anon;
revoke execute on function public.review_ownership(uuid, boolean) from public, anon;
revoke execute on function public.request_redo(uuid, text) from public, anon;
grant  execute on function public.attach_ownership_doc(uuid, text) to authenticated;
grant  execute on function public.review_ownership(uuid, boolean) to authenticated;
grant  execute on function public.request_redo(uuid, text) to authenticated;
