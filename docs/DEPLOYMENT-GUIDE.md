# PM Hub – Deployment Guide (v1.3.0)

This guide explains how to run PM Hub, put it on a server and connect your own domain. Allow about 30 minutes for a first server install.

## 1. What you need

| Item | Detail |
|---|---|
| Runtime | Node.js 22.13 or newer (24 LTS recommended), **or** Docker |
| Server | Any Linux/Windows machine or cloud VM with 1 vCPU, 1 GB RAM and persistent disk. Azure, AWS, DigitalOcean and similar all work |
| Network | Ports 80 and 443 open for a public site (3000 for a quick test) |
| Domain (optional) | Any purchased domain or sub-domain, e.g. pm.yourcompany.com |

PM Hub has no other dependencies. There's no `npm install`, no external database and no build step. All data lives in one SQLite file in the data folder.

> PM Hub is a web application with a server and database. Static-only hosting (GitHub Pages, SharePoint pages, S3 static websites) can't run it.

## 2. Try it on your computer

1. Install Node.js LTS from nodejs.org.
2. Unzip `pm-hub-v1.3.0.zip`.
3. Start it: double-click `start-windows.bat` on Windows, or run `./start.sh` on Mac/Linux.
4. Open http://localhost:3000 and create the first **admin** account.

## 3. Put it on a server

### Option A – Docker (recommended)
```bash
sudo apt install -y docker.io docker-compose-v2
# copy the unzipped pm-hub folder to the server, then inside it:
docker compose up -d
```
The app is then at `http://<server-ip>:3000`. Data is kept in the `pmhub-data` volume.

### Option B – Node.js with systemd
```bash
sudo useradd -r -s /usr/sbin/nologin pmhub
sudo mkdir -p /opt/pm-hub /var/lib/pmhub && sudo cp -r . /opt/pm-hub
sudo chown -R pmhub:pmhub /opt/pm-hub /var/lib/pmhub
sudo cp deploy/pmhub.service /etc/systemd/system/
sudo systemctl enable --now pmhub
```

### Option C – Managed platform
Azure App Service (Linux), AWS Lightsail/Elastic Beanstalk, Render, Railway and Fly.io all work:
- Set the start command to `node server.js`.
- Attach a **persistent disk** and set `DATA_DIR` to its path.
- Set `TRUST_PROXY=true`.

## 4. Connect your domain and switch on HTTPS

1. **DNS:** at your registrar, add an **A record** (e.g. `pm`) pointing to the server's public IP. On a managed platform, use the **CNAME** it gives you instead.
2. **HTTPS (Docker, easiest):** edit `deploy/Caddyfile`, replace `pm.example.com` with your domain, then run:
   `docker compose -f deploy/docker-compose.https.yml up -d`
   A free certificate is issued and renewed automatically.
3. **HTTPS (Nginx):** copy `deploy/nginx.conf`, set your domain, then run `sudo certbot --nginx -d your.domain`.
4. **Managed platform:** add the custom domain in its dashboard. The certificate is issued for you.

Always serve the app over HTTPS before inviting users from the internet. Secure cookies switch on automatically.

## 5. Settings

Copy `.env.example` to `.env` to change any of these settings:

| Setting | Default | Purpose |
|---|---|---|
| PORT | 3000 | Port the app listens on |
| DATA_DIR | ./data | Where the database is stored. Back this up |
| TRUST_PROXY | false | Set to true behind Nginx, Caddy or a load balancer |
| SESSION_DAYS | 14 | How long users stay signed in |

## 6. Updates, backups and recovery

- **Release a new version:** keep the source in a private Git repository. On the server, replace the code (keep the data folder), then run `docker compose up -d --build` or `sudo systemctl restart pmhub`. Database changes apply automatically on start; for example, v1.3.0 adds per-programme access. When you upgrade, every existing non-admin user is given access to every existing programme with their current role, so nobody loses access. Then tighten access on each programme's **Team & access** tab. Back up first, as there is no automatic downgrade.
- **Back up daily:** `node scripts/backup.js /path/to/backups`. With Docker, run `docker compose exec pmhub node scripts/backup.js /data/backups`.
- **Restore:** stop the app, copy a backup file to `DATA_DIR/pmhub.sqlite`, then start the app again.
- **Admin locked out:** `node scripts/reset-password.js you@company.com "NewPassword123" --admin`

## 7. Go-live checklist

- [ ] Served over HTTPS on your domain
- [ ] `TRUST_PROXY=true` set behind a proxy
- [ ] Daily backup scheduled and a restore tested
- [ ] Admin account created; users invited with the right roles
- [ ] Hosting approved by your IT/InfoSec team for the data you will store
