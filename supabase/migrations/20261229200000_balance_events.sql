-- Datos de balance del juego (src/game/balance-log.js): resúmenes anónimos de partidas, minijuegos y premios.
-- Sin usuario, aparato, IP ni hora: solo el día. Nadie lee ni escribe la tabla por la API; se entra con
-- log_balance (cualquiera, con datos validados) y se lee con balance_report (solo quien esté en balance_viewers).
create table public.balance_events (
  id bigint generated always as identity primary key,
  day date not null default current_date,
  kind text not null check (kind in ('start', 'end', 'mini', 'pick')),
  data jsonb not null
);
create index balance_events_day on public.balance_events (day);

create table public.balance_viewers (user_id uuid primary key references auth.users on delete cascade);

alter table public.balance_events enable row level security;
alter table public.balance_viewers enable row level security;
revoke all on public.balance_events, public.balance_viewers from public, anon, authenticated;

-- Solo pasan claves conocidas con números, sí/no, ids cortos o listas de ids: no cabe texto libre.
-- Lo que no cumple se descarta sin avisar. Tope de 5000 filas por día y 180 días de historia.
create function public.log_balance(e jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  k text; v jsonb;
  kinds constant jsonb := '{"v":"number","floor":"number","floors":"number","turns":"number","secs":"number",
    "can":"number","moves":"number","low":"number","army":"number","can0":"number","moves0":"number","far":"number",
    "left":"number","foes":"number","res":"string","band":"string","size":"string","shape":"string","mod":"string",
    "boss":"string","diff":"string","exp":"string","pool":"string","id":"string","tut":"boolean","won":"boolean",
    "run":"boolean","muts":"array","cards":"array","offered":"array"}';
begin
  if jsonb_typeof(e) is distinct from 'object' or octet_length(e::text) > 2000
    or coalesce(e ->> 'kind', '') not in ('start', 'end', 'mini', 'pick') then return; end if;
  for k, v in select * from jsonb_each(e - 'kind') loop
    if kinds ->> k is distinct from jsonb_typeof(v) then return; end if;
    case jsonb_typeof(v)
      when 'number' then if abs((v #>> '{}')::numeric) > 100000 then return; end if;
      when 'boolean' then null;
      when 'string' then if (v #>> '{}') !~ '^[A-Za-z0-9_-]{1,24}$' then return; end if;
      when 'array' then
        if jsonb_array_length(v) > 30 or exists (select 1 from jsonb_array_elements(v) x
          where jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^[A-Za-z0-9_-]{1,24}$') then return; end if;
    end case;
  end loop;
  if (select count(*) from public.balance_events where day = current_date) >= 5000 then return; end if;
  insert into public.balance_events (kind, data) values (e ->> 'kind', e - 'kind');
  if random() < 0.01 then delete from public.balance_events where day < current_date - 180; end if;
end $$;

create function public.balance_report(days int default 90) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from public.balance_viewers where user_id = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return (
    with ev as (select kind, data d from public.balance_events where day > current_date - days),
    dims as (
      select kind, d, x.dim, x.val from ev cross join lateral (values
        ('total', 'total'), ('mod', d ->> 'mod'), ('size', d ->> 'size'), ('band', d ->> 'band'), ('diff', d ->> 'diff'),
        ('exp', d ->> 'exp'), ('shape', d ->> 'shape'), ('boss', d ->> 'boss'), ('v', d ->> 'v')) x(dim, val)
      where kind in ('start', 'end') and x.val is not null),
    tables as (
      select dim, val,
        count(*) filter (where kind = 'start') starts,
        count(*) filter (where kind = 'end') ends,
        count(*) filter (where d ->> 'res' = 'win') wins,
        count(*) filter (where d ->> 'res' in ('win', 'loss', 'tie')) played,
        count(*) filter (where d ->> 'res' in ('quit', 'restart')) dropped,
        round(avg((d ->> 'turns')::numeric) filter (where d ->> 'res' in ('win', 'loss', 'tie')), 1) turns,
        round(avg((d ->> 'secs')::numeric) filter (where d ->> 'res' in ('win', 'loss', 'tie'))) secs,
        round(avg((d ->> 'can')::numeric), 1) can,
        round(avg((d ->> 'moves')::numeric), 1) moves,
        round(100 * sum((d ->> 'low')::numeric) / nullif(sum((d ->> 'turns')::numeric), 0)) low
      from dims group by dim, val),
    held as (
      select x.dim, i.id, count(*) n, count(*) filter (where d ->> 'res' = 'win') wins
      from ev cross join lateral (values ('muts', d -> 'muts'), ('cards', d -> 'cards')) x(dim, ids)
      cross join lateral (select distinct jsonb_array_elements_text(x.ids) id) i
      where kind = 'end' and d ->> 'res' in ('win', 'loss', 'tie') and jsonb_typeof(x.ids) = 'array' group by 1, 2),
    picks as (
      select d ->> 'pool' pool, i.id, count(*) offered, count(*) filter (where d ->> 'id' = i.id) taken
      from ev cross join lateral (select distinct jsonb_array_elements_text(d -> 'offered') id) i
      where kind = 'pick' and jsonb_typeof(d -> 'offered') = 'array' group by 1, 2),
    minis as (
      select d ->> 'mod' id, d ->> 'diff' diff, count(*) n, count(*) filter (where d ->> 'won' = 'true') wins
      from ev where kind = 'mini' and d ? 'mod' group by 1, 2)
    select jsonb_build_object(
      'tables', coalesce((select jsonb_agg(to_jsonb(t) order by t.ends desc, t.val) from tables t), '[]'),
      'held', coalesce((select jsonb_agg(to_jsonb(h) order by h.n desc, h.id) from held h), '[]'),
      'picks', coalesce((select jsonb_agg(to_jsonb(p) order by p.offered desc, p.id) from picks p), '[]'),
      'minis', coalesce((select jsonb_agg(to_jsonb(m) order by m.n desc, m.id) from minis m), '[]')));
end $$;

revoke all on function public.log_balance(jsonb), public.balance_report(int) from public, anon, authenticated;
grant execute on function public.log_balance(jsonb) to anon, authenticated;
grant execute on function public.balance_report(int) to authenticated;
