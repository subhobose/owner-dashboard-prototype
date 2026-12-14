-- Launch offer: each owner's first inspection costs a set price (₹750 to start). The admin can change
-- that price or switch the offer off on the Prices page. Visits 2 to 5 stay at the introductory
-- price, and from the 6th the size-and-value price applies, never below the lowest price.
-- If the first-visit price is set to ₹0, the first inspection is free: it needs no payment, the owner
-- must upload proof of ownership before booking it, it can't be scheduled until an admin has checked
-- that proof, and each owner account gets one free visit. Safe to run more than once.

alter table public.pricing_settings
  add column if not exists first_offer boolean not null default true;
alter table public.pricing_settings
  add column if not exists first_price_paise integer not null default 75000 check (first_price_paise >= 0);

-- Marks a booking that was free (first-visit price set to ₹0).
alter table public.bookings
  add column if not exists free_offer boolean not null default false;

-- One free inspection per owner account (a cancelled one doesn't count).
create unique index if not exists bookings_one_free_per_owner
  on public.bookings (owner_id) where free_offer and status <> 'cancelled';

-- The browser can't set free_offer: only the server functions write bookings, and the admin's
-- column grant (status, inspector, times, live link) doesn't include it.

create or replace function public.price_core(p_rooms int, p_sqft int, p_rate int, p_visit_no int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  s public.pricing_settings;
  subtotal bigint; valuation bigint; mult numeric; formula bigint; amount bigint; intro boolean; offer boolean;
begin
  select * into s from public.pricing_settings where id = 1;
  subtotal  := s.base_paise + s.per_room_paise::bigint * p_rooms + s.per_sqft_paise::bigint * p_sqft;
  valuation := p_sqft::bigint * p_rate;
  mult := case when valuation < s.band1_upto_rupees then s.band1_multiplier
               when valuation <= s.band2_upto_rupees then s.band2_multiplier
               else s.top_multiplier end;
  formula := round(subtotal * mult / 100) * 100;            -- whole rupees
  intro := p_visit_no <= s.intro_visits;
  offer := s.first_offer and p_visit_no = 1;               -- launch offer: the first one costs less
  -- After the introductory ones, never below the lowest price.
  amount := case when offer then s.first_price_paise
                 when intro then s.intro_price_paise
                 else greatest(formula, s.min_price_paise) end;
  return jsonb_build_object(
    'visit_no', p_visit_no, 'intro', intro, 'intro_visits', s.intro_visits,
    'intro_left_after', greatest(s.intro_visits - p_visit_no, 0),
    'intro_price_paise', s.intro_price_paise,
    'first_offer', s.first_offer,                              -- the launch offer is on
    'first_price_paise', s.first_price_paise,                  -- what a first inspection costs under it
    'offer', offer,                                            -- this visit is the offer one
    'free', offer and s.first_price_paise = 0,                 -- and it costs nothing
    'rooms', p_rooms, 'sqft', p_sqft, 'rate_per_sqft', p_rate, 'valuation_rupees', valuation,
    'base_paise', s.base_paise, 'per_room_paise', s.per_room_paise, 'per_sqft_paise', s.per_sqft_paise,
    'subtotal_paise', subtotal, 'multiplier', mult,
    'formula_paise', formula,                                  -- the size-and-value price
    'min_price_paise', s.min_price_paise,                      -- the lowest price after the introductory ones
    'floored', formula < s.min_price_paise,                    -- true when the lowest price applies instead
    'amount_paise', amount,                                    -- what this visit costs
    -- On the offer visit the inspector still gets their share of the introductory price.
    'inspector_paise', round((case when offer then s.intro_price_paise else amount end) * s.inspector_share / 100) * 100);
end $$;

-- Admin: on-site count. A first-visit offer (free or reduced) keeps the price the owner was charged,
-- whatever the count or the current settings.
create or replace function public.apply_onsite_count(p_booking uuid, p_bedrooms int, p_living int, p_kitchens int,
                                                     p_bathrooms int, p_sqft int, p_update_place boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.bookings; q jsonb; adjusted int; insp int;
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
  if b.free_offer or coalesce((b.price_detail ->> 'offer')::boolean, false) then
    adjusted := b.amount_paise; insp := b.inspector_paise;
  else
    adjusted := (q ->> 'amount_paise')::int; insp := (q ->> 'inspector_paise')::int;
  end if;
  update public.bookings set
    onsite_detail = jsonb_build_object('bedrooms', p_bedrooms, 'living_rooms', p_living, 'kitchens', p_kitchens,
                                       'bathrooms', p_bathrooms, 'sqft', p_sqft, 'quote', q),
    adjusted_amount_paise = adjusted,
    adjustment_paise = adjusted - b.amount_paise,
    inspector_paise = insp
  where id = b.id;
  if p_update_place then
    update public.properties set bedrooms = p_bedrooms, living_rooms = p_living, kitchens = p_kitchens,
      bathrooms = p_bathrooms, carpet_sqft = p_sqft where id = b.property_id;
  end if;
  return jsonb_build_object('adjusted_amount_paise', adjusted, 'adjustment_paise', adjusted - b.amount_paise,
                            'inspector_paise', insp);
end $$;

-- A free visit can't be scheduled or carried out until the place's proof of ownership is checked,
-- so the offer can't be used to get into someone else's home.
create or replace function public.free_visit_needs_proof() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.free_offer
     and (new.status in ('scheduled', 'visited') or new.visit_at is not null)
     and (new.status is distinct from old.status or new.visit_at is distinct from old.visit_at)
     and not exists (select 1 from public.properties
                     where id = new.property_id and ownership_status = 'verified') then
    raise exception 'Check the proof of ownership before setting up a free inspection' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists bookings_free_needs_proof on public.bookings;
create trigger bookings_free_needs_proof before update on public.bookings
  for each row execute function public.free_visit_needs_proof();

-- Same access as before: only the server side calls these directly.
revoke execute on function public.price_core(int, int, int, int) from public, anon, authenticated;
revoke execute on function public.free_visit_needs_proof() from public, anon, authenticated;
revoke execute on function public.apply_onsite_count(uuid, int, int, int, int, int, boolean) from public, anon;
grant  execute on function public.price_core(int, int, int, int) to service_role;
grant  execute on function public.apply_onsite_count(uuid, int, int, int, int, int, boolean) to authenticated;
