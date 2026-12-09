// src/utils/projectPublishing.js
//
// Unpublish / republish a project (admins and editors), instead of deleting it.
//
// Unpublishing only sets `unpublished: true` on the project. Nothing else is
// touched: the team (members, lead, observers), applications in
// project_applications, the workspace forum, private links, badges and the
// Proof Wall entries all stay exactly as they were. While a project is
// unpublished it is hidden from members everywhere (projects board, dashboard,
// My Workspaces, profiles, share links) and its page says it is no longer
// available. Staff still see it, in Admin > Projects > Unpublished.
//
// Republishing sets `unpublished: false`, so it shows up again in everyone's
// workspace, and tells the team and anyone still waiting on an application
// (in-app bell + phone push + email).

import { arrayUnion, collection, doc, getDocs, limit, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { db } from '../firebase/config';
import { notifyMembers } from './staffAlerts';

export const isUnpublished = (p) => !!p && p.unpublished === true;

// Drop unpublished projects from a list (for anything members see).
export const onlyPublished = (list) => (list || []).filter((p) => !isUnpublished(p));

const titleOf = (p) => p.projectTitle || p.title || 'A project';

// Everyone connected to the project: lead, members, observers, and people whose
// application is still waiting. Members can be stored as a uid or an email.
const peopleFor = async (project, { includeApplicants = true } = {}) => {
  const uids = new Set();
  const emails = new Set();
  const add = (v) => {
    if (!v || v === 'system') return;
    const s = String(v);
    if (s.includes('@')) emails.add(s.toLowerCase());
    else uids.add(s);
  };
  add(project.submitterId);
  (project.members || []).forEach(add);
  (project.observers || []).forEach(add);

  if (includeApplicants) {
    try {
      const snap = await getDocs(query(collection(db, 'project_applications'), where('projectId', '==', project.id)));
      snap.docs.forEach((d) => {
        const a = d.data();
        if (['submitted', 'pending', 'approved'].includes(a.status)) add(a.applicantUid || a.applicantId || a.applicantEmail);
      });
    } catch (_) {
      /* best effort */
    }
  }

  // Turn stored emails into accounts.
  for (const e of emails) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const s = await getDocs(query(collection(db, 'users'), where('email', '==', e), limit(1)));
      if (!s.empty) uids.add(s.docs[0].id);
    } catch (_) {
      /* skip */
    }
  }
  return [...uids];
};

/**
 * Hide a project from members. Keeps every applicant and all team data.
 * @param {object} project  the project (needs id)
 * @param {object} staff    { uid, email }
 * @param {object} [opts]   { reason, notifyTeam = true }
 */
export const unpublishProject = async (project, staff, { reason = '', notifyTeam = true } = {}) => {
  const at = new Date();
  await updateDoc(doc(db, 'projects', project.id), {
    unpublished: true,
    unpublishedAt: serverTimestamp(),
    unpublishedBy: staff?.email || staff?.uid || 'staff',
    unpublishReason: reason || null,
    publishHistory: arrayUnion({ action: 'unpublished', at, by: staff?.email || staff?.uid || 'staff', reason: reason || '' }),
  });
  if (notifyTeam) {
    const uids = (await peopleFor(project, { includeApplicants: true })).filter((u) => u !== staff?.uid);
    // In-app only: no email when it goes away, so people aren't alarmed by mail.
    await notifyMembers(
      uids.map((uid) => ({ uid, sendEmail: false })),
      {
        type: 'project_unpublished',
        title: `"${titleOf(project)}" is no longer available`,
        body: 'She Model Tech has taken this project down for now. Your place on the team and your application are kept, and we will let you know if it comes back.',
        link: '/my-workspaces',
      }
    ).catch(() => {});
  }
};

/**
 * Make an unpublished project visible again and tell the team and applicants
 * (bell + push + email).
 * @returns {Promise<number>} how many people were told
 */
export const republishProject = async (project, staff, { notifyTeam = true, sendEmail = true } = {}) => {
  const at = new Date();
  await updateDoc(doc(db, 'projects', project.id), {
    unpublished: false,
    republishedAt: serverTimestamp(),
    republishedBy: staff?.email || staff?.uid || 'staff',
    publishHistory: arrayUnion({ action: 'republished', at, by: staff?.email || staff?.uid || 'staff' }),
  });
  if (!notifyTeam) return 0;
  const uids = (await peopleFor(project, { includeApplicants: true })).filter((u) => u !== staff?.uid);
  return notifyMembers(
    uids.map((uid) => ({ uid, sendEmail })),
    {
      type: 'project_republished',
      title: `"${titleOf(project)}" is available again`,
      body: 'This project is back on She Model Tech and is in your workspace again. Your team and applications are just as you left them.',
      link: `/projects/${project.id}`,
      ctaLabel: 'Open the project',
    }
  ).catch(() => 0);
};
