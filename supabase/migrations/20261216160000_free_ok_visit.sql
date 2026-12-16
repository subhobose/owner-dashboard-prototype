-- A free first inspection can be scheduled once the place is OK for free visit, not only once fully verified.
-- (The older check only allowed fully verified places, so OK for free visit couldn't be scheduled.)
create or replace function public.free_visit_needs_proof() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.free_offer
     and (new.status in ('scheduled', 'visited') or new.visit_at is not null)
     and (new.status is distinct from old.status or new.visit_at is distinct from old.visit_at)
     and not exists (select 1 from public.properties
                     where id = new.property_id and ownership_status in ('free_ok', 'verified')) then
    raise exception 'Check the papers for this place before setting up a free inspection' using errcode = '22023';
  end if;
  return new;
end $$;
revoke execute on function public.free_visit_needs_proof() from public, anon, authenticated;
