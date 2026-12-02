-- bullpen_zone_targets
-- Zone targets stored as an AREA on the zone (0-1 coordinates, catcher's view),
-- never as box numbers, so the display grid can change without touching data.
-- Open-ended areas use the coordinate limits (-1 / 2), e.g. "bury it" = y -1..0.

-- 1. target mode per pen
alter table public.bullpen_sessions
  add column target_mode text not null default 'zone'
    check (target_mode in ('zone','spot'));

-- 2. zone target area + strike/ball override flag per pitch
alter table public.bullpen_pitches
  add column intended_x_min numeric check (intended_x_min between -1 and 2),
  add column intended_x_max numeric check (intended_x_max between -1 and 2),
  add column intended_y_min numeric check (intended_y_min between -1 and 2),
  add column intended_y_max numeric check (intended_y_max between -1 and 2),
  add column result_overridden boolean not null default false;

alter table public.bullpen_pitches
  add constraint bullpen_pitches_zone_all_or_none check (
    (intended_x_min is null) = (intended_x_max is null)
    and (intended_x_min is null) = (intended_y_min is null)
    and (intended_x_min is null) = (intended_y_max is null)),
  add constraint bullpen_pitches_zone_order check (
    intended_x_min is null or (intended_x_min < intended_x_max and intended_y_min < intended_y_max)),
  add constraint bullpen_pitches_one_target check (
    intended_x is null or intended_x_min is null);

-- 3. team defaults (coach's pitch types + colors, zone targets, radar gun)
alter table public.teams alter column settings set default jsonb_build_object(
  'velo_enabled', true,
  'intended_enabled', true,
  'target_mode', 'zone',
  'target_grid', '5x5',
  'chart_view', 'catcher',
  'velo_source', 'Radar gun',
  'pitch_types', jsonb_build_array(
    jsonb_build_object('code','FB','color','#d1495b'),
    jsonb_build_object('code','SL','color','#2a7fdb'),
    jsonb_build_object('code','CB','color','#7d55d9'),
    jsonb_build_object('code','CH','color','#e0731b'),
    jsonb_build_object('code','CT','color','#c98f00'),
    jsonb_build_object('code','SP','color','#0e93a0')));

-- 4. per-pitch view: miss inches, target hit, in zone (ball touching counts)
drop view if exists public.bullpen_session_summary;

create view public.bullpen_pitch_detail with (security_invoker = true) as
select p.*,
       s.player_id, s.session_date, s.target_mode,
       d.miss_in,
       case when d.miss_in is null then null
            when p.intended_x_min is not null then d.miss_in = 0
            else d.miss_in <= 6 end as target_hit,
       (p.actual_x between -1.45/17.0 and 1 + 1.45/17.0
        and p.actual_y between -1.45/24.0 and 1 + 1.45/24.0) as in_zone
from public.bullpen_pitches p
join public.bullpen_sessions s on s.id = p.session_id
cross join lateral (
  select case
    when p.intended_x_min is not null then round(sqrt(
        power(17 * greatest(p.intended_x_min - p.actual_x, 0, p.actual_x - p.intended_x_max), 2)
      + power(24 * greatest(p.intended_y_min - p.actual_y, 0, p.actual_y - p.intended_y_max), 2)), 1)
    when p.intended_x is not null then round(sqrt(
        power(17 * (p.actual_x - p.intended_x), 2)
      + power(24 * (p.actual_y - p.intended_y), 2)), 1)
  end as miss_in) d;

-- 5. per session x pitch type summary
create view public.bullpen_session_summary with (security_invoker = true) as
select session_id, team_id, player_id, session_date, target_mode, pitch_type,
       count(*) as pitches,
       count(*) filter (where result = 'Strike') as strikes,
       round(100.0 * count(*) filter (where result = 'Strike')
             / nullif(count(*) filter (where result is not null), 0), 1) as strike_pct,
       round(100.0 * count(*) filter (where in_zone) / count(*), 1) as in_zone_pct,
       round(avg(velo), 1) as velo_avg,
       max(velo) as velo_max,
       round(avg(miss_in), 1) as avg_miss_in,
       count(miss_in) as pitches_with_target,
       round(100.0 * count(*) filter (where target_hit) / nullif(count(miss_in), 0), 1) as target_hit_pct,
       count(*) filter (where result_overridden) as results_overridden
from public.bullpen_pitch_detail
group by session_id, team_id, player_id, session_date, target_mode, pitch_type;

-- 6. access: signed-in coaches only (RLS on the base tables still applies)
revoke all on public.bullpen_pitch_detail, public.bullpen_session_summary from anon, public;
grant select on public.bullpen_pitch_detail, public.bullpen_session_summary to authenticated;
