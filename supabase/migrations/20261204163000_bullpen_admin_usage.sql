-- bullpen_admin_usage
-- An "App usage" screen for the app's admin (the coach who runs it): per team, counts only.
-- * private.app_admins lists admin accounts (not reachable through the API). The first admin is the
--   creator of the first team (the app's owner); add others by hand in SQL.
-- * bullpen_admin_usage() returns, per team: name, school, signup date, owner's email (to contact beta
--   coaches), number of coaches / charting devices / pitchers / pens / pitches, and last activity.
--   Never players, pitches, notes or results.

create table private.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
insert into private.app_admins (user_id)
  select created_by from public.teams where created_by is not null order by created_at limit 1;

create or replace function public.bullpen_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.app_admins where user_id = (select auth.uid()))
$$;

create or replace function public.bullpen_admin_usage()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.app_admins where user_id = (select auth.uid())) then
    raise exception 'Not allowed';
  end if;
  return coalesce((select jsonb_agg(r order by r.last_active desc nulls last, r.created_at desc) from (
    select t.id, t.name, t.school, t.created_at,
      (select u.email from auth.users u where u.id = t.created_by) as owner_email,
      (select count(*) from public.team_members m where m.team_id = t.id and m.role in ('owner','coach')) as coaches,
      (select count(*) from public.team_members m where m.team_id = t.id and m.role = 'charter') as devices,
      (select count(*) from public.players p where p.team_id = t.id and p.active) as pitchers,
      (select count(*) from public.bullpen_sessions s where s.team_id = t.id) as pens,
      (select count(*) from public.bullpen_sessions s where s.team_id = t.id and s.created_at > now() - interval '7 days') as pens_7d,
      (select count(*) from public.bullpen_sessions s where s.team_id = t.id and s.created_at > now() - interval '30 days') as pens_30d,
      (select count(*) from public.bullpen_pitches x where x.team_id = t.id) as pitches,
      (select max(s.created_at) from public.bullpen_sessions s where s.team_id = t.id) as last_pen,
      greatest(
        (select max(s.created_at) from public.bullpen_sessions s where s.team_id = t.id),
        (select max(u.last_sign_in_at) from public.team_members m join auth.users u on u.id = m.user_id
          where m.team_id = t.id and m.role in ('owner','coach')),
        t.created_at) as last_active
    from public.teams t) r), '[]'::jsonb);
end $$;

revoke all on function public.bullpen_is_admin(), public.bullpen_admin_usage() from public, anon;
grant execute on function public.bullpen_is_admin(), public.bullpen_admin_usage() to authenticated;
