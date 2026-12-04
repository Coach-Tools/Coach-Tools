-- bullpen_admin_demo_team
-- App usage: flag teams the admin owns (his demo team) so the screen can label them and leave them
-- out of the totals. Listed last.

create or replace function public.bullpen_admin_usage()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.app_admins where user_id = (select auth.uid())) then
    raise exception 'Not allowed';
  end if;
  return coalesce((select jsonb_agg(r order by r.admin_team, r.last_active desc nulls last, r.created_at desc) from (
    select t.id, t.name, t.school, t.created_at,
      exists (select 1 from public.team_members m join private.app_admins a on a.user_id = m.user_id
              where m.team_id = t.id and m.role = 'owner') as admin_team,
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
