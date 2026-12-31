-- Two servers can start at once during a deploy, and "if not exists" alone can still collide.
select pg_advisory_xact_lock(4207);

create table if not exists workspaces (
  id integer generated always as identity primary key,
  cookie_hash text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists quotes (
  id integer generated always as identity primary key,
  workspace_id integer not null references workspaces,
  code text not null unique,
  title text not null,
  introduction text not null,
  seller_name text not null,
  client_name text not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create index if not exists quotes_workspace on quotes (workspace_id);

create table if not exists lines (
  id integer generated always as identity primary key,
  quote_id integer not null references quotes,
  position integer not null,
  description text not null,
  optional boolean not null default false,
  included boolean not null default true,
  quantity integer not null default 1 check (quantity >= 1),
  price_pence integer not null check (price_pence >= 0),
  suggested_pence integer check (suggested_pence >= 0),
  version integer not null default 1,
  check (optional or included),
  unique (quote_id, position)
);

create table if not exists price_history (
  id integer generated always as identity primary key,
  quote_id integer not null references quotes,
  line_id integer not null references lines,
  actor text not null check (actor in ('seller', 'client')),
  event text not null check (event in ('suggested', 'approved', 'rejected', 'countered', 'changed', 'closed')),
  old_pence integer not null,
  new_pence integer not null,
  created_at timestamptz not null default now()
);
create index if not exists price_history_quote on price_history (quote_id);

create table if not exists messages (
  id integer generated always as identity primary key,
  quote_id integer not null references quotes,
  line_id integer references lines,
  sender text not null check (sender in ('seller', 'client')),
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_quote on messages (quote_id);

create table if not exists visits (
  id integer generated always as identity primary key,
  quote_id integer not null references quotes,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  section text not null check (section in ('introduction', 'pricing', 'messages')),
  pricing_seconds double precision not null default 0
);
create index if not exists visits_quote on visits (quote_id);
