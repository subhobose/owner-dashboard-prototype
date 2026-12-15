-- Visit codes become an 8-digit PIN, unique for every booking, shown as two groups of four
-- ("4821 7730"). Only the owner and the inspector see it; the inspector says it on camera at the
-- door. Bookings not yet visited get a new PIN; visited and cancelled ones keep their old code,
-- because their videos already have it said aloud.
create or replace function public.new_visit_code() returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  b bytea;
  d text;
  code text;
begin
  for attempt in 1..50 loop
    -- Digits from a secure random source; bytes 250-255 are skipped so each digit is equally likely.
    d := '';
    while length(d) < 8 loop
      b := extensions.gen_random_bytes(16);
      for i in 0..15 loop
        if length(d) < 8 and get_byte(b, i) < 250 then d := d || (get_byte(b, i) % 10)::text; end if;
      end loop;
    end loop;
    code := substr(d, 1, 4) || ' ' || substr(d, 5, 4);
    exit when not exists (select 1 from public.bookings where visit_code = code);
  end loop;
  return code;
end $$;
revoke execute on function public.new_visit_code() from public, anon, authenticated;

-- New PINs for every booking still to be visited.
update public.bookings set visit_code = public.new_visit_code()
 where status in ('awaiting_payment', 'paid', 'scheduled');

-- No two bookings ever share a PIN. (Old word codes on past visits are left as they were.)
create unique index if not exists bookings_visit_pin_unique on public.bookings (visit_code)
  where visit_code ~ '^[0-9]{4} [0-9]{4}$';
