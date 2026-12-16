-- Repair quote requests (beta) are sent by the site itself, from the business's connected Google
-- account, to the quote address on Admin → Repairs. The owner's own address is the Reply-To and gets
-- a copy, so the repair professional's reply goes straight to them. The owner writes and edits the
-- message in a pop-up form on their report; nothing opens their own email app any more.
-- Safe to run more than once.

alter table public.repair_quote_requests
  add column if not exists subject  text,
  add column if not exists reply_to text,
  add column if not exists sent_at  timestamptz;

alter table public.notifications
  add column if not exists quote_request_id uuid references public.repair_quote_requests (id) on delete cascade;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('booking_paid', 'visit_set', 'visit_assigned', 'video_ready', 'report_ready', 'repair_quote'));

drop function if exists public.note_quote_request(uuid, int[], text);

-- Owner: send a quote request for items on one of my published reports.
create or replace function public.send_quote_request(p_booking uuid, p_items int[], p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.reports; b public.bookings; its jsonb := '[]'::jsonb; f jsonb; i int; new_id uuid;
        addr text; owner_email text; body text := nullif(trim(coalesce(p_body, '')), '');
begin
  r := public.my_report(p_booking);
  select * into b from public.bookings where id = p_booking;
  if p_items is null or cardinality(p_items) = 0 then raise exception 'Pick at least one thing to fix' using errcode = '22023'; end if;
  if cardinality(p_items) > 50 then raise exception 'Too many items' using errcode = '22023'; end if;
  if body is null then raise exception 'Write your message first' using errcode = '22023'; end if;
  if char_length(body) > 5000 then raise exception 'Your message is too long' using errcode = '22023'; end if;
  foreach i in array p_items loop
    f := case when jsonb_typeof(r.findings) = 'array' and i between 0 and 199 then r.findings -> i end;
    if f is null or coalesce(f ->> 's', '') not in ('watch', 'bad') then
      raise exception 'Pick items marked to watch or to fix' using errcode = '22023';
    end if;
    its := its || jsonb_build_array(jsonb_build_object('t', left(f ->> 't', 500), 's', f ->> 's', 'u', f ->> 'u',
             'k', coalesce(nullif(f ->> 'k', ''), public.trade_guess(f ->> 't'))));
  end loop;
  -- A double tap doesn't send twice, and a few a day is plenty for one owner.
  select id into new_id from public.repair_quote_requests
   where booking_id = b.id and created_at > now() - interval '1 minute' order by created_at desc limit 1;
  if new_id is not null then return new_id; end if;
  if (select count(*) from public.repair_quote_requests where owner_id = b.owner_id and created_at > now() - interval '1 day') >= 5 then
    raise exception 'You''ve sent 5 quote requests today. Try again tomorrow.' using errcode = '22023';
  end if;
  select quote_email into addr from public.pricing_settings where id = 1;
  select email into owner_email from public.profiles where id = b.owner_id;
  insert into public.repair_quote_requests (booking_id, property_id, owner_id, items, sent_to, body, subject, reply_to)
  values (b.id, b.property_id, b.owner_id, its, addr, body, 'mamaBARI repair quote request: ' || b.ref, owner_email)
  returning id into new_id;
  insert into public.notifications (kind, booking_id, quote_request_id, dedupe_key)
  values ('repair_quote', b.id, new_id, 'repair_quote:' || new_id);
  -- the notifications_kick trigger sends it right away
  return new_id;
end $$;
revoke execute on function public.send_quote_request(uuid, int[], text) from public, anon;
grant  execute on function public.send_quote_request(uuid, int[], text) to authenticated;

notify pgrst, 'reload schema';
