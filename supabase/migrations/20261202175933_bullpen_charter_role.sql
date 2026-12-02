-- bullpen_charter_role
-- A "charter" is a limited team login for a shared bullpen device (often run by players).
-- Charters CAN: see the team's roster and pens, start pens, chart, and fix their own pens
--               (undo pitches, change the pitcher on a pen they charted).
-- Charters CAN'T: add/edit/remove players, delete pens, touch pens charted by someone else,
--               change team settings, or invite/manage members (those were already owner-only).
-- Owners and coaches ("staff") keep full access to their team's data.

-- 1. allow the new role on members and invites
alter table public.team_members drop constraint team_members_role_check;
alter table public.team_members add constraint team_members_role_check check (role in ('owner','coach','charter'));
alter table public.team_invites drop constraint team_invites_role_check;
alter table public.team_invites add constraint team_invites_role_check check (role in ('owner','coach','charter'));

-- 2. helpers (private schema: not callable through the API)
create or replace function private.is_team_staff(t uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.team_members m
                 where m.team_id = t and m.user_id = (select auth.uid()) and m.role in ('owner','coach'))
$$;

-- true when the signed-in user charted this pen and is still on its team
create or replace function private.charted_by_me(s uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bullpen_sessions b
                 join public.team_members m on m.team_id = b.team_id and m.user_id = (select auth.uid())
                 where b.id = s and b.charted_by = (select auth.uid()))
$$;

revoke all on function private.is_team_staff(uuid), private.charted_by_me(uuid) from public, anon;
grant execute on function private.is_team_staff(uuid), private.charted_by_me(uuid) to authenticated;

-- 3. players: everyone on the team can see; only staff can change
drop policy players_all on public.players;
create policy players_select on public.players for select to authenticated using (private.is_team_member(team_id));
create policy players_insert on public.players for insert to authenticated with check (private.is_team_staff(team_id));
create policy players_update on public.players for update to authenticated using (private.is_team_staff(team_id)) with check (private.is_team_staff(team_id));
create policy players_delete on public.players for delete to authenticated using (private.is_team_staff(team_id));

-- 4. pens: staff any pen on their team; charters only pens they charted; only staff delete pens
drop policy sessions_all on public.bullpen_sessions;
create policy sessions_select on public.bullpen_sessions for select to authenticated
  using (private.is_team_member(team_id));
create policy sessions_insert on public.bullpen_sessions for insert to authenticated
  with check (private.is_team_staff(team_id) or (private.is_team_member(team_id) and charted_by = (select auth.uid())));
create policy sessions_update on public.bullpen_sessions for update to authenticated
  using (private.is_team_staff(team_id) or (private.is_team_member(team_id) and charted_by = (select auth.uid())))
  with check (private.is_team_staff(team_id) or (private.is_team_member(team_id) and charted_by = (select auth.uid())));
create policy sessions_delete on public.bullpen_sessions for delete to authenticated
  using (private.is_team_staff(team_id));

-- 5. pitches: staff any pitch on their team; charters only pitches in pens they charted (incl. undo)
drop policy pitches_all on public.bullpen_pitches;
create policy pitches_select on public.bullpen_pitches for select to authenticated
  using (private.is_team_member(team_id));
create policy pitches_insert on public.bullpen_pitches for insert to authenticated
  with check (private.is_team_staff(team_id) or private.charted_by_me(session_id));
create policy pitches_update on public.bullpen_pitches for update to authenticated
  using (private.is_team_staff(team_id) or private.charted_by_me(session_id))
  with check (private.is_team_staff(team_id) or private.charted_by_me(session_id));
create policy pitches_delete on public.bullpen_pitches for delete to authenticated
  using (private.is_team_staff(team_id) or private.charted_by_me(session_id));
