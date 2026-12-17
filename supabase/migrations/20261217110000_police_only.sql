-- Police clearance is the only background check for now, and no sakha goes on a visit without it.
-- The court search and the Provisional status (supervised visits before clearance) are gone.
--
-- Sakha:  applied   added, waiting for their police clearance. No visits.
--         verified  met in person, Aadhaar QR checked, police clearance Clear with its date. Any visit.
--         paused    not sent anywhere for now; their phone link stops working.
--         removed   no longer works with us; their phone link stops working.

-- Provisional sakhas go back to Applied until their clearance comes.
do $$
declare r record;
begin
  for r in select id from public.inspectors where status = 'provisional' loop
    perform set_config('mb.status_change', 'on', true);
    update public.inspectors set status = 'applied', status_changed_at = now() where id = r.id;
    perform set_config('mb.status_change', 'off', true);
    insert into public.status_log (kind, subject_id, old_status, new_status, note, changed_by_name)
    values ('sakha', r.id, 'provisional', 'applied', 'Provisional ended: visits now need police clearance', 'System');
  end loop;
end $$;

alter table public.inspectors drop constraint if exists inspectors_status_check;
alter table public.inspectors add constraint inspectors_status_check
  check (status in ('applied', 'verified', 'paused', 'removed'));

create or replace function public.set_sakha_status(p_inspector uuid, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  i public.inspectors;
  v public.inspector_vetting;
  note text := nullif(trim(coalesce(p_note, '')), '');
  upcoming int;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_status not in ('applied', 'verified', 'paused', 'removed') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  if char_length(note) > 600 then raise exception 'Keep the note under 600 characters' using errcode = '22023'; end if;
  select * into i from public.inspectors where id = p_inspector for update;
  if not found then raise exception 'Sakha not found' using errcode = 'P0002'; end if;
  select * into v from public.inspector_vetting where inspector_id = p_inspector;
  if p_status = 'verified' then
    if v.inspector_id is null or v.met_on is null or v.aadhaar_checked_on is null then
      raise exception 'Save steps 1 and 2 first: the date you met them and the date you checked their Aadhaar QR' using errcode = '22023';
    end if;
    if v.police_status <> 'clear' or i.police_verified_on is null then
      raise exception 'Save step 3 first: police clearance Clear, with the date it came through' using errcode = '22023';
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

create or replace function public.inspector_level(p_inspector uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when i.status = 'verified' and i.police_verified_on is not null and v.police_status = 'clear' then 'solo' else 'none' end
  from public.inspectors i left join public.inspector_vetting v on v.inspector_id = i.id where i.id = p_inspector
$$;

-- Assigning a sakha: the place must be fully verified, or OK for a free visit and this is the free visit,
-- and the sakha must be Verified with a Clear police clearance and its date.
create or replace function public.booking_assign_checks() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s public.inspectors;
  pol text;
  pst text;
begin
  if new.inspector_id is null then return new; end if;
  if tg_op = 'UPDATE'
     and new.inspector_id is not distinct from old.inspector_id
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
  if s.status in ('paused', 'removed') then
    raise exception '% is %. Pick another sakha.', s.name, s.status using errcode = '22023';
  end if;
  select police_status into pol from public.inspector_vetting where inspector_id = new.inspector_id;
  if s.status is distinct from 'verified' or s.police_verified_on is null or pol is distinct from 'clear' then
    raise exception '% has no valid police clearance yet. Set them to Verified once it comes, or pick another sakha.', s.name using errcode = '22023';
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
