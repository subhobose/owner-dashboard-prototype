-- Codes for a free first inspection. The ₹750 launch price is switched off: without a code, a first
-- inspection costs the introductory price like visits 2 to 5. An owner who enters a working code when
-- booking gets their first inspection free. A code works only:
--   * while it's switched on and up to its last day (Kolkata time), if it has one,
--   * up to its number of uses, if it has one (a cancelled booking gives its use back),
--   * for the owner's first inspection, once per owner account and once per place (the same KMC
--     assessee number counts as the same place, whichever account added it).
-- A free visit is still set up only once the place's papers are approved.
-- Codes live only in the database (the admin adds them on the Prices page), never in this repo.
-- Safe to run more than once.

update public.pricing_settings set first_offer = false where id = 1;
alter table public.pricing_settings alter column first_offer set default false;

create table if not exists public.offer_codes (
  code       text primary key check (code ~ '^[A-Z0-9-]{4,24}$'),
  active     boolean not null default true,
  ends_on    date,                                         -- last day it works (Kolkata); empty = no end
  max_uses   int check (max_uses is null or max_uses between 1 and 100000),
  note       text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now()
);
alter table public.offer_codes enable row level security;
drop policy if exists offer_codes_admin on public.offer_codes;
create policy offer_codes_admin on public.offer_codes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.offer_codes to authenticated;

alter table public.bookings
  add column if not exists offer_code text references public.offer_codes (code) on update cascade;

-- One free inspection per place too, whichever account books it.
create unique index if not exists bookings_one_free_per_place
  on public.bookings (property_id) where free_offer and status <> 'cancelled';

-- Whether a code would make this booking free. p_exclude is the booking being paid, if any.
create or replace function public.offer_code_check(p_code text, p_owner uuid, p_property uuid, p_exclude uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.offer_codes; k text; used int;
begin
  k := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  select * into c from public.offer_codes where code = k;
  if not found or not c.active then
    return jsonb_build_object('ok', false, 'error', 'That code doesn''t work. Check the spelling.');
  end if;
  if c.ends_on is not null and c.ends_on < (now() at time zone 'Asia/Kolkata')::date then
    return jsonb_build_object('ok', false, 'error', 'That code has ended.');
  end if;
  if c.max_uses is not null then
    select count(*) into used from public.bookings
     where offer_code = k and status <> 'cancelled' and (p_exclude is null or id <> p_exclude);
    if used >= c.max_uses then
      return jsonb_build_object('ok', false, 'error', 'That code has been used up.');
    end if;
  end if;
  -- Only bookings that went ahead count here: an unpaid one started earlier doesn't block the code.
  if exists (select 1 from public.bookings where owner_id = p_owner and service_id = 'inspection'
             and status in ('paid', 'scheduled', 'visited', 'report_ready')
             and (p_exclude is null or id <> p_exclude)) then
    return jsonb_build_object('ok', false, 'error', 'This code is for your first inspection only.');
  end if;
  if exists (select 1 from public.bookings where owner_id = p_owner and free_offer and status <> 'cancelled'
             and (p_exclude is null or id <> p_exclude)) then
    return jsonb_build_object('ok', false, 'error', 'You''ve already had your free first inspection.');
  end if;
  -- The same place, even if another account added it: matched by its KMC assessee number.
  if exists (select 1 from public.bookings bk join public.properties pr on pr.id = bk.property_id
             where bk.free_offer and bk.status <> 'cancelled' and (p_exclude is null or bk.id <> p_exclude)
               and (bk.property_id = p_property
                    or pr.kmc_assessee_no = (select kmc_assessee_no from public.properties where id = p_property))) then
    return jsonb_build_object('ok', false, 'error', 'This place has already had a free inspection.');
  end if;
  return jsonb_build_object('ok', true, 'code', k, 'ends_on', c.ends_on);
end $$;

-- For the booking form: does this code work for one of my places?
create or replace function public.check_offer_code(p_code text, p_property uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid;
begin
  select owner_id into o from public.properties where id = p_property;
  if o is null or o <> auth.uid() then raise exception 'Place not found' using errcode = 'P0002'; end if;
  return public.offer_code_check(p_code, o, p_property, null);
end $$;

-- Backstop on the server: a booking can only carry a code that works, checked with the code locked so
-- two bookings can't both take its last use.
create or replace function public.bookings_offer_code_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if new.offer_code is null then return new; end if;
  if tg_op = 'UPDATE' and old.offer_code is not distinct from new.offer_code then return new; end if;
  perform 1 from public.offer_codes where code = new.offer_code for update;
  r := public.offer_code_check(new.offer_code, new.owner_id, new.property_id, new.id);
  if not (r ->> 'ok')::boolean then
    raise exception '%', r ->> 'error' using errcode = '22023';
  end if;
  if not new.free_offer or new.amount_paise <> 0 then
    raise exception 'A booking with a code must be free' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists bookings_offer_code_guard on public.bookings;
create trigger bookings_offer_code_guard before insert or update of offer_code on public.bookings
  for each row execute function public.bookings_offer_code_guard();

revoke execute on function public.offer_code_check(text, uuid, uuid, uuid) from public, anon, authenticated;
grant  execute on function public.offer_code_check(text, uuid, uuid, uuid) to service_role;
revoke execute on function public.check_offer_code(text, uuid) from public, anon;
grant  execute on function public.check_offer_code(text, uuid) to authenticated;
revoke execute on function public.bookings_offer_code_guard() from public, anon, authenticated;

notify pgrst, 'reload schema';
