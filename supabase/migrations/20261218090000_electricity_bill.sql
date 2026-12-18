-- 1) Not only KMC: the owner says which municipality the home is in and gives its holding (assessee) number.
--    The office checks the municipal record for the owner's name. Earlier KMC entries carry over as KMC.
-- 2) The tax record proves who holds which holding, but not which door it is. A recent electricity bill carries the
-- full postal address and a consumer number, and the sakha's meter reading photo shows the meter, so the office
-- can tie the papers to this home.

alter table public.properties
  add column if not exists elec_bill_path   text,
  add column if not exists elec_consumer_no text check (elec_consumer_no ~ '^[0-9]{6,15}$'),
  add column if not exists elec_supplier    text check (elec_supplier in ('cesc', 'wbsedcl', 'other'));

alter table public.properties
  add column if not exists municipality       text check (municipality in ('kmc', 'rajpur_sonarpur', 'bidhannagar', 'other')),
  add column if not exists municipality_other text check (char_length(municipality_other) between 2 and 60),
  add column if not exists holding_no         text check (char_length(holding_no) between 3 and 40);
update public.properties set municipality = 'kmc', holding_no = kmc_assessee_no
 where kmc_assessee_no is not null and holding_no is null;

alter table public.ownership_reviews
  add column if not exists bill_match boolean not null default false;  -- name and address on the electricity bill match

alter table public.bookings
  add column if not exists meter_match      boolean,     -- consumer number on the meter matches the bill; null = not checked
  add column if not exists meter_checked_at timestamptz,
  add column if not exists meter_checked_by uuid references auth.users(id) on delete set null;

-- Owners send the bill with their papers. Places sent before this keep what they have.
drop function if exists public.submit_ownership(uuid, text, text, int, text, text, text, text, text, text, boolean);
create or replace function public.submit_ownership(
  p_property uuid, p_municipality text, p_municipality_other text, p_holding text, p_deed_no text, p_deed_year int, p_deed_office text,
  p_deed_path text, p_tax_path text, p_id_path text, p_id_kind text, p_extra_path text, p_declare boolean,
  p_bill_path text, p_consumer_no text, p_supplier text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  pl public.properties;
  prefix text := auth.uid()::text || '/' || p_property::text || '/';
  muni_other text := nullif(trim(coalesce(p_municipality_other, '')), '');
  holding text := upper(regexp_replace(trim(coalesce(p_holding, '')), '\s+', ' ', 'g'));
  consumer text := regexp_replace(coalesce(p_consumer_no, ''), '[^0-9]', '', 'g');
  dno text := nullif(trim(coalesce(p_deed_no, '')), '');
  doff text := nullif(trim(coalesce(p_deed_office, '')), '');
  dpath text := nullif(trim(coalesce(p_deed_path, '')), '');
  bpath text := nullif(trim(coalesce(p_bill_path, '')), '');
  extra text := nullif(trim(coalesce(p_extra_path, '')), '');
  next_status text;
  f text;
begin
  select * into pl from public.properties where id = p_property and owner_id = auth.uid() for update;
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
  if pl.ownership_status = 'verified' then raise exception 'These papers are already checked' using errcode = '22023'; end if;
  if pl.ownership_status = 'declined' then raise exception 'Please write to us about this place' using errcode = '22023'; end if;
  if p_municipality is null or p_municipality not in ('kmc', 'rajpur_sonarpur', 'bidhannagar', 'other') then
    raise exception 'Choose which municipality your place is in' using errcode = '22023';
  end if;
  if p_municipality = 'other' and (muni_other is null or char_length(muni_other) > 60) then
    raise exception 'Write which municipality your place is in' using errcode = '22023';
  end if;
  if p_municipality = 'kmc' then
    holding := regexp_replace(holding, '[^0-9]', '', 'g');
    if holding !~ '^[0-9]{12}$' then raise exception 'The KMC assessee number has 12 digits' using errcode = '22023'; end if;
  elsif holding !~ '^[A-Z0-9][A-Z0-9 /.-]{1,38}[A-Z0-9]$' then
    raise exception 'Add the holding number from your property tax bill' using errcode = '22023';
  end if;
  if dno is null or char_length(dno) > 40 then raise exception 'Add the deed number' using errcode = '22023'; end if;
  if p_deed_year is null or p_deed_year < 1900 or p_deed_year > extract(year from now())::int then
    raise exception 'Add the year the deed was registered' using errcode = '22023';
  end if;
  if doff is null or char_length(doff) > 80 then raise exception 'Add the registration office' using errcode = '22023'; end if;
  if dpath is null then raise exception 'Upload the deed' using errcode = '22023'; end if;
  if p_id_kind is null or p_id_kind not in ('aadhaar', 'pan', 'passport', 'oci', 'voter', 'driving') then
    raise exception 'Choose which ID you uploaded' using errcode = '22023';
  end if;
  if p_supplier is null or p_supplier not in ('cesc', 'wbsedcl', 'other') then
    raise exception 'Choose who sends your electricity bill' using errcode = '22023';
  end if;
  if consumer !~ '^[0-9]{6,15}$' then raise exception 'Add the consumer number from your electricity bill' using errcode = '22023'; end if;
  if bpath is null then raise exception 'Upload a recent electricity bill' using errcode = '22023'; end if;
  if p_declare is not true then raise exception 'Tick the declaration' using errcode = '22023'; end if;
  foreach f in array array[p_tax_path, p_id_path, dpath, bpath, coalesce(extra, prefix || 'none')] loop
    if f is null or f not like prefix || '%' then raise exception 'Upload the file first' using errcode = '22023'; end if;
  end loop;
  foreach f in array array_remove(array[dpath, p_tax_path, p_id_path, bpath, extra], null) loop
    if not exists (select 1 from storage.objects where bucket_id = 'ownership-docs' and name = f) then
      raise exception 'Upload the file first' using errcode = '22023';
    end if;
  end loop;
  next_status := case when pl.ownership_status = 'free_ok' then 'free_ok' else 'uploaded' end;
  update public.properties set
    municipality = p_municipality, municipality_other = case when p_municipality = 'other' then muni_other end, holding_no = holding,
    kmc_assessee_no = case when p_municipality = 'kmc' then holding end, deed_no = dno, deed_year = p_deed_year, deed_office = doff,
    deed_doc_path = dpath, tax_doc_path = p_tax_path, id_doc_path = p_id_path, id_doc_kind = p_id_kind,
    extra_doc_path = extra, ownership_doc_path = coalesce(dpath, p_tax_path),
    elec_bill_path = bpath, elec_consumer_no = consumer, elec_supplier = p_supplier,
    owner_declared_at = now(), papers_sent_at = now(),
    ownership_status = next_status,
    ownership_checked_at = case when next_status = 'free_ok' then pl.ownership_checked_at end,
    ownership_note = case when next_status = 'free_ok' then pl.ownership_note end
  where id = p_property;
  perform public.log_status('place', p_property, pl.ownership_status, next_status,
    case when next_status = 'free_ok' then 'Owner sent the deed to check' else 'Owner sent papers' end);
  return next_status;
end $$;
revoke execute on function public.submit_ownership(uuid, text, text, text, text, int, text, text, text, text, text, text, boolean, text, text, text) from public, anon;
grant  execute on function public.submit_ownership(uuid, text, text, text, text, int, text, text, text, text, text, text, boolean, text, text, text) to authenticated;

-- When the owner sent an electricity bill, its name and address have to be checked before any OK.
create or replace function public.review_ownership(p_property uuid, p_decision text, p_note text default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  pl public.properties;
  r public.ownership_reviews;
  note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_decision not in ('uploaded', 'free_ok', 'verified', 'rejected', 'declined') then raise exception 'Unknown decision' using errcode = '22023'; end if;
  select * into pl from public.properties where id = p_property for update;
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
  if char_length(note) > 600 then raise exception 'Keep the note to the owner under 600 characters' using errcode = '22023'; end if;
  select * into r from public.ownership_reviews where property_id = p_property;
  if p_decision = 'uploaded' then
    if pl.papers_sent_at is null then raise exception 'The owner hasn''t sent any papers yet' using errcode = '22023'; end if;
  elsif p_decision = 'free_ok' then
    if pl.tax_doc_path is null or pl.id_doc_path is null or pl.holding_no is null then
      raise exception 'The owner hasn''t sent their ID and property tax bill yet' using errcode = '22023';
    end if;
    if r.property_id is null or not (r.kmc_match and r.id_match and r.call_done) then
      raise exception 'Tick these first: Tax record names the owner, ID matches, call with the key holder done' using errcode = '22023';
    end if;
    if pl.elec_bill_path is not null and not r.bill_match then
      raise exception 'Tick Electricity bill matches first' using errcode = '22023';
    end if;
    if coalesce(trim(r.name_on_id), '') = '' or coalesce(trim(r.name_on_tax), '') = '' then
      raise exception 'Write down the name on the ID and on the tax record first' using errcode = '22023';
    end if;
  elsif p_decision = 'verified' then
    if pl.deed_doc_path is null or pl.tax_doc_path is null or pl.id_doc_path is null or pl.holding_no is null then
      raise exception 'The owner hasn''t sent all the papers yet. Without the deed, the most you can give is OK for free visit.' using errcode = '22023';
    end if;
    if r.property_id is null or not (r.deed_found and r.no_later_sale and r.kmc_match and r.id_match) then
      raise exception 'Tick the four checks first: deed found, no later sale, Tax record names the owner, ID matches' using errcode = '22023';
    end if;
    if pl.elec_bill_path is not null and not r.bill_match then
      raise exception 'Tick Electricity bill matches first' using errcode = '22023';
    end if;
    if coalesce(trim(r.name_on_id), '') = '' or coalesce(trim(r.name_on_deed), '') = '' or coalesce(trim(r.name_on_tax), '') = '' then
      raise exception 'Write down the name on the ID, the deed and the tax record first' using errcode = '22023';
    end if;
  elsif note is null then
    raise exception 'Add a note for the owner saying what''s needed or why' using errcode = '22023';
  end if;
  insert into public.ownership_reviews (property_id) values (p_property) on conflict (property_id) do nothing;
  update public.ownership_reviews set decision = case when p_decision in ('verified', 'rejected', 'declined') then p_decision end,
    decided_at = now(), decided_by = auth.uid(), updated_at = now()
  where property_id = p_property;
  update public.properties set ownership_status = p_decision,
    ownership_checked_at = case when p_decision = 'uploaded' then null else now() end,
    ownership_note = case when p_decision in ('rejected', 'declined', 'free_ok') then note end
  where id = p_property;
  perform public.log_status('place', p_property, pl.ownership_status, p_decision, note);
  return p_decision;
end $$;
revoke execute on function public.review_ownership(uuid, text, text) from public, anon;
grant  execute on function public.review_ownership(uuid, text, text) to authenticated;

-- The admin's tick beside the sakha's meter reading photo: the consumer number on the meter matches the bill.
create or replace function public.set_meter_match(p_booking uuid, p_match boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  update public.bookings set meter_match = p_match,
    meter_checked_at = case when p_match is null then null else now() end,
    meter_checked_by = case when p_match is null then null else auth.uid() end
  where id = p_booking;
  if not found then raise exception 'Booking not found' using errcode = 'P0002'; end if;
end $$;
revoke execute on function public.set_meter_match(uuid, boolean) from public, anon;
grant  execute on function public.set_meter_match(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
