# Daily task report

Kanban board for daily work reporting. Projects, drag-and-drop cards, due dates with reminders,
a full history of every change, a daily report per person, shared projects, task assignment and
one super admin who creates the accounts.

**Stack:** plain HTML/CSS/JS frontend (`public/`), Vercel serverless functions (`api/`), Neon Postgres (free tier).
No framework and no build step beyond creating the database tables.

## How access works

- The **super admin** is created on the first deploy from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. There is exactly one (enforced by the database).
- The super admin adds users on the **Users** page (name, email, temporary password). There is no public sign-up.
  Users must choose their own password at first sign-in. The super admin can reset passwords and disable or re-enable accounts.
- Projects are **private to their owner** by default. The owner can share a project with other people from "Edit and share project".
  People in a shared project can add and move tasks, and tasks in it can be **assigned** to the owner or any member.
- The super admin can see every project, task, history entry and daily report, and can open any person's report.
- Every history entry records who made the change. Removing a task only hides it, so history is never lost.
- Reminders show in the app while it is open. They go to the person a task is assigned to (or to its creator if unassigned).

## Deploy to Vercel (free)

1. **Put the code on GitHub.** Create a new repository and push this folder to it.
2. **Import it in Vercel.** Vercel dashboard, Add New, Project, pick the repository. Leave the framework as "Other".
   (`vercel.json` already sets the build command and the `public` output folder.) Do not deploy yet.
3. **Add the free database.** In the new project open **Storage**, choose **Neon** (Postgres) from the Marketplace, create the
   database on the free plan and connect it to this project for all environments. Vercel adds `DATABASE_URL` and related variables for you.
4. **Add environment variables** (Settings, Environment Variables):

   | Name | Value |
   | --- | --- |
   | `AUTH_SECRET` | a long random string, for example the output of `openssl rand -base64 32` |
   | `ADMIN_EMAIL` | your login email for the super admin |
   | `ADMIN_PASSWORD` | at least 10 characters (you can change it after signing in) |
   | `ADMIN_NAME` | your name (optional) |

5. **Deploy.** The build runs `npm run build`, which creates the tables and the super admin. It is safe to run on every deploy.
6. Open the site, sign in as the super admin, go to **Users** and create accounts for your team.
   Send each person their email and temporary password privately.

After the first deploy you can remove `ADMIN_PASSWORD` from the environment variables. It is only used while no super admin exists.

### Using the Vercel CLI instead

```bash
npm i -g vercel
vercel link
vercel env pull .env.local     # after adding Neon in the dashboard
vercel --prod
```

## Run it locally

```bash
npm install
cp .env.example .env           # fill in DATABASE_URL (a free Neon database works), AUTH_SECRET, ADMIN_*
npm run db:setup               # creates the tables and the super admin
npm run dev                    # http://localhost:3000
```

## Tests

`npm test` starts a throw-away Postgres and runs the API checks (login, sharing, assignment, permissions, history, lockout).
It needs the embedded Postgres binaries and a non-root user:

```bash
npm install --no-save embedded-postgres
npm test
```

## Operations

- **Super admin forgot their password:** `DATABASE_URL=... NEW_PASSWORD='a long new password' node scripts/reset-admin-password.mjs`
- **Change the schema later:** add statements to `schema.sql` using `create ... if not exists` or `alter table ... add column if not exists`, then redeploy.
- **Backups:** Neon keeps point-in-time history on the free plan for a short window. For long-term safety, use the app's CSV export on the History page or `pg_dump`.

## Security notes

- Passwords are hashed with bcrypt. Sessions are signed cookies (`HttpOnly`, `SameSite=Lax`, `Secure` on Vercel) and are checked against the database on every request,
  so disabling a user or resetting a password signs them out immediately.
- After 8 failed sign-ins for an email within 15 minutes, further attempts are blocked for the rest of that window.
- State-changing requests must be JSON and come from the same origin.
- All access checks happen on the server. The browser only receives the projects and tasks the person is allowed to see.


              
