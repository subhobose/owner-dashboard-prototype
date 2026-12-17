-- The deed is required when an owner sends their papers. The checks stay staged: the ID and the KMC tax
-- bill are enough for the admin to mark the place OK for its free first visit, and the deed is checked
-- in the background before any paid visit. Places sent in earlier without a deed show as "deed missing"
-- for the admin, who asks the owner for it.
create or replace function public.submit_ownership(
  p_property uuid, p_assessee text, p_deed_no text, p_deed_year int, p_deed_office text,
  p_deed_path text, p_tax_path text, p_id_path text, p_id_kind text, p_extra_path text, p_declare boolean
) returns text
language plpgsql security definer set search_path = public as $$
declare
  pl public.properties;
  prefix text := auth.uid()::text || '/' || p_property::text || '/';
  assessee text := regexp_replace(coalesce(p_assessee, ''), '[^0-9]', '', 'g');
  dno text := nullif(trim(coalesce(p_deed_no, '')), '');
  doff text := nullif(trim(coalesce(p_deed_office, '')), '');
  dpath text := nullif(trim(coalesce(p_deed_path, '')), '');
  extra text := nullif(trim(coalesce(p_extra_path, '')), '');
  has_deed boolean;
  next_status text;
  f text;
begin
  select * into pl from public.properties where id = p_property and owner_id = auth.uid() for update;
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
  if pl.ownership_status = 'verified' then raise exception 'These papers are already checked' using errcode = '22023'; end if;
  if pl.ownership_status = 'declined' then raise exception 'Please write to us about this place' using errcode = '22023'; end if;
  if assessee !~ '^[0-9]{12}$' then raise exception 'The KMC assessee number has 12 digits' using errcode = '22023'; end if;
  has_deed := true;   -- the deed is always needed now; the admin checks it in the background
  if dno is null or char_length(dno) > 40 then raise exception 'Add the deed number' using errcode = '22023'; end if;
  if p_deed_year is null or p_deed_year < 1900 or p_deed_year > extract(year from now())::int then
    raise exception 'Add the year the deed was registered' using errcode = '22023';
  end if;
  if doff is null or char_length(doff) > 80 then raise exception 'Add the registration office' using errcode = '22023'; end if;
  if dpath is null then raise exception 'Upload the deed' using errcode = '22023'; end if;
  if p_id_kind is null or p_id_kind not in ('aadhaar', 'pan', 'passport', 'oci', 'voter', 'driving') then
    raise exception 'Choose which ID you uploaded' using errcode = '22023';
  end if;
  if p_declare is not true then raise exception 'Tick the declaration' using errcode = '22023'; end if;
  foreach f in array array[p_tax_path, p_id_path, coalesce(dpath, prefix || 'none'), coalesce(extra, prefix || 'none')] loop
    if f is null or f not like prefix || '%' then raise exception 'Upload the file first' using errcode = '22023'; end if;
  end loop;
  foreach f in array array_remove(array[dpath, p_tax_path, p_id_path, extra], null) loop
    if not exists (select 1 from storage.objects where bucket_id = 'ownership-docs' and name = f) then
      raise exception 'Upload the file first' using errcode = '22023';
    end if;
  end loop;
  next_status := case when pl.ownership_status = 'free_ok' then 'free_ok' else 'uploaded' end;
  update public.properties set
    kmc_assessee_no = assessee, deed_no = dno, deed_year = case when has_deed then p_deed_year end, deed_office = doff,
    deed_doc_path = dpath, tax_doc_path = p_tax_path, id_doc_path = p_id_path, id_doc_kind = p_id_kind,
    extra_doc_path = extra, ownership_doc_path = coalesce(dpath, p_tax_path),
    owner_declared_at = now(), papers_sent_at = now(),
    ownership_status = next_status,
    ownership_checked_at = case when next_status = 'free_ok' then pl.ownership_checked_at end,
    ownership_note = case when next_status = 'free_ok' then pl.ownership_note end
  where id = p_property;
  perform public.log_status('place', p_property, pl.ownership_status, next_status,
    case when next_status = 'free_ok' then 'Owner sent ' || case when has_deed then 'the deed' else 'papers again' end || ' to check'
         else 'Owner sent papers' || case when has_deed then '' else ' (no deed yet)' end end);
  return next_status;
end $$;
revoke execute on function public.submit_ownership(uuid, text, text, int, text, text, text, text, text, text, boolean) from public, anon;
grant  execute on function public.submit_ownership(uuid, text, text, int, text, text, text, text, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
