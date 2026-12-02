-- bullpen_team_brand
-- Team look: teams.settings.brand = { primary: '#rrggbb', accent: '#rrggbb', logo: 'data:image/...;base64,...' }
-- Set by the owner (existing teams_update policy). The logo is shrunk on the device before saving;
-- this cap keeps a bad upload from bloating every team load.
alter table public.teams add constraint teams_brand_logo_size
  check (coalesce(octet_length(settings #>> '{brand,logo}'), 0) <= 150000);

-- Player link page shows the team's colors + logo too (nothing else new is exposed).
create or replace function public.bullpen_player_view(link_token uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare l public.bullpen_player_links;
begin
  select * into l from public.bullpen_player_links where token = link_token and revoked_at is null;
  if l.id is null then return null; end if;
  return jsonb_build_object(
    'team', (select jsonb_build_object('name', t.name, 'pitch_types', t.settings -> 'pitch_types', 'brand', t.settings -> 'brand') from public.teams t where t.id = l.team_id),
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
end $function$;
