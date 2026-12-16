-- Statuses the admin sets by hand, for sakhas and for places, with what each one allows enforced here.
--
-- Sakha:  applied      added, checks under way. Can't be sent anywhere.
--         provisional  met, Aadhaar QR and court search done, police clearance applied for. At most 3 visits,
--                      each with the key holder there (not our spare key) and an admin on the live call.
--         verified     police clearance came back clear. No limits. Owners see "Police-verified" only now.
--         paused       not sent anywhere for now; their phone link stops working.
--         removed      no longer works with us; their phone link stops working.
-- Place:  none         papers not sent.
--         uploaded     papers sent, waiting for the admin.
--         free_ok      ID and KMC tax bill checked and the key holder called: OK for the free first visit only.
--                      No paid booking until it's fully verified.
--         verified     fully verified: deed found, no later sale, KMC and ID match.
--         rejected     needs more from the owner (they see the note).
--         declined     not theirs, or we can't confirm it (they see the note).
--
-- Every change goes through an admin function, can be undone by setting another status, and is logged
-- with who made it and when.

-- ---------- The log ----------
create table if not exists public.status_log (
  id              bigint generated always as identity primary key,
  kind            text not null check (kind in ('sakha', 'place')),
  subject_id      uuid not null,
  old_status      text,
  new_status      text not null,
  note            text check (char_length(note) <= 600),
  changed_by      uuid references auth.users(id) on delete set null,
  changed_by_name text,
  changed_at      timestamptz not null default now()
);
create index if not exists status_log_subject on public.status_log (kind, subject_id, changed_at desc);
alter table public.status_log enable row level security;
drop policy if exists "admin reads the status log" on public.status_log;
create policy "admin reads the status log" on public.status_log for select using (public.is_admin());
revoke all on public.status_log from anon, authenticated;
grant select on public.status_log to authenticated;

create or replace function public.log_status(p_kind text, p_subject uuid, p_old text, p_new text, p_note text) returns void
language sql security definer set search_path = public as $$
  insert into public.status_log (kind, subject_id, old_status, new_status, note, changed_by, changed_by_name)
  select p_kind, p_subject, p_old, p_new, nullif(trim(coalesce(p_note, '')), ''), auth.uid(),
         coalesce((select coalesce(nullif(full_name, ''), email) from public.profiles where id = auth.uid()), 'System')
$$;
revoke execute on function public.log_status(text, uuid, text, text, text) from public, anon, authenticated;

-- ---------- Sakhas ----------
alter table public.inspectors
  add column if not exists status            text not null default 'applied',
  add column if not exists status_changed_at timestamptz;
do $$ declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.inspectors'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%status%' loop
    execute format('alter table public.inspectors drop constraint %I', c);
  end loop;
end $$;
alter table public.inspectors add constraint inspectors_status_check
  check (status in ('applied', 'provisional', 'verified', 'paused', 'removed'));

-- Sakhas already on the books keep what their checklist gave them.
do $$
begin
  if not exists (select 1 from public.status_log where kind = 'sakha') then
    update public.inspectors i set status = case
        when not i.active then 'paused'
        when v.inspector_id is null or v.met_on is null or v.aadhaar_checked_on is null or v.court_checked_on is null
          or not v.court_clear or v.police_status not in ('applied', 'clear') then 'applied'
        when v.police_status = 'clear' and i.police_verified_on is not null then 'verified'
        else 'provisional' end,
      status_changed_at = now()
    from public.inspectors i2 left join public.inspector_vetting v on v.inspector_id = i2.id
    where i2.id = i.id;
    insert into public.status_log (kind, subject_id, old_status, new_status, note, changed_by_name)
    select 'sakha', id, null, status, 'Set from their checklist when statuses started', 'System' from public.inspectors;
  end if;
end $$;

-- The note for each change lives only in status_log, which owners can't read (they can read their own
-- sakha's row here). The status only changes through set_sakha_status, so every change is logged. Paused and removed
-- sakhas are inactive, which also stops their phone link.
create or replace function public.inspectors_status_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('mb.status_change', true) is distinct from 'on' then
    if tg_op = 'INSERT' then
      new.status := 'applied'; new.status_changed_at := now();
    elsif new.status is distinct from old.status or new.status_changed_at is distinct from old.status_changed_at then
      raise exception 'Change a sakha''s status with the status buttons' using errcode = '42501';
    end if;
  end if;
  new.active := new.status not in ('paused', 'removed');
  if new.status = 'verified' and new.police_verified_on is null then
    raise exception 'A verified sakha needs the date their police clearance came through' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.inspectors_status_guard() from public, anon, authenticated;
drop trigger if exists inspectors_status_guard on public.inspectors;
create trigger inspectors_status_guard before insert or update on public.inspectors
  for each row execute function public.inspectors_status_guard();

create or replace function public.set_sakha_status(p_inspector uuid, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  i public.inspectors;
  v public.inspector_vetting;
  note text := nullif(trim(coalesce(p_note, '')), '');
  upcoming int;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_status not in ('applied', 'provisional', 'verified', 'paused', 'removed') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  if char_length(note) > 600 then raise exception 'Keep the note under 600 characters' using errcode = '22023'; end if;
  select * into i from public.inspectors where id = p_inspector for update;
  if not found then raise exception 'Sakha not found' using errcode = 'P0002'; end if;
  select * into v from public.inspector_vetting where inspector_id = p_inspector;
  if p_status in ('provisional', 'verified') then
    if v.inspector_id is null or v.met_on is null or v.aadhaar_checked_on is null then
      raise exception 'Save steps 1 and 2 first: the date you met them and the date you checked their Aadhaar QR' using errcode = '22023';
    end if;
    if v.court_checked_on is null or not v.court_clear then
      raise exception 'Save step 3 first: the court search date, ticked as clear' using errcode = '22023';
    end if;
    if p_status = 'provisional' and v.police_status not in ('applied', 'clear') then
      raise exception 'Save step 4 first: their police clearance applied for' using errcode = '22023';
    end if;
    if p_status = 'verified' and (v.police_status <> 'clear' or i.police_verified_on is null) then
      raise exception 'Save step 5 first: police clearance Clear, with the date it came through' using errcode = '22023';
    end if;
  elsif p_status in ('paused', 'removed') and note is null then
    raise exception 'Add a note saying why' using errcode = '22023';
  end if;
  perform set_config('mb.status_change', 'on', true);
  update public.inspectors set status = p_status, status_changed_at = now() where id = p_inspector;
  perform set_config('mb.status_change', 'off', true);
  perform public.log_status('sakha', p_inspector, i.status, p_status, note);
  select count(*) into upcoming from public.bookings
  where inspector_id = p_inspector and status in ('paid', 'scheduled');
  return jsonb_build_object('status', p_status, 'upcoming', upcoming);
end $$;
revoke execute on function public.set_sakha_status(uuid, text, text) from public, anon;
grant  execute on function public.set_sakha_status(uuid, text, text) to authenticated;

-- How far a sakha can go, from their status.
create or replace function public.inspector_level(p_inspector uuid) returns text
language sql stable security definer set search_path = public as $$
  select case status when 'verified' then 'solo' when 'provisional' then 'supervised' else 'none' end
  from public.inspectors where id = p_inspector
$$;

-- ---------- Places ----------
do $$ declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.properties'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%ownership_status%' loop
    execute format('alter table public.properties drop constraint %I', c);
  end loop;
end $$;
alter table public.properties add constraint properties_ownership_status_check
  check (ownership_status in ('none', 'uploaded', 'free_ok', 'verified', 'rejected', 'declined'));

-- Owner: send the place's papers. The ID and the KMC tax bill are enough for the free first visit; the
-- deed can follow, and is needed before a paid one. Once a place is OK for its free visit, sending the
-- deed keeps that status while the admin checks it.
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
  has_deed := dno is not null or doff is not null or dpath is not null or p_deed_year is not null;
  if has_deed then
    if dno is null or char_length(dno) > 40 then raise exception 'Add the deed number' using errcode = '22023'; end if;
    if p_deed_year is null or p_deed_year < 1900 or p_deed_year > extract(year from now())::int then
      raise exception 'Add the year the deed was registered' using errcode = '22023';
    end if;
    if doff is null or char_length(doff) > 80 then raise exception 'Add the registration office' using errcode = '22023'; end if;
    if dpath is null then raise exception 'Upload the deed' using errcode = '22023'; end if;
  end if;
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

-- Admin: set the place's status. Any status can be set again later, to undo a mistake.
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
    if pl.tax_doc_path is null or pl.id_doc_path is null or pl.kmc_assessee_no is null then
      raise exception 'The owner hasn''t sent their ID and KMC tax bill yet' using errcode = '22023';
    end if;
    if r.property_id is null or not (r.kmc_match and r.id_match and r.call_done) then
      raise exception 'Tick these first: KMC record matches, ID matches, call with the key holder done' using errcode = '22023';
    end if;
    if coalesce(trim(r.name_on_id), '') = '' or coalesce(trim(r.name_on_tax), '') = '' then
      raise exception 'Write down the name on the ID and on the KMC record first' using errcode = '22023';
    end if;
  elsif p_decision = 'verified' then
    if pl.deed_doc_path is null or pl.tax_doc_path is null or pl.id_doc_path is null or pl.kmc_assessee_no is null then
      raise exception 'The owner hasn''t sent all the papers yet. Without the deed, the most you can give is OK for free visit.' using errcode = '22023';
    end if;
    if r.property_id is null or not (r.deed_found and r.no_later_sale and r.kmc_match and r.id_match) then
      raise exception 'Tick the four checks first: deed found, no later sale, KMC record matches, ID matches' using errcode = '22023';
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

-- ownership_reviews.decision takes only the old three; free_ok and uploaded leave it empty.

-- Places already decided get a first line in the log.
insert into public.status_log (kind, subject_id, old_status, new_status, note, changed_by_name)
select 'place', p.id, null, p.ownership_status, 'Status when the log started', 'System'
from public.properties p
where p.ownership_status <> 'none'
  and not exists (select 1 from public.status_log s where s.kind = 'place' and s.subject_id = p.id);

-- ---------- Bookings: what each status allows ----------
-- A place that's only OK for its free visit takes no paid booking.
create or replace function public.booking_place_checks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.free_offer, false) then return new; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.free_offer is not distinct from old.free_offer
     and new.property_id is not distinct from old.property_id then
    return new;
  end if;
  if new.status in ('awaiting_payment', 'paid')
     and exists (select 1 from public.properties where id = new.property_id and ownership_status = 'free_ok') then
    raise exception 'We still need to check the deed for this place. You can book a paid inspection once it''s fully verified.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.booking_place_checks() from public, anon, authenticated;
drop trigger if exists bookings_place_checks on public.bookings;
create trigger bookings_place_checks before insert or update on public.bookings
  for each row execute function public.booking_place_checks();

-- Assigning a sakha: the place must be fully verified, or OK for a free visit and this is the free visit.
-- A provisional sakha gets at most 3 visits, each with the key holder there and an admin on the live call.
create or replace function public.booking_assign_checks() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s public.inspectors;
  pst text;
  done int;
begin
  if new.inspector_id is null then return new; end if;
  if tg_op = 'UPDATE'
     and new.inspector_id is not distinct from old.inspector_id
     and new.supervised_by is not distinct from old.supervised_by
     and new.key_holder_kind is not distinct from old.key_holder_kind
     and not (new.status = 'scheduled' and old.status is distinct from 'scheduled') then
    return new;   -- nothing about who goes has changed (a sakha finishing a visit, a new time)
  end if;
  select ownership_status into pst from public.properties where id = new.property_id;
  if pst = 'free_ok' and not coalesce(new.free_offer, false) then
    raise exception 'This place is only OK for a free visit. Fully verify it before sending a sakha on a paid one.' using errcode = '22023';
  end if;
  if pst is distinct from 'verified' and pst is distinct from 'free_ok' then
    raise exception 'Check this place''s papers before assigning a sakha: set it to OK for free visit or Fully verified' using errcode = '22023';
  end if;
  select * into s from public.inspectors where id = new.inspector_id;
  if s.status = 'applied' then
    raise exception '% is still Applied. Finish their checks and set them to Provisional first.', s.name using errcode = '22023';
  end if;
  if s.status in ('paused', 'removed') then
    raise exception '% is %. Pick another sakha.', s.name, case s.status when 'paused' then 'paused' else 'removed' end using errcode = '22023';
  end if;
  if s.status = 'provisional' then
    if new.key_holder_kind = 'mamaBARI holds my spare key' then
      raise exception '% is provisional, so the key holder has to open the door and stay. This booking uses our spare key: pick a verified sakha.', s.name using errcode = '22023';
    end if;
    if coalesce(trim(new.supervised_by), '') = '' then
      raise exception '% is provisional. Add who''s on the live call for the whole visit.', s.name using errcode = '22023';
    end if;
    select count(*) into done from public.bookings
    where inspector_id = new.inspector_id and id <> new.id and status <> 'cancelled';
    if done >= 3 then
      raise exception '% is provisional and has had 3 visits. Set them to Verified once their police clearance comes, or pick another sakha.', s.name using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
