# Changelog

## 1.3.0 – 30 Nov 2026
- **Per-programme access**: each programme has a team; non-admins see only programmes they're on, as Editor or Viewer (a Viewer account is always view-only)
- New **Team & access** tab (add, change, remove people; admins listed) and **Programme access** section in Admin → Users
- Access enforced on every programme, item, comment, report, budget, export and import route, in Portfolio and My work, and on live updates; hidden programmes return "not found"
- Creator of a programme joins its team as Editor; view-only programmes marked 👁
- Upgrade keeps existing access: all current non-admin users are added to all current programmes with their current role

## 1.2.0 – 30 Nov 2026
- **Portfolio dashboard** (new home page): programme cards with plan-derived status, health, forecast finish, budget vs forecast and reported-RAG trend; schedule-vs-budget bubble chart; 120-day milestone roadmap
- **My work**: everything you own across programmes, grouped by urgency
- **Baselines & schedule variance**: set / re-baseline / baseline new items / clear; baseline ghosts and slip days on the timeline; Baseline and Variance columns in the plan table; variance chart in Insights
- **Burn-up & forecast finish** in Insights, based on completion dates now recorded automatically
- **Financials** tab: budget lines (budget, forecast, actual) by workstream and category, variance, spend vs time, charts, CSV export; per-programme currency
- **Status reports** tab: auto-drafted weekly reports, history, RAG/health trend, change since last report, print
- **RAID ageing** and **workload by owner** in Insights
- Existing databases upgrade automatically (completion dates are back-filled for closed items)

## 1.1.0 – 30 Nov 2026
- New **Insights** tab (inspired by the Leadership Pulse): countdown to programme end, KPI cards, fused status bar, workstream RAG rings, five-signal health matrix with radar profile, pace-vs-pressure bubble chart, planned-vs-actual completion path, workload heatmap, "who depends on whom" dependency web and risk heat-map
- "Plan status at a glance" bar on the Overview tab
- Dependencies can name the workstream they depend on (new "Depends On Workstream" template column); existing databases upgrade automatically
- Deployment Guide and User Guide added in docs/

## 1.0.0 – 30 Nov 2026
- First release: programmes, workstreams, plan & timeline, task board, RAID log, comments, activity feed
- Multi-user sign-in with Admin / Editor / Viewer roles, live updates for everyone online, edit-conflict protection
- CSV upload template, import and export; printable status report
- Docker, Docker Compose (with automatic HTTPS), Nginx and systemd deployment files
