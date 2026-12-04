create table if not exists app_snapshot (
  id integer primary key,
  bytes bytea not null,
  updated_at timestamptz not null default now()
);
