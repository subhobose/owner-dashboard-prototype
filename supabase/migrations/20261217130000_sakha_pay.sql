-- A sakha is paid a fixed amount per visit (₹500 to start), set by the admin under Prices, in place of a
-- share of the price. Free and paid visits pay the same. Visits not done yet move to the new pay.
alter table public.pricing_settings add column if not exists inspector_pay_paise integer not null default 50000
  check (inspector_pay_paise between 0 and 10000000);
update public.pricing_settings set inspector_pay_paise = 50000 where id = 1;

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
    -- The sakha gets the same fixed pay for every visit, free or paid.
    'inspector_paise', s.inspector_pay_paise);
end $$;

update public.bookings set inspector_paise = (select inspector_pay_paise from public.pricing_settings where id = 1)
where status in ('awaiting_payment', 'paid', 'scheduled');

notify pgrst, 'reload schema';
