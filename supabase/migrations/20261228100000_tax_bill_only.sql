-- Owners can send just the property tax bill: typing its numbers is optional, because the
-- team reads them off the bill. An admin adds them with set_tax_numbers before checking the place.
create or replace function public.submit_ownership(
p_property uuid, p_municipality text, p_municipality_other text, p_holding text, p_deed_no text, p_deed_year int, p_deed_office text,
p_deed_path text, p_tax_path text, p_id_path text, p_id_kind text, p_extra_path text, p_declare boolean,
p_bill_path text, p_consumer_no text, p_supplier text, p_deed_names_path text default null, p_assessment text default null
) returns text
language plpgsql security definer set search_path = public as $$
declare
pl public.properties;
prefix text := auth.uid()::text || '/' || p_property::text || '/';
muni_other text := nullif(trim(coalesce(p_municipality_other, '')), '');
holding text := upper(regexp_replace(trim(coalesce(p_holding, '')), '\s+', ' ', 'g'));
assess text := upper(regexp_replace(trim(coalesce(p_assessment, '')), '\s+', ' ', 'g'));
consumer text := regexp_replace(coalesce(p_consumer_no, ''), '[^0-9]', '', 'g');
dno text := nullif(trim(coalesce(p_deed_no, '')), '');
doff text := nullif(trim(coalesce(p_deed_office, '')), '');
dpath text := nullif(trim(coalesce(p_deed_path, '')), '');
bpath text := nullif(trim(coalesce(p_bill_path, '')), '');
npath text := nullif(trim(coalesce(p_deed_names_path, '')), '');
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
-- KMC prints one number, the Assessee No.; other bills have an assessment number and often a holding number.
-- The numbers are optional: the team can read them off the tax bill, which is always needed.
if p_municipality = 'kmc' then
holding := regexp_replace(case when assess <> '' then assess else holding end, '[^0-9]', '', 'g');
if holding = '' then holding := null;
elsif holding !~ '^[0-9]{12}$' then raise exception 'The KMC assessee number has 12 digits' using errcode = '22023'; end if;
assess := holding;
else
if assess = '' then assess := null;
elsif assess !~ '^[A-Z0-9][A-Z0-9 /.-]{1,38}[A-Z0-9]$' then
raise exception 'Check the assessment number on your property tax bill' using errcode = '22023';
end if;
if holding = '' then holding := null;
elsif holding !~ '^[A-Z0-9][A-Z0-9 /.-]{1,38}[A-Z0-9]$' then
raise exception 'Check the holding number on your property tax bill' using errcode = '22023';
end if;
end if;
if nullif(trim(coalesce(p_tax_path, '')), '') is null then raise exception 'Upload your property tax bill' using errcode = '22023'; end if;
if dno is null or char_length(dno) > 40 then raise exception 'Add the deed number' using errcode = '22023'; end if;
if p_deed_year is null or p_deed_year < 1900 or p_deed_year > extract(year from now())::int then
raise exception 'Add the year the deed was registered' using errcode = '22023';
end if;
if doff is null or char_length(doff) > 80 then raise exception 'Add the registration office' using errcode = '22023'; end if;
if dpath is null then raise exception 'Upload a photo of the deed''s first page' using errcode = '22023'; end if;
-- A full deed sent before 18 Dec 2026 stays valid: keeping it needs no second page.
if npath is null and not coalesce(dpath = pl.deed_doc_path and pl.deed_names_path is null, false) then
raise exception 'Upload a photo of the deed''s page that names the buyers' using errcode = '22023';
end if;
if p_id_kind is null or p_id_kind not in ('aadhaar', 'pan', 'passport', 'oci', 'voter', 'driving') then
raise exception 'Choose which ID you uploaded' using errcode = '22023';
end if;
if p_supplier is null or p_supplier not in ('cesc', 'wbsedcl', 'other') then
raise exception 'Choose who sends your electricity bill' using errcode = '22023';
end if;
if consumer !~ '^[0-9]{6,15}$' then raise exception 'Add the consumer number from your electricity bill' using errcode = '22023'; end if;
if bpath is null then raise exception 'Upload a recent electricity bill' using errcode = '22023'; end if;
if p_declare is not true then raise exception 'Tick the declaration' using errcode = '22023'; end if;
foreach f in array array[p_tax_path, p_id_path, dpath, bpath, coalesce(extra, prefix || 'none'), coalesce(npath, prefix || 'none')] loop
if f is null or f not like prefix || '%' then raise exception 'Upload the file first' using errcode = '22023'; end if;
end loop;
foreach f in array array_remove(array[dpath, p_tax_path, p_id_path, bpath, extra, npath], null) loop
if not exists (select 1 from storage.objects where bucket_id = 'ownership-docs' and name = f) then
raise exception 'Upload the file first' using errcode = '22023';
end if;
end loop;
next_status := case when pl.ownership_status = 'free_ok' then 'free_ok' else 'uploaded' end;
update public.properties set
municipality = p_municipality, municipality_other = case when p_municipality = 'other' then muni_other end, holding_no = holding, assessment_no = assess,
kmc_assessee_no = case when p_municipality = 'kmc' then holding end, deed_no = dno, deed_year = p_deed_year, deed_office = doff,
deed_doc_path = dpath, deed_names_path = npath, tax_doc_path = p_tax_path, id_doc_path = p_id_path, id_doc_kind = p_id_kind,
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
revoke execute on function public.submit_ownership(uuid, text, text, text, text, int, text, text, text, text, text, text, boolean, text, text, text, text, text) from public, anon;
grant  execute on function public.submit_ownership(uuid, text, text, text, text, int, text, text, text, text, text, text, boolean, text, text, text, text, text) to authenticated;

create or replace function public.set_tax_numbers(p_property uuid, p_assessment text, p_holding text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
pl public.properties;
assess text := upper(regexp_replace(trim(coalesce(p_assessment, '')), '\s+', ' ', 'g'));
holding text := upper(regexp_replace(trim(coalesce(p_holding, '')), '\s+', ' ', 'g'));
begin
if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
select * into pl from public.properties where id = p_property for update;
if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
if pl.municipality = 'kmc' or (pl.municipality is null and pl.kmc_assessee_no is not null) then
assess := regexp_replace(assess, '[^0-9]', '', 'g');
if assess !~ '^[0-9]{12}$' then raise exception 'The KMC assessee number has 12 digits' using errcode = '22023'; end if;
update public.properties set assessment_no = assess, holding_no = assess, kmc_assessee_no = assess where id = p_property;
else
if assess !~ '^[A-Z0-9][A-Z0-9 /.-]{1,38}[A-Z0-9]$' then raise exception 'Check the assessment number' using errcode = '22023'; end if;
if holding = '' then holding := null;
elsif holding !~ '^[A-Z0-9][A-Z0-9 /.-]{1,38}[A-Z0-9]$' then raise exception 'Check the holding number' using errcode = '22023'; end if;
update public.properties set assessment_no = assess, holding_no = holding where id = p_property;
end if;
end $$;
revoke execute on function public.set_tax_numbers(uuid, text, text) from public, anon;
grant  execute on function public.set_tax_numbers(uuid, text, text) to authenticated;
