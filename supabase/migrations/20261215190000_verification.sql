-- Checking that a place is the owner's, and vetting inspectors, before anyone is sent.
--
-- Owners: add the place's KMC assessee number and deed details, and upload the registered deed,
-- the latest KMC tax bill and an ID. An admin checks them by hand on the KMC and registration
-- websites, records the checks and approves, asks for more, or declines.
--
-- Inspectors: an admin records the in-person meeting, the Aadhaar QR check, the court-record
-- search, the police clearance and the supervised visits.
--
-- The database refuses to assign an inspector to a booking until the place is approved and the
-- inspector's vetting is done. Bookings already assigned keep working.

-- ---------- Places: the papers ----------
alter table public.properties
  add column if not exists kmc_assessee_no  text check (kmc_assessee_no ~ '^[0-9]{12}$'),
  add column if not exists deed_no          text check (char_length(deed_no) between 1 and 40),
  add column if not exists deed_year        smallint check (deed_year between 1900 and 2100),
  add column if not exists deed_office      text check (char_length(deed_office) between 1 and 80),
  add column if not exists deed_doc_path    text,
  add column if not exists tax_doc_path     text,
  add column if not exists id_doc_path      text,
  add column if not exists id_doc_kind      text check (id_doc_kind in ('aadhaar', 'pan', 'passport', 'oci', 'voter', 'driving')),
  add column if not exists extra_doc_path   text,
  add column if not exists owner_declared_at timestamptz,
  add column if not exists papers_sent_at   timestamptz,
  add column if not exists ownership_note   text check (char_length(ownership_note) <= 600);

-- 'rejected' now means "we need more from you"; 'declined' is the end of it.
do $$ declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.properties'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%ownership_status%' loop
    execute format('alter table public.properties drop constraint %I', c);
  end loop;
end $$;
alter table public.properties add constraint properties_ownership_status_check
  check (ownership_status in ('none', 'uploaded', 'verified', 'rejected', 'declined'));

-- Owners still can't write any of these columns directly (only the place fields are granted);
-- they go through submit_ownership below.

-- Owner: send the place's papers. They wait for an admin to check them.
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
  extra text := nullif(trim(coalesce(p_extra_path, '')), '');
  f text;
begin
  select * into pl from public.properties where id = p_property and owner_id = auth.uid();
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
  if pl.ownership_status = 'verified' then raise exception 'These papers are already checked' using errcode = '22023'; end if;
  if pl.ownership_status = 'declined' then raise exception 'Please write to us about this place' using errcode = '22023'; end if;
  if assessee !~ '^[0-9]{12}$' then raise exception 'The KMC assessee number has 12 digits' using errcode = '22023'; end if;
  if dno is null or char_length(dno) > 40 then raise exception 'Add the deed number' using errcode = '22023'; end if;
  if p_deed_year is null or p_deed_year < 1900 or p_deed_year > extract(year from now())::int then
    raise exception 'Add the year the deed was registered' using errcode = '22023';
  end if;
  if doff is null or char_length(doff) > 80 then raise exception 'Add the registration office' using errcode = '22023'; end if;
  if p_id_kind is null or p_id_kind not in ('aadhaar', 'pan', 'passport', 'oci', 'voter', 'driving') then
    raise exception 'Choose which ID you uploaded' using errcode = '22023';
  end if;
  if p_declare is not true then raise exception 'Tick the declaration' using errcode = '22023'; end if;
  foreach f in array array[p_deed_path, p_tax_path, p_id_path, coalesce(extra, prefix || 'none')] loop
    if f is null or f not like prefix || '%' then raise exception 'Upload the file first' using errcode = '22023'; end if;
  end loop;
  foreach f in array array_remove(array[p_deed_path, p_tax_path, p_id_path, extra], null) loop
    if not exists (select 1 from storage.objects where bucket_id = 'ownership-docs' and name = f) then
      raise exception 'Upload the file first' using errcode = '22023';
    end if;
  end loop;
  update public.properties set
    kmc_assessee_no = assessee, deed_no = dno, deed_year = p_deed_year, deed_office = doff,
    deed_doc_path = p_deed_path, tax_doc_path = p_tax_path, id_doc_path = p_id_path, id_doc_kind = p_id_kind,
    extra_doc_path = extra, ownership_doc_path = p_deed_path,
    owner_declared_at = now(), papers_sent_at = now(),
    ownership_status = 'uploaded', ownership_checked_at = null, ownership_note = null
  where id = p_property;
  return 'uploaded';
end $$;
revoke execute on function public.submit_ownership(uuid, text, text, int, text, text, text, text, text, text, boolean) from public, anon;
grant  execute on function public.submit_ownership(uuid, text, text, int, text, text, text, text, text, text, boolean) to authenticated;

-- The old one-file proof is retired: an old page open in a browser gets a clear message.
create or replace function public.attach_ownership_doc(p_property uuid, p_path text) returns text
language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Please refresh the page: we now ask for the deed, the tax bill and an ID' using errcode = '22023';
end $$;

-- ---------- The admin's checks on a place ----------
create table if not exists public.ownership_reviews (
  property_id    uuid primary key references public.properties(id) on delete cascade,
  deed_found     boolean not null default false,  -- found on the registration website; number, date, office, address match
  no_later_sale  boolean not null default false,  -- no later deed where this owner sold it
  kmc_match      boolean not null default false,  -- KMC record for the assessee number matches the address and owner
  id_match       boolean not null default false,  -- name on the ID matches the deed and the tax record
  extra_ok       boolean not null default false,  -- heir, will or agent papers checked, when the names differ
  call_done      boolean not null default false,  -- three-way call with the key holder
  payment_match  boolean not null default false,  -- the payer's name matches, when they paid
  name_on_id     text check (char_length(name_on_id) <= 120),
  name_on_deed   text check (char_length(name_on_deed) <= 120),
  name_on_tax    text check (char_length(name_on_tax) <= 120),
  name_payer     text check (char_length(name_payer) <= 120),
  call_note      text check (char_length(call_note) <= 1000),
  internal_note  text check (char_length(internal_note) <= 2000),
  decision       text check (decision in ('verified', 'rejected', 'declined')),
  decided_at     timestamptz,
  decided_by     uuid references auth.users(id) on delete set null,
  updated_at     timestamptz not null default now()
);
alter table public.ownership_reviews enable row level security;
drop policy if exists "admin manages ownership reviews" on public.ownership_reviews;
create policy "admin manages ownership reviews" on public.ownership_reviews for all
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.ownership_reviews from anon;
grant select, insert, update on public.ownership_reviews to authenticated;

-- Admin: approve the place, ask the owner for more (with a note they see), or decline.
drop function if exists public.review_ownership(uuid, boolean);
create or replace function public.review_ownership(p_property uuid, p_decision text, p_note text default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  pl public.properties;
  r public.ownership_reviews;
  note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_decision not in ('verified', 'rejected', 'declined') then raise exception 'Unknown decision' using errcode = '22023'; end if;
  select * into pl from public.properties where id = p_property;
  if not found then raise exception 'Place not found' using errcode = 'P0002'; end if;
  if char_length(note) > 600 then raise exception 'Keep the note to the owner under 600 characters' using errcode = '22023'; end if;
  if p_decision = 'verified' then
    if pl.deed_doc_path is null or pl.tax_doc_path is null or pl.id_doc_path is null or pl.kmc_assessee_no is null then
      raise exception 'The owner hasn''t sent all the papers yet' using errcode = '22023';
    end if;
    select * into r from public.ownership_reviews where property_id = p_property;
    if not found or not (r.deed_found and r.no_later_sale and r.kmc_match and r.id_match) then
      raise exception 'Tick the four checks first: deed found, no later sale, KMC record matches, ID matches' using errcode = '22023';
    end if;
    if coalesce(trim(r.name_on_id), '') = '' or coalesce(trim(r.name_on_deed), '') = '' or coalesce(trim(r.name_on_tax), '') = '' then
      raise exception 'Write down the name on the ID, the deed and the tax record first' using errcode = '22023';
    end if;
  elsif note is null then
    raise exception 'Add a note for the owner saying what''s needed or why' using errcode = '22023';
  end if;
  insert into public.ownership_reviews (property_id) values (p_property) on conflict (property_id) do nothing;
  update public.ownership_reviews set decision = p_decision, decided_at = now(), decided_by = auth.uid(), updated_at = now()
  where property_id = p_property;
  update public.properties set ownership_status = p_decision, ownership_checked_at = now(), ownership_note = note
  where id = p_property;
  return p_decision;
end $$;
revoke execute on function public.review_ownership(uuid, text, text) from public, anon;
grant  execute on function public.review_ownership(uuid, text, text) to authenticated;

-- ---------- Inspector vetting (admins only; owners never see this) ----------
create table if not exists public.inspector_vetting (
  inspector_id        uuid primary key references public.inspectors(id) on delete cascade,
  met_on              date,                         -- met in person, photo taken
  aadhaar_checked_on  date,                         -- Aadhaar QR scanned with UIDAI's reader
  aadhaar_last4       text check (aadhaar_last4 ~ '^[0-9]{4}$'),
  court_checked_on    date,                         -- court-record search done
  court_clear         boolean not null default false,  -- nothing that fails (theft, fraud, violence, sexual offences)
  police_status       text not null default 'not_started' check (police_status in ('not_started', 'applied', 'clear', 'issue')),
  police_applied_on   date,
  supervised_visits   smallint not null default 0 check (supervised_visits between 0 and 50),
  note                text check (char_length(note) <= 2000),
  updated_at          timestamptz not null default now()
);
alter table public.inspector_vetting enable row level security;
drop policy if exists "admin manages vetting" on public.inspector_vetting;
create policy "admin manages vetting" on public.inspector_vetting for all
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.inspector_vetting from anon;
grant select, insert, update on public.inspector_vetting to authenticated;

-- Existing inspectors with a police date start with that recorded; the rest of the checklist is empty.
insert into public.inspector_vetting (inspector_id, police_status)
select id, 'clear' from public.inspectors where police_verified_on is not null
on conflict (inspector_id) do nothing;

-- How far an inspector can go:
--   'none'        vetting isn't done: can't be assigned
--   'supervised'  met, Aadhaar checked, court search clear, police applied or clear: only with someone with them
--   'solo'        all that, police clear with a date, and at least 2 supervised visits
create or replace function public.inspector_level(p_inspector uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when v.inspector_id is null or v.met_on is null or v.aadhaar_checked_on is null
      or v.court_checked_on is null or not v.court_clear or v.police_status not in ('applied', 'clear') then 'none'
    when v.police_status = 'clear' and i.police_verified_on is not null and v.supervised_visits >= 2 then 'solo'
    else 'supervised' end
  from public.inspectors i left join public.inspector_vetting v on v.inspector_id = i.id
  where i.id = p_inspector
$$;
revoke execute on function public.inspector_level(uuid) from public, anon;
grant  execute on function public.inspector_level(uuid) to authenticated;

-- ---------- Bookings: no inspector until the place is approved and the inspector is vetted ----------
alter table public.bookings
  add column if not exists supervised_by text check (char_length(supervised_by) <= 80);
grant update (supervised_by) on public.bookings to authenticated;

create or replace function public.booking_assign_checks() returns trigger
language plpgsql security definer set search_path = public as $$
declare lvl text;
begin
  if new.inspector_id is null then return new; end if;
  if tg_op = 'UPDATE'
     and new.inspector_id is not distinct from old.inspector_id
     and new.supervised_by is not distinct from old.supervised_by
     and not (new.status = 'scheduled' and old.status is distinct from 'scheduled') then
    return new;   -- nothing about who goes has changed (an inspector finishing a visit, a new time)
  end if;
  if not exists (select 1 from public.properties where id = new.property_id and ownership_status = 'verified') then
    raise exception 'Approve this place''s papers before assigning an inspector' using errcode = '22023';
  end if;
  lvl := public.inspector_level(new.inspector_id);
  if lvl is null or lvl = 'none' then
    raise exception 'Finish this inspector''s vetting before assigning them' using errcode = '22023';
  end if;
  if lvl = 'supervised' and coalesce(trim(new.supervised_by), '') = '' then
    raise exception 'This inspector needs someone with them until the police result is clear and they''ve done 2 supervised visits. Add who goes with them.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.booking_assign_checks() from public, anon, authenticated;
drop trigger if exists bookings_assign_checks on public.bookings;
create trigger bookings_assign_checks before insert or update on public.bookings
  for each row execute function public.booking_assign_checks();

notify pgrst, 'reload schema';
