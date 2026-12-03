-- bullpen_charter_code
-- Replaces the team code + PIN with ONE coach-chosen charting code (e.g. "Parkview26").
-- * The owner sets it; it must be unique across teams (it's how a device finds its team).
--   Matching ignores case, spaces and dashes.
-- * A device signs in anonymously, then calls bullpen_charter_join(code, label) to become a
--   'charter' member (chart + fix own pens only), once per device.
-- * 10 wrong codes in a row from one device lock that device's tries for 15 minutes
--   (per device, so nobody can lock a team out).
-- * Turning it off (null) stops new devices; devices already set up stay until removed.

drop function if exists public.bullpen_charter_join(text, text, text);
drop function if exists public.bullpen_charter_set_pin(uuid, text);
drop function if exists public.bullpen_charter_info(uuid);
delete from public.bullpen_charter_access;   -- no team had set one up yet
alter table public.bullpen_charter_access drop column pin_hash, drop column failed_count, drop column locked_until;
alter table public.bullpen_charter_access add column code_display text not null,
  add column enabled boolean not null default true;
alter table public.bullpen_charter_access add constraint bullpen_charter_access_code_check check (team_code ~ '^[A-Z0-9]{4,30}$');

-- wrong-code tries per device (no API access)
create table public.bullpen_charter_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  failed_count int not null default 0,
  locked_until timestamptz
);
alter table public.bullpen_charter_attempts enable row level security;

create or replace function public.bullpen_charter_set_code(team uuid, new_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare norm text := upper(regexp_replace(coalesce(new_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if not private.is_team_owner(team) then raise exception 'Only the team owner can change the charting code'; end if;
  if new_code is null then
    update public.bullpen_charter_access set enabled = false, updated_at = now(), updated_by = (select auth.uid()) where team_id = team;
    return null;
  end if;
  if norm !~ '^[A-Z0-9]{4,30}$' then raise exception 'Use 4 to 30 letters and numbers'; end if;
  if exists (select 1 from public.bullpen_charter_access where team_code = norm and team_id <> team) then
    raise exception 'Another team already uses that code. Add something to it (a number or your town).';
  end if;
  insert into public.bullpen_charter_access (team_id, team_code, code_display, enabled, updated_by)
    values (team, norm, left(trim(new_code), 40), true, (select auth.uid()))
  on conflict (team_id) do update
    set team_code = excluded.team_code, code_display = excluded.code_display, enabled = true, updated_at = now(), updated_by = excluded.updated_by;
  return left(trim(new_code), 40);
end $$;

create or replace function public.bullpen_charter_info(team uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.is_team_staff(team) then
    coalesce((select jsonb_build_object('code', a.code_display, 'enabled', a.enabled, 'updated_at', a.updated_at)
              from public.bullpen_charter_access a where a.team_id = team),
             jsonb_build_object('code', null, 'enabled', false))
  end
$$;

-- -> {ok, team_id} or {ok:false, error:'bad_code'|'locked'|'not_signed_in', minutes}
create or replace function public.bullpen_charter_join(code text, device_label text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); t uuid; tries public.bullpen_charter_attempts; existing text;
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  select * into tries from public.bullpen_charter_attempts where user_id = uid for update;
  if tries.locked_until is not null and tries.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked', 'minutes', ceil(extract(epoch from tries.locked_until - now()) / 60));
  end if;
  select team_id into t from public.bullpen_charter_access
   where enabled and team_code = upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g'));
  if t is null then
    insert into public.bullpen_charter_attempts (user_id, failed_count) values (uid, 1)
      on conflict (user_id) do update set failed_count = public.bullpen_charter_attempts.failed_count + 1;
    if (select failed_count from public.bullpen_charter_attempts where user_id = uid) >= 10 then
      update public.bullpen_charter_attempts set failed_count = 0, locked_until = now() + interval '15 minutes' where user_id = uid;
      return jsonb_build_object('ok', false, 'error', 'locked', 'minutes', 15);
    end if;
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  delete from public.bullpen_charter_attempts where user_id = uid;
  select role into existing from public.team_members where team_id = t and user_id = uid;
  if existing is null then
    insert into public.team_members (team_id, user_id, role) values (t, uid, 'charter');
    existing := 'charter';
  end if;
  if existing = 'charter' then
    insert into public.bullpen_charter_devices (team_id, user_id, label)
      values (t, uid, left(nullif(trim(device_label), ''), 60))
    on conflict (team_id, user_id) do update set label = excluded.label;
  end if;
  return jsonb_build_object('ok', true, 'team_id', t);
end $$;

revoke all on function public.bullpen_charter_set_code(uuid, text), public.bullpen_charter_info(uuid),
  public.bullpen_charter_join(text, text) from public, anon;
grant execute on function public.bullpen_charter_set_code(uuid, text), public.bullpen_charter_info(uuid),
  public.bullpen_charter_join(text, text) to authenticated;
