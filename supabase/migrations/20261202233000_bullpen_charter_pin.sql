-- bullpen_charter_pin
-- Charting devices join a team with a team code + PIN instead of an email account.
-- * The owner sets a 4-8 digit PIN; the team gets a short code (e.g. K7PQ4M). The PIN is stored hashed.
-- * A device signs in anonymously (Supabase "anonymous sign-ins"), then calls
--   bullpen_charter_join(code, pin) and becomes a 'charter' member: same limits as before
--   (chart + fix own pens only). Once per device: it stays signed in.
-- * 5 wrong PINs in a row lock PIN entry for that team for 15 minutes.
-- * Changing the PIN stops new devices; devices already in stay until the owner removes them
--   (delete their team_members row; the device row goes with it).
-- * Anonymous users can't create teams, and email invites are coach-only now.

-- 1. team code + hashed PIN (no API access to the table; only through the functions below)
create table public.bullpen_charter_access (
  team_id uuid primary key references public.teams(id) on delete cascade,
  team_code text not null unique,
  pin_hash text,
  failed_count int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
create index bullpen_charter_access_updated_by_idx on public.bullpen_charter_access (updated_by);
alter table public.bullpen_charter_access enable row level security;
-- deliberately no policies and no grants: pin_hash must never be readable through the API

-- 2. charting devices (a label so the owner can tell them apart)
create table public.bullpen_charter_devices (
  team_id uuid not null,
  user_id uuid not null,
  label text,
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id),
  foreign key (team_id, user_id) references public.team_members(team_id, user_id) on delete cascade
);
alter table public.bullpen_charter_devices enable row level security;
create policy charter_devices_select on public.bullpen_charter_devices for select to authenticated
  using (private.is_team_staff(team_id));
grant select on public.bullpen_charter_devices to authenticated;

-- 3. owner: set / change / turn off the PIN (null turns it off). Returns the team code.
create or replace function public.bullpen_charter_set_pin(team uuid, new_pin text)
returns text language plpgsql security definer set search_path = '' as $$
declare code text; alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; i int;
begin
  if not private.is_team_owner(team) then raise exception 'Only the team owner can change the charting PIN'; end if;
  if new_pin is not null and new_pin !~ '^[0-9]{4,8}$' then raise exception 'PIN must be 4 to 8 digits'; end if;
  select team_code into code from public.bullpen_charter_access where team_id = team;
  if code is null then
    loop
      code := '';
      for i in 1..6 loop
        code := code || substr(alphabet, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % length(alphabet)), 1);
      end loop;
      exit when not exists (select 1 from public.bullpen_charter_access where team_code = code);
    end loop;
  end if;
  insert into public.bullpen_charter_access (team_id, team_code, pin_hash, updated_by)
    values (team, code, case when new_pin is null then null else extensions.crypt(new_pin, extensions.gen_salt('bf')) end, (select auth.uid()))
  on conflict (team_id) do update
    set pin_hash = excluded.pin_hash, failed_count = 0, locked_until = null, updated_at = now(), updated_by = excluded.updated_by;
  return code;
end $$;

-- 4. staff: team code and whether a PIN is set (never the PIN itself)
create or replace function public.bullpen_charter_info(team uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.is_team_staff(team) then
    coalesce((select jsonb_build_object('code', a.team_code, 'has_pin', a.pin_hash is not null, 'updated_at', a.updated_at)
              from public.bullpen_charter_access a where a.team_id = team),
             jsonb_build_object('code', null, 'has_pin', false))
  end
$$;

-- 5. a device joins with code + PIN. Returns {ok, team_id} or {ok:false, error}.
--    Errors are returned, not raised, so the wrong-PIN count is saved.
create or replace function public.bullpen_charter_join(code text, pin text, device_label text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.bullpen_charter_access; uid uuid := (select auth.uid()); fails int; existing text;
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  select * into a from public.bullpen_charter_access
   where team_code = upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g')) for update;
  if a.team_id is null or a.pin_hash is null then return jsonb_build_object('ok', false, 'error', 'bad_code'); end if;
  if a.locked_until is not null and a.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked', 'minutes', ceil(extract(epoch from a.locked_until - now()) / 60));
  end if;
  if pin is null or extensions.crypt(pin, a.pin_hash) <> a.pin_hash then
    fails := a.failed_count + 1;
    if fails >= 5 then
      update public.bullpen_charter_access set failed_count = 0, locked_until = now() + interval '15 minutes' where team_id = a.team_id;
      return jsonb_build_object('ok', false, 'error', 'locked', 'minutes', 15);
    end if;
    update public.bullpen_charter_access set failed_count = fails where team_id = a.team_id;
    return jsonb_build_object('ok', false, 'error', 'bad_pin', 'tries_left', 5 - fails);
  end if;
  update public.bullpen_charter_access set failed_count = 0, locked_until = null where team_id = a.team_id;
  select role into existing from public.team_members where team_id = a.team_id and user_id = uid;
  if existing is null then
    insert into public.team_members (team_id, user_id, role) values (a.team_id, uid, 'charter');
    existing := 'charter';
  end if;
  if existing = 'charter' then
    insert into public.bullpen_charter_devices (team_id, user_id, label)
      values (a.team_id, uid, left(nullif(trim(device_label), ''), 60))
    on conflict (team_id, user_id) do update set label = excluded.label;
  end if;
  return jsonb_build_object('ok', true, 'team_id', a.team_id);
end $$;

revoke all on function public.bullpen_charter_set_pin(uuid, text), public.bullpen_charter_info(uuid),
  public.bullpen_charter_join(text, text, text) from public, anon;
grant execute on function public.bullpen_charter_set_pin(uuid, text), public.bullpen_charter_info(uuid),
  public.bullpen_charter_join(text, text, text) to authenticated;

-- 6. anonymous (PIN) devices can't create teams
create policy teams_insert_not_anonymous on public.teams as restrictive for insert to authenticated
  with check (coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false);

-- 7. email invites are for coaches only now
delete from public.team_invites where role = 'charter';
alter table public.team_invites drop constraint team_invites_role_check;
alter table public.team_invites add constraint team_invites_role_check check (role in ('owner','coach'));
