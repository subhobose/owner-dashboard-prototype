-- Repairs, kept to what mamaBARI does today: the inspection and the report.
-- * Each report item to watch or to fix can carry how urgent it is ("u": now, soon, watch) and the
--   trade that usually handles it ("k": plumber, electrician, ...). The admin sets them in the report.
-- * "I'd want mamaBARI to fix this" only records interest: we don't offer repairs yet. The admin
--   page counts the taps by trade, to see which repair service to build first.
-- * "Request repair quotation" (beta): the owner sends an email from their own mail app to the
--   address on the Prices settings, with a list of items to fix. We note that they asked.
-- The earlier fix requests (an hour old, test data only) move into the interest list.
-- Safe to run more than once.

alter table public.pricing_settings
  add column if not exists quote_email text not null default 'mamabari221+repairs@gmail.com'
    check (char_length(quote_email) <= 200 and quote_email ~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$');

-- The usual trade for an item, guessed from its words when the report doesn't say.
create or replace function public.trade_guess(p_text text) returns text
language sql immutable set search_path = public as $$
  select case
    when p_text ~* 'damp|seep|leak.*(roof|ceiling|wall)|waterproof|mould|mold' then 'waterproofing'
    when p_text ~* 'tap|drain|pipe|leak|flush|toilet|commode|geyser|tank|basin|sink|shower|water' then 'plumber'
    when p_text ~* 'switch|socket|wir|meter|light|fan|mcb|fuse|electric|power|earthing' then 'electrician'
    when p_text ~* 'lock|latch|key' then 'locksmith'
    when p_text ~* 'door|window|cupboard|wardrobe|hinge|frame|wood' then 'carpenter'
    when p_text ~* 'crack|plaster|tile|floor|brick|ceiling|wall|balcony' then 'mason'
    when p_text ~* 'paint|peel|stain' then 'painter'
    when p_text ~* 'termite|pest|cockroach|\yrats?\y|\yants?\y' then 'pest'
    when p_text ~* '\yac\y|fridge|washing|appliance|inverter|chimney' then 'appliance'
    when p_text ~* 'dust|dirt|clean|garbage|smell' then 'cleaner'
    else 'other' end
$$;

create table if not exists public.repair_interest (
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  item_no     int  not null check (item_no between 0 and 199),
  property_id uuid not null references public.properties (id) on delete cascade,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  item_level  text not null check (item_level in ('watch', 'bad')),
  item_text   text not null check (char_length(item_text) <= 500),
  trade       text not null,
  created_at  timestamptz not null default now(),
  primary key (booking_id, item_no)
);
alter table public.repair_interest enable row level security;
drop policy if exists "owner or admin reads repair interest" on public.repair_interest;
create policy "owner or admin reads repair interest" on public.repair_interest for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());
revoke all on public.repair_interest from anon, authenticated;
grant select on public.repair_interest to authenticated;

create table if not exists public.repair_quote_requests (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  property_id uuid not null references public.properties (id) on delete cascade,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  items       jsonb not null,                                       -- [{ "t", "s", "u", "k" }]
  sent_to     text not null,
  body        text check (body is null or char_length(body) <= 5000), -- as the owner last saw it
  created_at  timestamptz not null default now()
);
alter table public.repair_quote_requests enable row level security;
drop policy if exists "owner or admin reads quote requests" on public.repair_quote_requests;
create policy "owner or admin reads quote requests" on public.repair_quote_requests for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());
revoke all on public.repair_quote_requests from anon, authenticated;
grant select on public.repair_quote_requests to authenticated;

-- A published report of mine, or an error.
create or replace function public.my_report(p_booking uuid) returns public.reports
language plpgsql stable security definer set search_path = public as $$
declare b public.bookings; r public.reports;
begin
  select * into b from public.bookings where id = p_booking and owner_id = auth.uid();
  if not found then raise exception 'Booking not found' using errcode = 'P0002'; end if;
  select * into r from public.reports where booking_id = b.id;
  if not found or r.published_at is null or b.status <> 'report_ready' then
    raise exception 'The report isn''t ready yet' using errcode = '22023';
  end if;
  return r;
end $$;

create or replace function public.mark_repair_interest(p_booking uuid, p_item int) returns boolean
language plpgsql security definer set search_path = public as $$
declare r public.reports; b public.bookings; f jsonb;
begin
  r := public.my_report(p_booking);
  select * into b from public.bookings where id = p_booking;
  f := case when jsonb_typeof(r.findings) = 'array' and p_item between 0 and 199 then r.findings -> p_item end;
  if f is null or coalesce(f ->> 's', '') not in ('watch', 'bad') or nullif(trim(coalesce(f ->> 't', '')), '') is null then
    raise exception 'Pick something marked to watch or to fix' using errcode = '22023';
  end if;
  insert into public.repair_interest (booking_id, item_no, property_id, owner_id, item_level, item_text, trade)
  values (b.id, p_item, b.property_id, b.owner_id, f ->> 's', left(trim(f ->> 't'), 500),
          coalesce(nullif(f ->> 'k', ''), public.trade_guess(f ->> 't')))
  on conflict (booking_id, item_no) do nothing;
  return true;
end $$;

-- Note a quote request before the owner's mail app opens. The items come from the report itself.
create or replace function public.note_quote_request(p_booking uuid, p_items int[], p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.reports; b public.bookings; its jsonb := '[]'::jsonb; f jsonb; i int; new_id uuid; addr text;
begin
  r := public.my_report(p_booking);
  select * into b from public.bookings where id = p_booking;
  if p_items is null or cardinality(p_items) = 0 then raise exception 'Pick at least one item' using errcode = '22023'; end if;
  if cardinality(p_items) > 50 then raise exception 'Too many items' using errcode = '22023'; end if;
  foreach i in array p_items loop
    f := case when jsonb_typeof(r.findings) = 'array' and i between 0 and 199 then r.findings -> i end;
    if f is null or coalesce(f ->> 's', '') not in ('watch', 'bad') then
      raise exception 'Pick items marked to watch or to fix' using errcode = '22023';
    end if;
    its := its || jsonb_build_array(jsonb_build_object('t', left(f ->> 't', 500), 's', f ->> 's', 'u', f ->> 'u',
             'k', coalesce(nullif(f ->> 'k', ''), public.trade_guess(f ->> 't'))));
  end loop;
  -- One a minute at most per booking, so a double tap doesn't count twice.
  if exists (select 1 from public.repair_quote_requests where booking_id = b.id and created_at > now() - interval '1 minute') then
    select id into new_id from public.repair_quote_requests where booking_id = b.id order by created_at desc limit 1;
    return new_id;
  end if;
  select quote_email into addr from public.pricing_settings where id = 1;
  insert into public.repair_quote_requests (booking_id, property_id, owner_id, items, sent_to, body)
  values (b.id, b.property_id, b.owner_id, its, addr, left(p_body, 5000))
  returning id into new_id;
  return new_id;
end $$;

-- Move the earlier fix requests into the interest list, then retire them.
do $$ begin
  if to_regclass('public.fix_requests') is not null then
    insert into public.repair_interest (booking_id, item_no, property_id, owner_id, item_level, item_text, trade, created_at)
    select booking_id, item_no, property_id, owner_id, item_level, item_text, public.trade_guess(item_text), created_at
      from public.fix_requests
    on conflict (booking_id, item_no) do nothing;
  end if;
end $$;
drop function if exists public.request_fix(uuid, int, text, text);
drop table if exists public.fix_requests;
drop function if exists public.fix_requests_touch();

revoke execute on function public.my_report(uuid) from public, anon, authenticated;
revoke execute on function public.mark_repair_interest(uuid, int) from public, anon;
revoke execute on function public.note_quote_request(uuid, int[], text) from public, anon;
grant  execute on function public.mark_repair_interest(uuid, int) to authenticated;
grant  execute on function public.note_quote_request(uuid, int[], text) to authenticated;

notify pgrst, 'reload schema';
