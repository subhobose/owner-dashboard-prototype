-- 1. Owners' notes about their sakha can be shown to other owners of that sakha.
--    The feedback form now says so, so only notes sent from now on are shared: older rows keep
--    shared = false. Names never go out, only the stars, the note and the month. An admin can hide
--    a note from owners.
-- 2. Each sakha's Aadhaar card image, kept in a private bucket only admins can read or change.
--    Only the last 4 digits are kept as text (inspector_vetting.aadhaar_last4, already there).

alter table public.sakha_feedback add column if not exists shared boolean not null default false;
alter table public.sakha_feedback add column if not exists hidden_by_admin boolean not null default false;

create or replace function public.submit_sakha_feedback(p_booking uuid, p_stars int, p_liked text[] default '{}', p_comment text default null)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bookings; liked text[]; note text;
begin
  select * into b from public.bookings where id = p_booking and owner_id = auth.uid();
  if b.id is null then raise exception 'Booking not found.'; end if;
  if b.status not in ('visited', 'report_ready') or b.inspector_id is null then
    raise exception 'You can rate your sakha once the visit is done.';
  end if;
  if p_stars is null or p_stars < 1 or p_stars > 5 then raise exception 'Pick 1 to 5 stars.'; end if;
  select coalesce(array_agg(distinct x), '{}') into liked
    from unnest(coalesce(p_liked, '{}')) x where x = any (public.sakha_feedback_things());
  note := nullif(btrim(coalesce(p_comment, '')), '');
  if note is not null and length(note) > 600 then raise exception 'Keep the note under 600 characters.'; end if;
  -- The form tells the owner that other owners see the note (without their name).
  insert into public.sakha_feedback (booking_id, inspector_id, owner_id, stars, liked, comment, skipped, shared)
  values (b.id, b.inspector_id, b.owner_id, p_stars, liked, note, false, note is not null)
  on conflict (booking_id) do update set inspector_id = excluded.inspector_id, stars = excluded.stars,
    liked = excluded.liked, comment = excluded.comment, skipped = false, shared = excluded.shared,
    hidden_by_admin = case when public.sakha_feedback.comment is distinct from excluded.comment then false
                           else public.sakha_feedback.hidden_by_admin end,
    updated_at = now();
end $$;

-- The newest shared notes about one sakha, for owners who have that sakha on a booking (and admins).
-- An owner doesn't get their own note back here: they see it on their own feedback card.
-- No names or bookings: stars, the note and the month it was written.
create or replace function public.sakha_comments(p_inspector uuid)
returns table (stars smallint, comment text, month date)
language sql stable security definer set search_path = public as $$
  select f.stars, f.comment, date_trunc('month', f.updated_at)::date
  from public.sakha_feedback f
  where f.inspector_id = p_inspector and f.shared and not f.hidden_by_admin
    and f.stars is not null and f.comment is not null
    and (public.is_admin() or (f.owner_id <> auth.uid() and exists (
      select 1 from public.bookings b where b.inspector_id = p_inspector and b.owner_id = auth.uid()
        and b.status in ('paid', 'scheduled', 'visited', 'report_ready'))))
  order by f.updated_at desc
  limit 5
$$;

-- Admin: hide a note from other owners, or show it again.
create or replace function public.admin_hide_feedback(p_booking uuid, p_hide boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update public.sakha_feedback set hidden_by_admin = coalesce(p_hide, true) where booking_id = p_booking;
end $$;

revoke execute on function public.sakha_comments(uuid) from public, anon;
revoke execute on function public.admin_hide_feedback(uuid, boolean) from public, anon;
grant execute on function public.sakha_comments(uuid) to authenticated;
grant execute on function public.admin_hide_feedback(uuid, boolean) to authenticated;

-- Aadhaar card images: admins only. Owners and sakhas can never read them.
alter table public.inspector_vetting add column if not exists aadhaar_card_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sakha-ids', 'sakha-ids', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "admin manages sakha ids" on storage.objects;
create policy "admin manages sakha ids" on storage.objects for all
  using (bucket_id = 'sakha-ids' and public.is_admin())
  with check (bucket_id = 'sakha-ids' and public.is_admin());
