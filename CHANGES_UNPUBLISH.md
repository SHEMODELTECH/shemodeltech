# Unpublish instead of delete

Deploy: unzip over your repo (`unzip -o unpublish-projects.zip`), commit, push.
Then publish the database rules: `firebase deploy --only firestore:rules`
(the app code works without it, but the rules are what stop leads and members
working around it).

## How it works
- Admins and editors now see **Unpublish** (not Delete) on Admin > Projects > Active,
  and in **Staff controls > Visibility** on any project page.
- Unpublishing only sets `unpublished: true`. Team, lead, applicants, workspace forum,
  private links, badges and Proof Wall entries are all kept.
- While unpublished the project disappears for members: projects board, dashboard,
  My Workspaces, lead dashboard, account page, profiles, Proof Wall, matches,
  featured strip, share links/sitemap, and reminder/digest emails. Its page and
  workspace say "This project is no longer available". The team gets an in-app
  notice (no email) when it goes away.
- New tab **Admin > Projects > Unpublished** lists them, with **Republish**.
  Republishing brings it back everywhere and sends the lead, team, observers and
  anyone with a waiting/approved application a bell notification, a phone push
  and an email (through the app's existing email sender).
- Approving a lead's deletion request now unpublishes instead of deleting.
- Permanent delete still exists for admins only, only on already-unpublished
  projects, and you must type DELETE.

## Files
- `src/utils/projectPublishing.js` (new): unpublish/republish + notifications.
- `src/Pages/admin/AdminPanel.jsx`: Unpublish button, Unpublished tab, Republish,
  admin-only "Delete forever", deletion requests now unpublish.
- `src/components/admin/StaffProjectControls.jsx`: Visibility box + "Unpublished" banner with Republish.
- `src/Pages/projects/ProjectDetail.jsx`: "no longer available" page for non-staff.
- `src/Pages/projects/ProjectWorkspace.jsx`: workspace closed to the team while unpublished (staff still open it).
- `src/Pages/projects/ProjectsListing.jsx`, `src/Pages/user/dashboard.jsx`, `src/Pages/ProjectVault.jsx`,
  `src/Pages/projects/ProjectOwnerDashboard.jsx`, `src/Pages/Account.jsx`, `src/Pages/user/UserProfile.jsx`,
  `src/Pages/ProofWall.jsx`, `src/Pages/Events.jsx`, `src/components/PriorityBanners.jsx`,
  `src/components/admin/AnnouncementsAdmin.jsx`, `src/utils/matchProjects.js`: hide unpublished projects.
- `src/utils/activityFeed.js`: hides Proof Wall entries of unpublished projects (never deletes them).
- `api/public-request.js`: no share preview, sitemap entry or public listing for unpublished projects.
- `api/cron/project-reminders.js`, `api/email/send-daily-digest.js`, `api/email/send-weekly-digest.js`:
  skip unpublished projects (no reminders, no lead-health changes, not in digests).
- `firestore.rules`: only staff can change unpublish fields; no new applications or
  forum posts (except staff) while unpublished; deleting a project is admin-only
  (leads could delete their own before).
- `tests/firestore-rules/rules.test.mjs`: 12 new rule tests (all 220 pass).
