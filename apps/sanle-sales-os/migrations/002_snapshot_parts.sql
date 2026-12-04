create table if not exists app_snapshot_part (
  id integer not null,
  seq integer not null,
  bytes bytea not null,
  primary key (id, seq)
);

create table if not exists app_snapshot_meta (
  id integer primary key,
  parts integer not null,
  nbytes integer not null,
  sha256 text not null,
  updated_at timestamptz not null default now()
);
