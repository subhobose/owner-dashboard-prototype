-- The door check: recording unlocks only after the owner has seen the inspector on the call at the
-- door and read them the visit code. The code now stays with the owner (and the office): the
-- inspector's page no longer shows it. The inspector types what the owner reads out; the right
-- code unlocks Record, and the server refuses to start an upload for a visit without it.
-- Five wrong tries lock the code, and the visit shows on the admin's home until they unlock it.
-- If the owner can't join, the admin can check the inspector in instead, and that's recorded too.
-- Safe to run more than once.

alter table public.bookings
  add column if not exists door_verified_at      timestamptz,
  add column if not exists door_verified_by      uuid,   -- the inspector (no foreign key: a second link to inspectors would make the API's embeds ambiguous)
  add column if not exists door_verified_how     text check (door_verified_how in ('owner_code', 'admin')),
  add column if not exists door_verified_admin   uuid,   -- the admin's profile id, same reason
  add column if not exists door_code_tries       integer not null default 0,
  add column if not exists door_code_locked_at   timestamptz;
alter table public.bookings drop constraint if exists bookings_door_verified_by_fkey;
alter table public.bookings drop constraint if exists bookings_door_verified_admin_fkey;

-- A new visit time is a new visit: the check is done again.
create or replace function public.bookings_door_reset() returns trigger
language plpgsql as $$
begin
  if (new.visit_date is distinct from old.visit_date or new.visit_at is distinct from old.visit_at
      or new.inspector_id is distinct from old.inspector_id) and new.door_verified_at is not distinct from old.door_verified_at then
    new.door_verified_at := null; new.door_verified_by := null; new.door_verified_how := null; new.door_verified_admin := null;
    new.door_code_tries := 0; new.door_code_locked_at := null;
  end if;
  return new;
end $$;
drop trigger if exists bookings_door_reset on public.bookings;
create trigger bookings_door_reset before update on public.bookings for each row execute function public.bookings_door_reset();

-- Called by the inspector-api function (service role) with the inspector it signed in by link.
-- Answers 'ok', 'already', 'wrong:<tries left>', 'locked' or 'not_yours'.
create or replace function public.door_code_check(p_booking uuid, p_inspector uuid, p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare b public.bookings; given text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
begin
  select * into b from public.bookings where id = p_booking for update;
  if b.id is null or b.inspector_id is distinct from p_inspector or b.status not in ('scheduled', 'visited') then return 'not_yours'; end if;
  if b.door_verified_at is not null then return 'already'; end if;
  if b.door_code_locked_at is not null then return 'locked'; end if;
  if given <> '' and given = regexp_replace(coalesce(b.visit_code, ''), '\D', '', 'g') then
    update public.bookings set door_verified_at = now(), door_verified_by = p_inspector, door_verified_how = 'owner_code' where id = b.id;
    return 'ok';
  end if;
  update public.bookings set door_code_tries = door_code_tries + 1,
         door_code_locked_at = case when door_code_tries + 1 >= 5 then now() end
   where id = b.id returning * into b;
  if b.door_code_locked_at is not null then return 'locked'; end if;
  return 'wrong:' || (5 - b.door_code_tries);
end $$;
revoke execute on function public.door_code_check(uuid, uuid, text) from public, anon, authenticated;

-- Admin: let them try again after a lock, or check the inspector in for the owner.
create or replace function public.door_code_unlock(p_booking uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an admin can do this' using errcode = '42501'; end if;
  update public.bookings set door_code_tries = 0, door_code_locked_at = null where id = p_booking;
end $$;
revoke execute on function public.door_code_unlock(uuid) from public, anon;
grant  execute on function public.door_code_unlock(uuid) to authenticated;

create or replace function public.door_admin_verify(p_booking uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  if not public.is_admin() then raise exception 'Only an admin can do this' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking for update;
  if b.id is null or b.inspector_id is null or b.status not in ('scheduled', 'visited') then
    raise exception 'This visit has no inspector on it yet' using errcode = '22023';
  end if;
  if b.door_verified_at is not null then return; end if;
  update public.bookings set door_verified_at = now(), door_verified_by = b.inspector_id, door_verified_how = 'admin',
         door_verified_admin = auth.uid(), door_code_locked_at = null where id = b.id;
end $$;
revoke execute on function public.door_admin_verify(uuid) from public, anon;
grant  execute on function public.door_admin_verify(uuid) to authenticated;

notify pgrst, 'reload schema';
