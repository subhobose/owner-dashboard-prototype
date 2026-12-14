-- Lowest price: after the introductory inspections, no inspection costs less than this
-- (₹1,499 to start). A small place whose size-and-value price works out lower is charged it,
-- and the owner's breakdown shows both figures. Safe to run more than once.

alter table public.pricing_settings
  add column if not exists min_price_paise integer not null default 149900 check (min_price_paise >= 0);

create or replace function public.price_core(p_rooms int, p_sqft int, p_rate int, p_visit_no int) returns jsonb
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
  -- After the introductory ones, never below the lowest price.
  amount := case when intro then s.intro_price_paise else greatest(formula, s.min_price_paise) end;
  return jsonb_build_object(
    'visit_no', p_visit_no, 'intro', intro, 'intro_visits', s.intro_visits,
    'intro_left_after', greatest(s.intro_visits - p_visit_no, 0),
    'intro_price_paise', s.intro_price_paise,
    'rooms', p_rooms, 'sqft', p_sqft, 'rate_per_sqft', p_rate, 'valuation_rupees', valuation,
    'base_paise', s.base_paise, 'per_room_paise', s.per_room_paise, 'per_sqft_paise', s.per_sqft_paise,
    'subtotal_paise', subtotal, 'multiplier', mult,
    'formula_paise', formula,                                  -- the size-and-value price
    'min_price_paise', s.min_price_paise,                      -- the lowest price after the introductory ones
    'floored', formula < s.min_price_paise,                    -- true when the lowest price applies instead
    'amount_paise', amount,                                    -- what this visit costs
    'inspector_paise', round(amount * s.inspector_share / 100) * 100);
end $$;

create or replace function public.quote_place(p_property uuid, p_exclude uuid default null) returns jsonb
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
    'after_intro_paise', (nxt ->> 'amount_paise')::int,
    'after_intro_floored', (nxt ->> 'floored')::boolean);
end $$;

-- Same access as before: only the server side calls these directly.
revoke execute on function public.price_core(int, int, int, int) from public, anon, authenticated;
revoke execute on function public.quote_place(uuid, uuid) from public, anon, authenticated;
grant  execute on function public.price_core(int, int, int, int) to service_role;
grant  execute on function public.quote_place(uuid, uuid) to service_role;
