-- Owner feedback on their sakha after a visit, and each sakha's visits and stars.
-- Feedback is optional: one row per booking. Stars are 1 to 5, "liked" holds the things that went
-- well (from a fixed list), and an optional note. Closing the pop-up saves a "skipped" row so the
-- owner isn't asked again on that booking; they can still rate it later from the report.

create table public.sakha_feedback (
  booking_id   uuid primary key references public.bookings (id) on delete cascade,
  inspector_id uuid not null references public.inspectors (id) on delete cascade,
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  stars        smallint check (stars between 1 and 5),
  liked        text[] not null default '{}',
  comment      text check (comment is null or length(comment) <= 600),
  skipped      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (skipped or stars is not null)
);
create index sakha_feedback_inspector on public.sakha_feedback (inspector_id);

alter table public.sakha_feedback enable row level security;
create policy "admin reads feedback" on public.sakha_feedback for select using (public.is_admin());
create policy "owner reads own feedback" on public.sakha_feedback for select using (owner_id = auth.uid());
-- Writes go only through the two functions below.

create function public.sakha_feedback_things() returns text[]
language sql immutable as $$
  select array['on_time', 'friendly', 'thorough', 'clear_video', 'careful', 'explained']
$$;

-- The owner rates the sakha on one of their visited bookings. Saving again changes the rating.
create function public.submit_sakha_feedback(p_booking uuid, p_stars int, p_liked text[] default '{}', p_comment text default null)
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
  insert into public.sakha_feedback (booking_id, inspector_id, owner_id, stars, liked, comment, skipped)
  values (b.id, b.inspector_id, b.owner_id, p_stars, liked, note, false)
  on conflict (booking_id) do update set inspector_id = excluded.inspector_id, stars = excluded.stars,
    liked = excluded.liked, comment = excluded.comment, skipped = false, updated_at = now();
end $$;

-- The owner closed the pop-up: don't ask again on this booking. Does nothing if they already rated.
create function public.skip_sakha_feedback(p_booking uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_booking and owner_id = auth.uid();
  if b.id is null or b.inspector_id is null then return; end if;
  insert into public.sakha_feedback (booking_id, inspector_id, owner_id, skipped)
  values (b.id, b.inspector_id, b.owner_id, true)
  on conflict (booking_id) do nothing;
end $$;

-- Visits done and stars for each sakha. Admins see every sakha; an owner sees only the sakhas on
-- their own bookings (the same ones they can already see). No one else's notes come back here.
create function public.sakha_stats()
returns table (inspector_id uuid, visits int, ratings int, avg_stars numeric, top_liked text[])
language sql stable security definer set search_path = public as $$
  with mine as (
    select i.id from public.inspectors i
    where public.is_admin()
       or exists (select 1 from public.bookings b where b.inspector_id = i.id and b.owner_id = auth.uid()
                  and b.status in ('paid', 'scheduled', 'visited', 'report_ready'))
  )
  select m.id,
    (select count(*)::int from public.bookings b where b.inspector_id = m.id and b.status in ('visited', 'report_ready')),
    (select count(*)::int from public.sakha_feedback f where f.inspector_id = m.id and f.stars is not null),
    (select round(avg(f.stars)::numeric, 1) from public.sakha_feedback f where f.inspector_id = m.id and f.stars is not null),
    coalesce((select array_agg(t order by n desc, t) from (
       select t, count(*) n from public.sakha_feedback f, unnest(f.liked) t
       where f.inspector_id = m.id and f.stars is not null group by t order by n desc, t limit 3) x), '{}')
  from mine m
$$;

revoke execute on function public.submit_sakha_feedback(uuid, int, text[], text) from public, anon;
revoke execute on function public.skip_sakha_feedback(uuid) from public, anon;
revoke execute on function public.sakha_stats() from public, anon;
grant execute on function public.submit_sakha_feedback(uuid, int, text[], text) to authenticated;
grant execute on function public.skip_sakha_feedback(uuid) to authenticated;
grant execute on function public.sakha_stats() to authenticated;
