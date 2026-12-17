-- Daily task report schema. Safe to run repeatedly.

create table if not exists users (
  id serial primary key,
  email text not null unique,
  name text not null,
  password_hash text not null,
  role text not null default 'member' check (role in ('admin','member')),
  active boolean not null default true,
  must_change_password boolean not null default false,
  token_version integer not null default 0,
  created_at timestamptz not null default now()
);
-- Exactly one super admin can exist.
create unique index if not exists one_super_admin on users (role) where role = 'admin';

create table if not exists projects (
  id serial primary key,
  name text not null,
  color text not null default '#3B82F6',
  owner_id integer not null references users(id),
  archived boolean not null default false,
  sort_order double precision not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists projects_owner on projects (owner_id);

create table if not exists project_members (
  project_id integer not null references projects(id) on delete cascade,
  user_id integer not null references users(id),
  primary key (project_id, user_id)
);
create index if not exists project_members_user on project_members (user_id);

create table if not exists tasks (
  id serial primary key,
  project_id integer not null references projects(id),
  title text not null,
  notes text not null default '',
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  status text not null default 'todo' check (status in ('todo','doing','done')),
  sort_order double precision not null default 0,
  due_at timestamptz,
  remind_minutes integer,
  assignee_id integer references users(id),
  created_by integer not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  deleted boolean not null default false
);
create index if not exists tasks_project on tasks (project_id);
create index if not exists tasks_assignee on tasks (assignee_id);

-- Append-only history. One row per change, with the user who made it.
create table if not exists task_events (
  id bigserial primary key,
  task_id integer not null references tasks(id),
  actor_id integer not null references users(id),
  type text not null,
  from_val text,
  to_val text,
  note text,
  at timestamptz not null default now()
);
create index if not exists task_events_task on task_events (task_id, at);
create index if not exists task_events_actor on task_events (actor_id, at);

create table if not exists task_snoozes (
  task_id integer not null references tasks(id) on delete cascade,
  user_id integer not null references users(id),
  until timestamptz not null,
  primary key (task_id, user_id)
);

create table if not exists day_notes (
  user_id integer not null references users(id),
  day date not null,
  text text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table if not exists login_attempts (
  email text not null,
  at timestamptz not null default now()
);
create index if not exists login_attempts_email on login_attempts (email, at);
