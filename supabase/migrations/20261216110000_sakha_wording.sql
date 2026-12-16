-- Everyone who works for mamaBARI is called a sakha. Only the messages admins can see change here;
-- the tables and columns keep the word inspector.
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
    raise exception 'Approve this place''s papers before assigning a sakha' using errcode = '22023';
  end if;
  lvl := public.inspector_level(new.inspector_id);
  if lvl is null or lvl = 'none' then
    raise exception 'Finish this sakha''s vetting before assigning them' using errcode = '22023';
  end if;
  if lvl = 'supervised' and coalesce(trim(new.supervised_by), '') = '' then
    raise exception 'This sakha needs someone with them until the police result is clear and they''ve done 2 supervised visits. Add who goes with them.' using errcode = '22023';
  end if;
  return new;
end $$;
create or replace function public.door_admin_verify(p_booking uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  if not public.is_admin() then raise exception 'Only an admin can do this' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking for update;
  if b.id is null or b.inspector_id is null or b.status not in ('scheduled', 'visited') then
    raise exception 'This visit has no sakha on it yet' using errcode = '22023';
  end if;
  if b.door_verified_at is not null then return; end if;
  update public.bookings set door_verified_at = now(), door_verified_by = b.inspector_id, door_verified_how = 'admin',
         door_verified_admin = auth.uid(), door_code_locked_at = null where id = b.id;
end $$;
