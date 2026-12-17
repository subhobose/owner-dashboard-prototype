-- The address in three parts, so map search can leave out the flat number (it confuses maps):
-- flat_no (only the sakha needs it), building (complex or building name) and address (the street).
alter table public.properties add column if not exists flat_no  text check (length(flat_no) <= 40);
alter table public.properties add column if not exists building text check (length(building) <= 120);
grant insert (flat_no, building) on public.properties to authenticated;
grant update (flat_no, building) on public.properties to authenticated;
