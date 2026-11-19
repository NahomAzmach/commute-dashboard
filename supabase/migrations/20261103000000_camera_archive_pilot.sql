create table if not exists public.camera_observations (
  id bigint generated always as identity primary key,
  camera_id bigint not null,
  source text not null check (source in ('wsdot', 'seattle')),
  observed_at timestamptz not null,
  source_bytes integer not null check (source_bytes > 0),
  image_bytes integer not null check (image_bytes > 0),
  vehicle_count integer check (vehicle_count >= 0),
  flow_value integer,
  flow_label text,
  flow_distance_miles double precision check (flow_distance_miles >= 0),
  frame_id bigint references public.camera_frames (id) on delete set null,
  outcome text not null check (outcome in ('stored', 'duplicate')),
  embedding_input_tokens integer check (embedding_input_tokens >= 0)
);

create index if not exists camera_observations_time_idx
  on public.camera_observations (observed_at desc);
create index if not exists camera_observations_camera_time_idx
  on public.camera_observations (camera_id, observed_at desc);

alter table public.camera_observations enable row level security;
revoke all on public.camera_observations from anon, authenticated;
grant select, insert, delete on public.camera_observations to service_role;
grant usage, select on sequence public.camera_observations_id_seq to service_role;

do $retention$
declare
  existing_job integer;
begin
  select jobid into existing_job
  from cron.job
  where jobname = 'camera-archive-retention';
  if existing_job is not null then
    perform cron.unschedule(existing_job);
  end if;
  perform cron.schedule(
    'camera-archive-retention',
    '0 * * * *',
    $sql$
      with expired_observations as (
        delete from public.camera_observations
        where observed_at < now() - interval '24 hours'
        returning id
      )
      delete from public.camera_frames
      where first_seen_at < now() - interval '24 hours';
    $sql$
  );
end;
$retention$;
