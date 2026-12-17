import { q } from './db.js';
import { publicUser } from './auth.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);

/** Everything the signed-in user may see. Admin sees all projects. */
export async function buildState(user) {
  const admin = user.role === 'admin';
  const visible = `(
    $1::boolean
    or p.owner_id = $2
    or exists (select 1 from project_members m where m.project_id = p.id and m.user_id = $2)
  )`;
  const args = [admin, user.id];

  const [projects, tasks, events, snoozes, notes, users] = await Promise.all([
    q(`select p.*, coalesce((select array_agg(m.user_id order by m.user_id) from project_members m where m.project_id = p.id), '{}') as members
       from projects p where ${visible} order by p.sort_order, p.id`, args),
    q(`select t.* from tasks t join projects p on p.id = t.project_id where ${visible}`, args),
    q(`select e.* from task_events e join tasks t on t.id = e.task_id join projects p on p.id = t.project_id
       where ${visible} order by e.at, e.id`, args),
    q('select task_id, until from task_snoozes where user_id = $1', [user.id]),
    admin
      ? q('select user_id, day::text as day, text from day_notes')
      : q('select user_id, day::text as day, text from day_notes where user_id = $1', [user.id]),
    q(admin ? 'select * from users order by lower(name)' : 'select * from users where active order by lower(name)'),
  ]);

  const snoozeBy = new Map(snoozes.rows.map((r) => [r.task_id, iso(r.until)]));

  return {
    me: publicUser(user),
    users: users.rows.map((u) => ({
      id: String(u.id), name: u.name, email: u.email, role: u.role, active: u.active,
      ...(admin ? { mustChange: u.must_change_password } : {}),
    })),
    projects: projects.rows.map((p) => ({
      id: String(p.id), name: p.name, color: p.color, ownerId: String(p.owner_id),
      archived: p.archived, order: p.sort_order, members: p.members.map(String),
    })),
    tasks: tasks.rows.map((t) => ({
      id: String(t.id), projectId: String(t.project_id), title: t.title, notes: t.notes,
      priority: t.priority, status: t.status, order: t.sort_order, due: iso(t.due_at),
      remind: t.remind_minutes, assigneeId: t.assignee_id == null ? null : String(t.assignee_id),
      createdBy: String(t.created_by), createdAt: iso(t.created_at), updatedAt: iso(t.updated_at),
      completedAt: iso(t.completed_at), deleted: t.deleted, snoozeUntil: snoozeBy.get(t.id) || null,
    })),
    events: events.rows.map((e) => ({
      taskId: String(e.task_id), by: String(e.actor_id), type: e.type,
      from: e.from_val, to: e.to_val, note: e.note, t: iso(e.at),
    })),
    notes: notes.rows.map((n) => ({ userId: String(n.user_id), day: n.day, text: n.text })),
  };
}
