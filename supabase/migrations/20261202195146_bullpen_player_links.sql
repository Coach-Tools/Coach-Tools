-- bullpen_player_links
-- A private, no-login link a coach can send to one player so he can see all of HIS pens.
-- * One active link per player; coaches can turn it off (revoked_at) and make a new one.
-- * Only owners/coaches manage links (charters and the public can't read this table).
-- * The player page calls bullpen_player_view(token), which returns ONLY that player's
--   name/jersey/hand/grad year, the team name + pitch colors, and his pens and pitches.
--   No other players, no coach notes, no who-charted, no strike/ball override flags.

create table public.bullpen_player_links (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index bullpen_player_links_one_active on public.bullpen_player_links (player_id) where revoked_at is null;
create index bullpen_player_links_team_id_idx on public.bullpen_player_links (team_id);
create index bullpen_player_links_created_by_idx on public.bullpen_player_links (created_by);

-- the player must be on the link's team (same check used for pens)
create trigger bullpen_player_links_team_check before insert or update on public.bullpen_player_links
  for each row execute function public.check_session_team();

alter table public.bullpen_player_links enable row level security;
create policy player_links_select on public.bullpen_player_links for select to authenticated using (private.is_team_staff(team_id));
create policy player_links_insert on public.bullpen_player_links for insert to authenticated with check (private.is_team_staff(team_id));
create policy player_links_update on public.bullpen_player_links for update to authenticated using (private.is_team_staff(team_id)) with check (private.is_team_staff(team_id));
create policy player_links_delete on public.bullpen_player_links for delete to authenticated using (private.is_team_staff(team_id));
grant select, insert, update, delete on public.bullpen_player_links to authenticated;

-- read-only view for a player link (callable without signing in)
create or replace function public.bullpen_player_view(link_token uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l public.bullpen_player_links;
begin
  select * into l from public.bullpen_player_links where token = link_token and revoked_at is null;
  if l.id is null then return null; end if;
  return jsonb_build_object(
    'team', (select jsonb_build_object('name', t.name, 'pitch_types', t.settings -> 'pitch_types') from public.teams t where t.id = l.team_id),
    'player', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'jersey', p.jersey, 'throws', p.throws, 'grad_year', p.grad_year)
               from public.players p where p.id = l.player_id and p.team_id = l.team_id),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'session_date', s.session_date, 'pen_type', s.pen_type, 'velo_enabled', s.velo_enabled,
        'intended_enabled', s.intended_enabled, 'target_mode', s.target_mode, 'velo_source', s.velo_source, 'created_at', s.created_at,
        'pitches', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', x.id, 'seq', x.seq, 'pitch_type', x.pitch_type,
            'intended_x', x.intended_x, 'intended_y', x.intended_y,
            'intended_x_min', x.intended_x_min, 'intended_x_max', x.intended_x_max, 'intended_y_min', x.intended_y_min, 'intended_y_max', x.intended_y_max,
            'actual_x', x.actual_x, 'actual_y', x.actual_y, 'velo', x.velo, 'result', x.result) order by x.seq)
          from public.bullpen_pitches x where x.session_id = s.id), '[]'::jsonb)
      ) order by s.session_date desc, s.created_at desc)
      from public.bullpen_sessions s where s.player_id = l.player_id and s.team_id = l.team_id), '[]'::jsonb)
  );
end $$;
revoke all on function public.bullpen_player_view(uuid) from public;
grant execute on function public.bullpen_player_view(uuid) to anon, authenticated;
