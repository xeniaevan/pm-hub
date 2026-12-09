# PM Hub – User Guide (v1.3.0)

PM Hub is a shared workspace for running programmes. It covers a portfolio dashboard, personal work lists, workstreams, plans with baselines, a task board, a RAID log, financials, status reports and visual insights, and everyone works on the same live data.

## 1. Signing in and roles

Open the web address your admin gave you and sign in with your email and password. If you were given a temporary password, you'll be asked to choose your own.

Your **account role** sets the most you can do anywhere:

| Account role | Can do |
|---|---|
| Admin | Sees **every** programme. Does everything, including adding users, resetting passwords, branding and deleting programmes |
| Editor | Creates new programmes. Edits the programmes they're an Editor on |
| Viewer | Reads and comments on the programmes shared with them. Never edits, even if listed as Editor on a programme |

**You only see the programmes you've been given access to.** Each programme has its own team, managed on its **Team & access** tab. Your access to each one is either **Editor** (change anything in it) or **Viewer** (read and comment). Programmes you can only view show 👁 in the left menu and a **View only** label at the top.

## 2. Set up a programme in five minutes

1. Select **＋ New programme**, then enter a name, manager, sponsor, start and end dates, and the overall RAG.
2. Go to **Workstreams → ＋ Add workstream** for each workstream, setting its lead and RAG.
3. Add items with **＋ Add item**, or bulk-load them (see section 6).
4. When the plan is agreed, open **Plan & timeline** and select **Set baseline**, so you can track slippage from then on.
5. Optionally, set the budget currency in **Edit programme** and add budget lines under **Financials**.

## 3. Item types

| Type | Use it for | Statuses |
|---|---|---|
| Task | Planned work with a start, due date and % progress | Not started, In progress, Blocked, Done |
| Milestone | Key dates and gates (shown as ◆) | Planned, At risk, Achieved, Missed |
| Risk | Something that might happen; score impact and likelihood | Open, Mitigating, Closed |
| Issue | Something that has happened | Open, In progress, Resolved |
| Action | Follow-ups from meetings | Open, In progress, Done |
| Decision | Agreed decisions, for the record | Proposed, Agreed, Rejected |
| Dependency | A handoff. Set **Depends on workstream** to say who delivers it | Open, At risk, Met |

Click any item anywhere in the app to open it, edit it and add comments.

## 4. Portfolio and My work

- **📊 Portfolio** (the home page): one card per active programme with its plan-derived status and owner RAG, % complete, items past due, health score, next milestone, forecast finish, budget against forecast and the trend of reported RAGs. Below the cards are a **schedule against budget** bubble chart and a **milestone roadmap** for the next 120 days. Click any card, bubble or name to open that programme.
- **✅ My work:** everything whose **Owner** matches your name or email exactly, across all active programmes. It's grouped into past due, due in the next 7 days, due in 8–30 days, later, no due date, and completed in the last 14 days. Click an item to open it in its programme.

## 5. The programme tabs

- **Overview:** headline KPIs, a status bar for the whole plan, workstream cards, upcoming milestones, top risks, overdue items and recent activity.
- **Insights:** the visual leadership view (see section 7).
- **Workstreams:** one card per workstream with its RAG, lead, progress and overdue count.
- **Plan & timeline:** a Gantt-style timeline (bars for tasks, ◆ for milestones, a blue line for today) or a table. Filter by workstream, owner or status. Once a baseline is set, a thin dark line (or an outline ◆) shows each item's baseline dates, and **+Nd** shows how many days it has slipped. The table gains **Baseline due** and **Variance** columns.
  - **Set baseline / Re-baseline** freezes today's start and due dates for every task and milestone.
  - **Baseline new items** adds items that don't have a baseline yet, without changing existing ones.
  - **Clear** removes the baseline.
- **Task board:** drag a card between columns to change its status.
- **RAID log:** risks, issues, actions, decisions and dependencies, with the most severe first.
- **Financials:** budget lines, each with a workstream, category, owner, budget, forecast at completion and actual to date. The tab shows totals, variance (budget minus forecast), spend against time elapsed, a by-workstream chart (grey = budget, blue = actual, marker = forecast, red if over budget) and a forecast-by-category donut. Use **Export CSV** for finance teams.
- **Status reports:** a dated log of status reports. **＋ New status report** drafts one for you from live data:
  - **Achievements:** items closed in the last 14 days.
  - **Next steps:** items due in the next 14 days.
  - **Escalations:** severe risks and issues, blocked tasks and late milestones.
  - **Snapshot:** key metrics at the time of the report.

  Edit the draft, then publish it. Each report shows its changes since the previous report (▲▼), a **Status trend** chart across all reports and a **Print** button.
- **Team & access:** who can see this programme. Editors and admins can add people who already have an account, switch them between Editor and Viewer, or remove them. Anyone not on the list can't see the programme anywhere: not in Portfolio, My work or live updates. Admins always have access.
- **Activity:** who changed what, and when.
- **Import / export:** the upload template, bulk import and CSV export.

**Status report:** the 🖨 button prints the Overview, or saves it as a PDF.

## 6. Bulk upload with the template

1. Go to **Import / export → Download template**.
2. Fill it in using Excel. Use one row per record, and set **Type** to Workstream, Task, Milestone, Risk, Issue, Action, Decision or Dependency.
3. Use dates as YYYY-MM-DD or DD/MM/YYYY, and RAG as Green, Amber or Red. Workstreams named on a row are created automatically.
4. Save the file as **CSV UTF-8**, then choose it and select **Import**. Any skipped rows are listed with the reason.

Imports always **add** records; they never overwrite.

## 7. Insights – reading the visuals

| Visual | What it tells you |
|---|---|
| Countdown | Days to the programme end date, plus milestones still to land, open items due before the end, items past due and % complete |
| KPI cards | Plan-derived status, health score, past due, due in 7 days, milestones in 30 days, open risks and issues |
| Fused status bar | Every item as on track (green), due within 7 days (amber), past due or blocked (red) or undated (grey) |
| Workstream rings | Each workstream's red/amber/green/undated mix. A flag appears when the owner's RAG differs from what the plan shows |
| Health matrix | Five signals per workstream: on schedule, high priority on time, dates set, gates clear (milestones in the next 120 days) and updated in 14 days. 80+ is green, 60–79 amber, under 60 red |
| Health profile (radar) | The selected workstream's five signals against the programme average. Click a matrix row or bubble to switch workstream |
| Pace against pressure | Bubbles placed by % on schedule (across) and items due in 30 days (up). Top-left means busy and behind |
| Completion path | Where the plan says you should be (curve) against what is actually done (green line). The hatched gap is how far behind you are |
| Workload heatmap | Open items per workstream by week due, highlighting past-due work and pile-ups |
| Who depends on whom | Arrows from the delivering workstream to the waiting one, coloured by status. Click a row to open the dependency |
| Risk heat-map | Open risks and issues placed by impact × likelihood. Click a chip to open it |
| Burn-up and forecast | Total scope (grey) against items closed (green) over time. A dashed green line projects the last four weeks' pace to a **forecast finish date**; a dashed red line shows the pace needed to finish by the end date |
| Schedule variance | Appears once a baseline is set. Counts items and milestones that have slipped, the average slip, and the 12 biggest movements (red: more than 14 days late; amber: 1–14 days; green: earlier) |
| RAID ageing | Open risks, issues, actions and dependencies by age (0–14, 15–30, 31–60, 60+ days), plus the five oldest |
| Workload by owner | Open items per person, split into past due, due in 14 days, later and no date, to spot overloaded people |

**How status is worked out:**
- **Items:** an item is red if it is Blocked or past its due date and not closed. It is amber if it is due within 7 days, and grey if it has no date.
- **Workstreams:** a workstream is red if any High or Critical item is red, or a quarter or more of its dated items are red. It is amber if any item is red or amber.

## 8. Working together

Changes appear live for everyone who's online; you'll see "Updated by …" when a colleague saves. If two people edit the same record, the second save is stopped with a "reload" message, so nobody overwrites anyone else's work.

## 9. Admin tasks

- **Users:** go to Admin → Users to add people, set account roles, disable accounts or reset passwords. In the same form, **Programme access** lists every programme. Choose No access, Viewer or Editor for each, so you can set up a new joiner in one step.
- **New programmes:** the Editor who creates a programme is automatically on its team. Programmes created by an admin start with no team, so add people on **Team & access**.
- **Branding:** go to Admin → Settings to change the app name and accent colour.
- **Archive:** to retire a finished programme, open **Edit programme** and tick **Archived**.

## 10. Tips

- Give every task and milestone a due date. The insights rely on dates.
- Score every risk for impact and likelihood so it appears on the heat-map.
- Map handoffs as Dependency items with **Depends on workstream** set.
- Update items at least every two weeks to keep the "Updated in 14 days" signal green.
- Set owners using people's names exactly as they appear in PM Hub, so items show up in their **My work** list.
- Publish a status report every week. The trend chart and ▲▼ changes become more useful over time.
- Re-baseline only after a formal change of plan, such as a SteerCo-approved replan, so variance stays meaningful.
