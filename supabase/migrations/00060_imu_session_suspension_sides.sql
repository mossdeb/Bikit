-- Which ends' linear sensors gave readings (by request, 2026-12-26), so the
-- sessions' list can say it without opening every file. Written at import,
-- and the first time an older session's file is read
-- (src/lib/imu/suspension-sides.ts). Null: not read yet; empty: neither.
alter table public.imu_sessions
  add column if not exists suspension_sides text[]
    check (suspension_sides <@ array['fork', 'shock']::text[]);
