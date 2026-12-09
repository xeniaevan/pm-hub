# PM Hub – self-hosted programme management web app

Full guides: docs/DEPLOYMENT-GUIDE.md and docs/USER-GUIDE.md.

A generic, multi-user programme management workspace you own outright. Run it on your laptop, any Linux/Windows server or a cloud VM, and connect your own domain whenever you're ready.

**Zero dependencies:** it needs only **Node.js 22.13 or newer** (24 LTS recommended). There's no `npm install`, no external database and no build step. Data is stored in a single SQLite file in `data/`.

---

## What it does

| Area | Features |
|---|---|
| Programmes | Unlimited programmes. Each has a summary, manager, sponsor, dates, an overall RAG status and an archive option |
| Workstreams | RAG, lead and commentary per workstream, with automatic progress and overdue/RAID counts |
| Portfolio | Home dashboard across all active programmes: plan-derived status, % complete, past due, health, forecast finish, budget vs forecast, reported-RAG trend, schedule-vs-budget bubbles and a 120-day milestone roadmap |
| My work | Everything you own across programmes, grouped by past due / this week / next 30 days / later |
| Insights | Leadership-style visuals: countdown, KPI cards, status bar, RAG rings, health matrix and radar, pace-vs-pressure bubbles, completion path, **burn-up with forecast finish**, **schedule variance vs baseline**, workload heatmap, dependency web, risk heat-map, **RAID ageing** and **workload by owner** |
| Baselines | Freeze planned dates; the timeline shows baseline ghosts and days slipped |
| Financials | Budget lines by workstream and category with budget, forecast and actual; variance, spend-vs-time, charts and CSV export |
| Status reports | Weekly reports drafted automatically from live data (achievements, next steps, escalations, metrics snapshot), with RAG/health trend and print |
| Plan & timeline | Tasks and milestones shown as a Gantt-style timeline (bars and ◆ milestones, with a today line) or as a table, with filters |
| Task board | Kanban columns (Not started, In progress, Blocked, Done). Drag a card to change its status |
| RAID log | Risks, Issues, Actions, Decisions and Dependencies, with impact, likelihood, mitigation and severity sorting |
| Access control | Per-programme teams: people see only the programmes they're added to, as Editor or Viewer. Admins see everything. Managed on each programme's **Team & access** tab or per user in Admin → Users. Enforced on every API call and on live updates |
| Collaboration | Multiple users with **Admin / Editor / Viewer** roles. Changes appear **live** for everyone online, items have comment threads, there's an activity feed, and edit conflicts are detected |
| Data | Downloadable **upload template** (CSV/Excel), bulk import, CSV export and a printable status report |
| Branding | Change the app name and accent colour in Admin → Settings |

---

## 1. Run it on your own computer (2 minutes)

1. Install Node.js 22.13+ from https://nodejs.org (choose the LTS version).
2. Unzip this folder.
3. Start the app:
   - **Windows:** double-click `start-windows.bat`
   - **Mac/Linux:** run `./start.sh` (or `node server.js`)
4. Open **http://localhost:3000**. On first launch you create the **admin account**.
5. Create a programme, go to **Import / export → Download template**, fill it in and upload it.

To let colleagues on the same network use it, share `http://<your-computer-ip>:3000`.

---

## 2. Host it on a server

> This is a **web application with a server and database**. Static-only hosting (GitHub Pages, S3 website, Netlify static) can't run it. Use any host that can run Node.js or Docker and that has persistent disk storage.

### Option A – Docker (recommended, works on any VPS or cloud VM)
```bash
# on the server (Ubuntu example)
sudo apt install -y docker.io docker-compose-v2
# copy/unzip this folder to the server, then inside it:
docker compose up -d
```
The app is now at `http://<server-ip>:3000`. Data is kept in the `pmhub-data` Docker volume.

### Option B – Plain Node.js + systemd (no Docker)
```bash
sudo apt install -y nodejs   # make sure the version is >= 22.13 (use NodeSource if needed)
sudo useradd -r -s /usr/sbin/nologin pmhub
sudo mkdir -p /opt/pm-hub /var/lib/pmhub && sudo cp -r . /opt/pm-hub
sudo chown -R pmhub:pmhub /opt/pm-hub /var/lib/pmhub
sudo cp deploy/pmhub.service /etc/systemd/system/
sudo systemctl enable --now pmhub
```

### Option C – Managed platforms
Azure App Service (Linux, Node 24), AWS Elastic Beanstalk / Lightsail, DigitalOcean App Platform, Render, Railway and Fly.io all work. Set the start command to `node server.js` and **attach a persistent disk/volume**, then set `DATA_DIR` to that mount path so data survives restarts and redeploys.

On every platform, set `TRUST_PROXY=true` when the app sits behind a proxy or load balancer.

---

## 3. Connect your purchased domain (and HTTPS)

1. **DNS:** at your domain registrar (GoDaddy, Namecheap, Cloudflare and so on), add an **A record**, e.g. `pm` → *your server's public IP*. On a managed platform, add a **CNAME** to the hostname they give you instead.
2. **HTTPS**, choosing one of the following:
   - **Easiest (Docker):** edit `deploy/Caddyfile`, replace `pm.example.com` with your domain, then run:
     `docker compose -f deploy/docker-compose.https.yml up -d`
     Caddy obtains and renews a free Let's Encrypt certificate automatically.
   - **Nginx:** use `deploy/nginx.conf`, then `sudo certbot --nginx -d your.domain.com`.
   - **Managed platform:** add the custom domain in its dashboard. It issues the certificate for you.
3. Open ports **80 and 443** in the server firewall / cloud security group.

Secure cookies switch on automatically when the site is served over HTTPS.

---

## 4. Releasing new versions (you own the source)

Recommended workflow:
```bash
git init && git add . && git commit -m "PM Hub 1.0.0"
# push to your private GitHub / Azure DevOps / GitLab repo
```
To deploy an update: pull the new code on the server, then run `docker compose up -d --build` (Docker) or `sudo systemctl restart pmhub` (Node). Your data lives outside the code in `DATA_DIR` or the Docker volume, so it's never overwritten.

Database changes are handled by **migrations** in `lib/db.js`. To add fields later, append a new SQL step to the `MIGRATIONS` array (never edit old ones). Existing installations upgrade automatically on start. Bump `version` in `package.json` and note it in `CHANGELOG.md`.

---

## 5. Backups and recovery

- **Back up:** `node scripts/backup.js /path/to/backups` writes a safe point-in-time copy while the app runs. Schedule it daily with cron or Task Scheduler. With Docker, use `docker compose exec pmhub node scripts/backup.js /data/backups`.
- **Per-programme export:** use Import / export → Export CSV.
- **Locked out?** Run `node scripts/reset-password.js you@company.com "NewPassword123" --admin`.

---

## 6. The upload template

`templates/pm-hub-import-template.csv` (also downloadable inside the app) has one row per record:

| Column | Notes |
|---|---|
| Type | Workstream, Task, Milestone, Risk, Issue, Action, Decision or Dependency |
| Workstream | Name of the workstream. It's created automatically if it doesn't exist |
| Title | Required |
| Description, Owner, Status, Priority | Free text. Status values are shown in the app per type |
| RAG | Green, Amber or Red |
| Start Date, Due Date | YYYY-MM-DD or DD/MM/YYYY (Excel dates are also accepted) |
| Progress % | 0–100 (tasks) |
| Impact, Likelihood | Low, Medium or High (RAID) |
| Notes / Mitigation | Free text |

Rows whose Type starts with `#` are ignored. Imports **add** records; they never overwrite. An exported CSV can be re-imported into another programme or server.

---

## 7. Project structure (for developers)

```
server.js            HTTP server, REST API, live updates (SSE), static files
lib/db.js            SQLite connection + schema migrations
lib/auth.js          Password hashing (scrypt), sessions, login throttling
lib/csv.js           CSV import/export
public/              Front-end: index.html, app.css, app.js, insights.js (charts; plain JS, no build)
docs/                Deployment Guide and User Guide
templates/           Upload template
scripts/             backup.js, reset-password.js
deploy/              Caddy (auto-HTTPS), Nginx, systemd, Docker Compose for production
Dockerfile, docker-compose.yml
```
Main API routes: `/api/programmes/:id/members`, `/api/programmes/:id/members/:userId`, `/api/users/:id/access`, `/api/portfolio`, `/api/my-work`, `/api/programmes/:id/baseline`, `/api/programmes/:id/reports`, `/api/reports/:id`, `/api/programmes/:id/budget`, `/api/budget/:id`, `/api/programmes/:id/budget.csv`, `/api/programmes`, `/api/programmes/:id`, `/api/programmes/:id/workstreams`, `/api/programmes/:id/items`, `/api/items/:id`, `/api/items/:id/comments`, `/api/programmes/:id/import`, `/api/programmes/:id/export.csv`, `/api/users`, `/api/events`, `/api/health`.

### Security built in
Passwords are hashed with scrypt. Sessions use HttpOnly SameSite cookies, and the cookie is marked Secure automatically on HTTPS. State-changing requests are protected against CSRF, logins are throttled after repeated failures, and a strict Content-Security-Policy is applied. Edits use optimistic locking so two people can't silently overwrite each other, the last admin can't be removed, and CSV exports are protected against formula injection. Before you go live on the internet, always serve the app over HTTPS.

### Possible next steps
Single sign-on (Microsoft Entra ID / OIDC), email notifications, file attachments and PostgreSQL for very large teams.
