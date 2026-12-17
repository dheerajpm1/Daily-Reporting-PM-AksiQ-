import { tx } from './db.js';
import { HttpError, int, optStr, str } from './http.js';

const STATUSES = ['todo', 'doing', 'done'];
const PRIORITIES = ['low', 'normal', 'high'];
const COLOR = /^#[0-9a-fA-F]{6}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isAdmin = (user) => user.role === 'admin';

/** Loads a project the user may see, or throws 404 so ids cannot be probed. */
async function loadProject(c, user, id) {
  const { rows } = await c.query(
    `select p.*, exists (select 1 from project_members m where m.project_id = p.id and m.user_id = $2) as is_member
     from projects p where p.id = $1`, [id, user.id]);
  const p = rows[0];
  if (!p || !(isAdmin(user) || p.owner_id === user.id || p.is_member)) throw new HttpError(404, 'Project not found');
  return { p, canManage: isAdmin(user) || p.owner_id === user.id };
}

async function canBeAssigned(c, projectId, userId) {
  const { rows } = await c.query(
    `select 1 from projects p join users u on u.id = $2 and u.active
     where p.id = $1 and (p.owner_id = $2 or exists (select 1 from project_members m where m.project_id = p.id and m.user_id = $2))`,
    [projectId, userId]);
  return rows.length > 0;
}

const addEvent = (c, taskId, actorId, type, from = null, to = null, note = null) =>
  c.query('insert into task_events (task_id, actor_id, type, from_val, to_val, note) values ($1,$2,$3,$4,$5,$6)',
    [taskId, actorId, type, from, to, note]);

function parseDue(v) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Due date is invalid');
  return d.toISOString();
}
function parseRemind(v) {
  if (v == null) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 60 * 24 * 30) throw new HttpError(400, 'Reminder is invalid');
  return n;
}

async function updateTask(c, user, id, patch) {
  const { rows } = await c.query('select * from tasks where id = $1 for update', [id]);
  const t = rows[0];
  if (!t) throw new HttpError(404, 'Task not found');
  await loadProject(c, user, t.project_id);

  const sets = []; const vals = [];
  const set = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
  const events = []; const edits = [];
  let projectId = t.project_id;
  let assignee = t.assignee_id;

  if ('projectId' in patch) {
    const np = int(patch.projectId, 'Project');
    if (np !== t.project_id) {
      await loadProject(c, user, np);
      set('project_id', np);
      events.push(['project', String(t.project_id), String(np)]);
      projectId = np;
    }
  }
  if ('assigneeId' in patch) {
    const na = patch.assigneeId == null || patch.assigneeId === '' ? null : int(patch.assigneeId, 'Assignee');
    if (na !== null && !(await canBeAssigned(c, projectId, na))) {
      throw new HttpError(400, 'You can only assign a task to the project owner or a project member.');
    }
    assignee = na;
  } else if (assignee !== null && projectId !== t.project_id && !(await canBeAssigned(c, projectId, assignee))) {
    assignee = null; // new project does not include the old assignee
  }
  if (assignee !== t.assignee_id) {
    set('assignee_id', assignee);
    events.push(['assigned', t.assignee_id == null ? null : String(t.assignee_id), assignee == null ? null : String(assignee)]);
  }
  if ('title' in patch) {
    const title = str(patch.title, 200, 'Title');
    if (title !== t.title) { set('title', title); edits.push(`Renamed from "${t.title}"`); }
  }
  if ('notes' in patch) {
    const notes = optStr(patch.notes, 4000, 'Notes');
    if (notes !== t.notes) { set('notes', notes); edits.push('Notes updated'); }
  }
  if ('priority' in patch) {
    if (!PRIORITIES.includes(patch.priority)) throw new HttpError(400, 'Priority is invalid');
    if (patch.priority !== t.priority) { set('priority', patch.priority); edits.push(`Priority ${patch.priority}`); }
  }
  if ('due' in patch) {
    const due = parseDue(patch.due);
    const old = t.due_at ? new Date(t.due_at).toISOString() : null;
    if (due !== old) { set('due_at', due); events.push(['due', old, due]); }
  }
  if ('remind' in patch) {
    const r = parseRemind(patch.remind);
    if (r !== t.remind_minutes) set('remind_minutes', r);
  }
  if ('status' in patch && patch.status !== t.status) {
    if (!STATUSES.includes(patch.status)) throw new HttpError(400, 'Status is invalid');
    set('status', patch.status);
    set('completed_at', patch.status === 'done' ? new Date().toISOString() : null);
    events.push(['moved', t.status, patch.status]);
    if (!('order' in patch)) set('sort_order', Date.now());
  }
  if ('order' in patch && Number.isFinite(Number(patch.order)) && Number(patch.order) !== t.sort_order) {
    set('sort_order', Number(patch.order));
  }

  if (!sets.length) return;
  set('updated_at', new Date().toISOString());
  vals.push(id);
  await c.query(`update tasks set ${sets.join(', ')} where id = $${vals.length}`, vals);
  for (const [type, from, to] of events) await addEvent(c, id, user.id, type, from, to);
  if (edits.length) await addEvent(c, id, user.id, 'edited', null, null, edits.join('; '));
}

async function accessibleTask(c, user, id) {
  const { rows } = await c.query('select * from tasks where id = $1 for update', [id]);
  if (!rows[0]) throw new HttpError(404, 'Task not found');
  await loadProject(c, user, rows[0].project_id);
  return rows[0];
}

export function runAction(user, body) {
  return tx(async (c) => {
    switch (body.action) {
      case 'project.create': {
        const name = str(body.name, 60, 'Project name');
        const color = COLOR.test(body.color || '') ? body.color : '#3B82F6';
        const { rows } = await c.query(
          'insert into projects (name, color, owner_id, sort_order) values ($1,$2,$3,$4) returning id',
          [name, color, user.id, Date.now()]);
        return { id: String(rows[0].id) };
      }
      case 'project.update': {
        const id = int(body.id, 'Project');
        const { canManage } = await loadProject(c, user, id);
        if (!canManage) throw new HttpError(403, 'Only the project owner can change this project.');
        const sets = []; const vals = [];
        const set = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
        if ('name' in body) set('name', str(body.name, 60, 'Project name'));
        if ('color' in body) { if (!COLOR.test(body.color || '')) throw new HttpError(400, 'Colour is invalid'); set('color', body.color); }
        if ('archived' in body) set('archived', !!body.archived);
        if (sets.length) { vals.push(id); await c.query(`update projects set ${sets.join(', ')} where id = $${vals.length}`, vals); }
        return { ok: true };
      }
      case 'project.members': {
        const id = int(body.id, 'Project');
        const { p, canManage } = await loadProject(c, user, id);
        if (!canManage) throw new HttpError(403, 'Only the project owner can change who has access.');
        if (!Array.isArray(body.userIds) || body.userIds.length > 100) throw new HttpError(400, 'Members are invalid');
        const want = [...new Set(body.userIds.map((u) => int(u, 'Member')))].filter((u) => u !== p.owner_id);
        if (want.length) {
          const { rows } = await c.query('select id from users where id = any($1::int[]) and active', [want]);
          if (rows.length !== want.length) throw new HttpError(400, 'Some selected people are not active users.');
        }
        const { rows: cur } = await c.query('select user_id from project_members where project_id = $1', [id]);
        const have = cur.map((r) => r.user_id);
        const removed = have.filter((u) => !want.includes(u));
        const added = want.filter((u) => !have.includes(u));
        if (removed.length) {
          await c.query('delete from project_members where project_id = $1 and user_id = any($2::int[])', [id, removed]);
          const { rows: affected } = await c.query(
            'select id, assignee_id from tasks where project_id = $1 and assignee_id = any($2::int[])', [id, removed]);
          for (const t of affected) {
            await c.query('update tasks set assignee_id = null, updated_at = now() where id = $1', [t.id]);
            await addEvent(c, t.id, user.id, 'assigned', String(t.assignee_id), null);
          }
        }
        for (const u of added) await c.query('insert into project_members (project_id, user_id) values ($1,$2)', [id, u]);
        return { ok: true };
      }
      case 'task.create': {
        const projectId = int(body.projectId, 'Project');
        await loadProject(c, user, projectId);
        const title = str(body.title, 200, 'Task');
        const due = parseDue(body.due);
        const remind = due ? (body.remind === undefined ? 15 : parseRemind(body.remind)) : null;
        const priority = PRIORITIES.includes(body.priority) ? body.priority : 'normal';
        let assignee = null;
        if (body.assigneeId != null && body.assigneeId !== '') {
          assignee = int(body.assigneeId, 'Assignee');
          if (!(await canBeAssigned(c, projectId, assignee))) throw new HttpError(400, 'You can only assign a task to the project owner or a project member.');
        }
        const { rows } = await c.query(
          `insert into tasks (project_id, title, priority, sort_order, due_at, remind_minutes, assignee_id, created_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
          [projectId, title, priority, Date.now(), due, remind, assignee, user.id]);
        const id = rows[0].id;
        await addEvent(c, id, user.id, 'created', null, 'todo');
        if (assignee) await addEvent(c, id, user.id, 'assigned', null, String(assignee));
        if (due) await addEvent(c, id, user.id, 'due', null, due);
        return { id: String(id) };
      }
      case 'task.update': {
        const patch = body.patch && typeof body.patch === 'object' ? body.patch : {};
        await updateTask(c, user, int(body.id, 'Task'), patch);
        return { ok: true };
      }
      case 'task.move': {
        const patch = { status: body.status };
        if (body.order != null) patch.order = body.order;
        await updateTask(c, user, int(body.id, 'Task'), patch);
        return { ok: true };
      }
      case 'task.remove': {
        const t = await accessibleTask(c, user, int(body.id, 'Task'));
        if (t.deleted) return { ok: true };
        await c.query('update tasks set deleted = true, updated_at = now() where id = $1', [t.id]);
        await addEvent(c, t.id, user.id, 'removed', t.status, null);
        return { ok: true };
      }
      case 'task.restore': {
        const t = await accessibleTask(c, user, int(body.id, 'Task'));
        if (!t.deleted) return { ok: true };
        await c.query('update tasks set deleted = false, updated_at = now() where id = $1', [t.id]);
        await addEvent(c, t.id, user.id, 'restored', null, t.status);
        return { ok: true };
      }
      case 'task.snooze': {
        const t = await accessibleTask(c, user, int(body.id, 'Task'));
        const until = parseDue(body.until);
        if (!until) throw new HttpError(400, 'Snooze time is required');
        await c.query(
          `insert into task_snoozes (task_id, user_id, until) values ($1,$2,$3)
           on conflict (task_id, user_id) do update set until = excluded.until`, [t.id, user.id, until]);
        return { ok: true };
      }
      case 'note.save': {
        if (!DAY.test(body.day || '')) throw new HttpError(400, 'Day is invalid');
        const text = optStr(body.text, 6000, 'Notes');
        if (!text.trim()) await c.query('delete from day_notes where user_id = $1 and day = $2', [user.id, body.day]);
        else await c.query(
          `insert into day_notes (user_id, day, text) values ($1,$2,$3)
           on conflict (user_id, day) do update set text = excluded.text, updated_at = now()`, [user.id, body.day, text]);
        return { ok: true };
      }
      default:
        throw new HttpError(400, 'Unknown action');
    }
  });
}
