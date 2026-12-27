-- Deleting a sakha (admins only, after typing their name).
-- Never while they have a visit coming up: give those to another sakha first.
-- Always removed: their phone link (so it stops working), contact details, checks (Aadhaar last 4,
-- notes, card image path), messages not sent yet, and their photo path. The page deletes the photo
-- and card image files themselves, from the paths this returns.
-- A sakha who has done visits or has owner reviews keeps their name on those past visits, so owners'
-- history stays whole: their row stays, marked deleted and Removed, hidden from the Sakhas page.
-- Anyone else is deleted outright, with their status history.

alter table public.inspectors add column if not exists deleted_at timestamptz;

create or replace function public.delete_sakha(p_inspector uuid, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  i public.inspectors;
  card text;
  upcoming int;
  kept boolean;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into i from public.inspectors where id = p_inspector for update;
  if not found or i.deleted_at is not null then raise exception 'Sakha not found' using errcode = 'P0002'; end if;
  if lower(btrim(coalesce(p_name, ''))) is distinct from lower(btrim(i.name)) then
    raise exception 'Type their name exactly as it shows to delete them' using errcode = '22023';
  end if;
  select count(*) into upcoming from public.bookings
  where inspector_id = p_inspector and status in ('paid', 'scheduled');
  if upcoming > 0 then
    raise exception '% has % visit% coming up. Give % to another sakha first.',
      i.name, upcoming, case when upcoming = 1 then '' else 's' end, case when upcoming = 1 then 'it' else 'them' end
      using errcode = '22023';
  end if;
  select aadhaar_card_path into card from public.inspector_vetting where inspector_id = p_inspector;
  kept := exists (select 1 from public.bookings where inspector_id = p_inspector and status in ('visited', 'report_ready'))
       or exists (select 1 from public.sakha_feedback where inspector_id = p_inspector);
  delete from public.inspector_links where inspector_id = p_inspector;
  delete from public.inspector_contacts where inspector_id = p_inspector;
  delete from public.inspector_vetting where inspector_id = p_inspector;
  delete from public.notifications where inspector_id = p_inspector and status in ('pending', 'failed');
  if kept then
    perform set_config('mb.status_change', 'on', true);
    update public.inspectors set status = 'removed', status_changed_at = now(), photo_path = null, deleted_at = now()
    where id = p_inspector;
    perform set_config('mb.status_change', 'off', true);
    perform public.log_status('sakha', p_inspector, i.status, 'removed', 'Deleted. Name kept on their past visits.');
  else
    delete from public.status_log where kind = 'sakha' and subject_id = p_inspector;
    delete from public.inspectors where id = p_inspector;
  end if;
  return jsonb_build_object('kept_history', kept, 'photo_path', i.photo_path, 'card_path', card);
end $$;
revoke execute on function public.delete_sakha(uuid, text) from public, anon;
grant execute on function public.delete_sakha(uuid, text) to authenticated;
