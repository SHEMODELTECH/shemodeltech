// src/utils/cohorts.js
// Cohort lifecycle for She Model Tech.
//
// Cohorts run in BACK-TO-BACK 8-WEEK CYCLES. While cohort N is building,
// cohort N+1 is being staffed, so nothing idles:
//
//   Week 1  N starts building
//   Week 2  N+1 projects revealed - LEAD APPLICATIONS OPEN
//   Week 3  Lead applications close; reviewers interview
//   Week 4  Leads assigned; each lead refines their project
//   Week 5  CONTRIBUTOR APPLICATIONS OPEN
//   Week 6  Leads review, approve, suggest reassignments
//   Week 7  Teams locked
//   Week 8  N completes (badges + certificates); N+1 becomes the new N
//
// Signup is never closed. People who arrive between cohorts join the
// platform fully (courses, community, profile) and go on the waitlist.

import {
  collection,
  doc,
  addDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { fitBriefRoles } from './projectTemplates';
import { deleteProjectActivity } from './activityFeed';

// ---------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------
export const COHORT_LENGTH_WEEKS = 6;
export const GRACE_PERIOD_DAYS = 7;

// Default number of projects per cohort. Deliberately UNDER-SUPPLIED:
// 6 projects x ~5 people = ~30 members. Publishing more projects than the
// cohort can staff produces half-empty teams that all stall, which is the
// worst outcome - everyone experiences failure. Fewer, fuller teams finish.
export const DEFAULT_PROJECTS_PER_COHORT = 6;

// A team is COMMUNITY-funded (free, unsponsored) unless a company sponsors
// it. Both run identically - sponsorship changes who pays a stipend, never
// how the project is run or who owns it.
export const COHORT_FUNDING = { COMMUNITY: 'community', SPONSORED: 'sponsored' };

export const COHORT_STATUS = {
  DRAFT: 'draft', // projects generated, not yet revealed
  LEAD_RECRUITMENT: 'lead_recruitment', // lead applications open
  LEAD_REVIEW: 'lead_review', // applications closed, interviewing
  TEAM_FORMATION: 'team_formation', // leads assigned, contributors applying
  BUILDING: 'building', // teams locked, cohort running
  GRACE: 'grace', // past end date, inside the grace window
  COMPLETE: 'complete',
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const addWeeks = (date, w) => new Date(date.getTime() + w * WEEK_MS);
const addDays = (date, d) => new Date(date.getTime() + d * DAY_MS);
const iso = (d) => d.toISOString().slice(0, 10);

/**
 * Build the full date schedule for a cohort from its build start date.
 * Every downstream feature (reveal, reminders, grace) reads these.
 */
export const buildSchedule = (startDate, endDate = null) => {
  const start = new Date(startDate);
  const end = endDate ? new Date(endDate) : addWeeks(start, COHORT_LENGTH_WEEKS);
  return {
    startDate: iso(start),
    endDate: iso(end),
    graceEndDate: iso(addDays(end, GRACE_PERIOD_DAYS)),
    // Staffing milestones for the NEXT cohort, relative to this one's start.
    revealDate: iso(addWeeks(start, 1)), // week 2
    leadApplyCloseDate: iso(addWeeks(start, 2)), // week 3
    leadsAssignedByDate: iso(addWeeks(start, 3)), // week 4
    teamOpenDate: iso(addWeeks(start, 4)), // week 5
    teamLockDate: iso(addWeeks(start, 6)), // week 7
  };
};

/** Next sequential cohort number. */
// Reads every cohort (a small collection) rather than "highest number, limit 1":
// that query skips cohorts saved without a number (or with it as text), so a
// new cohort could get a name that's already taken, like a second "Cohort 2".
export const getNextCohortNumber = async () => {
  const snap = await getDocs(collection(db, 'cohorts'));
  let max = 0;
  snap.docs.forEach((d) => {
    const c = d.data();
    const n = Number(c.number);
    if (Number.isFinite(n) && n > max) max = n;
    const fromName = Number((String(c.name || '').match(/cohort\s+(\d+)/i) || [])[1]);
    if (Number.isFinite(fromName) && fromName > max) max = fromName;
  });
  return max + 1;
};

/** The cohort currently building (what members see as "this cohort"). */
export const getActiveCohort = async () => {
  const snap = await getDocs(
    query(
      collection(db, 'cohorts'),
      where('status', 'in', [COHORT_STATUS.BUILDING, COHORT_STATUS.GRACE]),
      limit(1)
    )
  );
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
};

/** The cohort currently being staffed (open for lead/team applications). */
export const getFormingCohort = async () => {
  const snap = await getDocs(
    query(
      collection(db, 'cohorts'),
      where('status', 'in', [
        COHORT_STATUS.LEAD_RECRUITMENT,
        COHORT_STATUS.LEAD_REVIEW,
        COHORT_STATUS.TEAM_FORMATION,
      ]),
      limit(1)
    )
  );
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
};

export const getCohort = async (cohortId) => {
  const snap = await getDoc(doc(db, 'cohorts', cohortId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
};

/**
 * Create a cohort. Starts in DRAFT so projects can be generated and
 * reviewed before anyone sees them - never auto-publish unreviewed briefs
 * into a live cohort.
 */
export const createCohort = async ({ startDate, startTime = '09:00', endDate = null, projectCount, isPaid = false, payPerPerson = 0, sponsor = null, createdBy, creator = null, teamSize = null }) => {
  const number = await getNextCohortNumber();
  const schedule = buildSchedule(startDate, endDate);
  // Fixed start (date and time): everyone in the cohort starts and finishes together.
  const startAt = new Date(`${startDate}T${startTime || '09:00'}`).toISOString();
  const ref = await addDoc(collection(db, 'cohorts'), {
    number,
    name: `Cohort ${number}`,
    status: COHORT_STATUS.DRAFT,
    projectCount: Math.max(1, Number(projectCount) || 1),
    ...schedule,
    startAt,
    // Paid cohorts are funded by She Model Tech (Premium, sponsor, or grant funds).
    isPaid: !!isPaid,
    payPerPerson: isPaid ? Number(payPerPerson) || 0 : 0,
    // A company sponsoring this cohort follows every project's workspace.
    sponsor: sponsor || null,
    // Whoever created the cohort is included in every project workspace.
    creator: creator || null,
    teamSize: teamSize ? Number(teamSize) : null, // people per project, including the lead
    createdBy: createdBy || null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return { id: ref.id, number, ...schedule, startAt };
};

export const setCohortStatus = async (cohortId, status) =>
  updateDoc(doc(db, 'cohorts', cohortId), { status, updatedAt: serverTimestamp() });

/**
 * Edit a cohort. Changing the start date recomputes the whole schedule, and
 * pushes the new endDate onto every project in the cohort - otherwise the
 * deadline reminders and grace period would still fire on the old dates.
 */
export const updateCohort = async (cohortId, { name, startDate, startTime, endDate, projectCount, isPaid, payPerPerson, teamSize }) => {
  const updates = { updatedAt: serverTimestamp() };
  if (name) updates.name = name;
  if (projectCount) updates.projectCount = Number(projectCount);

  // Moving the cohort's dates moves every project in it (they start and finish
  // together). A project's approved extra time is kept on top of the new end.
  if (startDate || endDate) {
    const current = (await getDoc(doc(db, 'cohorts', cohortId))).data() || {};
    const start = startDate || current.startDate;
    const end = endDate || current.endDate;
    Object.assign(updates, buildSchedule(start, end));
    const time = startTime || (current.startAt ? new Date(current.startAt).toTimeString().slice(0, 5) : '09:00');
    updates.startAt = new Date(`${start}T${time}`).toISOString();
    const projects = await getCohortProjects(cohortId);
    for (const p of projects) {
      let projectEnd = updates.endDate;
      if (p.extensionDays) {
        const d = new Date(`${updates.endDate}T12:00:00`);
        d.setDate(d.getDate() + Number(p.extensionDays));
        projectEnd = d.toISOString().slice(0, 10);
      }
      // eslint-disable-next-line no-await-in-loop
      await updateDoc(doc(db, 'projects', p.id), {
        startDate: updates.startDate,
        endDate: projectEnd,
        startAt: updates.startAt,
        updatedAt: serverTimestamp(),
      });
    }
  }
  // Switching between free and paid: only before anyone has joined a project,
  // so nobody's terms change after they signed up.
  if (typeof isPaid === 'boolean') {
    const current = (await getDoc(doc(db, 'cohorts', cohortId))).data() || {};
    const pay = Number(payPerPerson) || 0;
    if (isPaid && !(pay > 0)) throw new Error('Set the pay per person for a paid cohort.');
    if (isPaid !== !!current.isPaid || (isPaid && pay !== Number(current.payPerPerson || 0))) {
      const projects = await getCohortProjects(cohortId);
      const joined = projects.some((p) => (p.members || []).length > 0);
      if (joined) throw new Error('Members have already joined projects in this cohort, so it can’t switch between free and paid.');
      updates.isPaid = isPaid;
      updates.payPerPerson = isPaid ? pay : 0;
      for (const p of projects) {
        const roles = (p.teamRoles && p.teamRoles.length ? p.teamRoles : p.proposedRoles || []).map((r) => ({
          ...r,
          count: Number(r.count) || 1,
          ...(isPaid ? { payAmount: String(pay) } : { payAmount: '' }),
        }));
        // eslint-disable-next-line no-await-in-loop
        await updateDoc(doc(db, 'projects', p.id), {
          isPaid,
          cohortPaid: isPaid,
          paidBy: isPaid ? 'She Model Tech' : null,
          payPerPerson: isPaid ? pay : 0,
          ...(p.isActive || (p.teamRoles && p.teamRoles.length)
            ? {
                teamRoles: roles,
                maxTeamSize: roles.reduce((n, r) => n + (Number(r.count) || 1), 0),
                totalBudget: isPaid ? roles.reduce((n, r) => n + (Number(r.count) || 1) * pay, 0) : 0,
              }
            : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  // People per project: applies to every project nobody has joined yet.
  if (teamSize) {
    const current = (await getDoc(doc(db, 'cohorts', cohortId))).data() || {};
    if (Number(teamSize) !== Number(current.teamSize || 0)) {
      updates.teamSize = Math.max(2, Number(teamSize));
      const projects = await getCohortProjects(cohortId);
      for (const p of projects) {
        // eslint-disable-next-line no-await-in-loop
        if (!(p.members || []).length) await setProjectTeamSize(p, updates.teamSize).catch(() => {});
      }
    }
  }

  await updateDoc(doc(db, 'cohorts', cohortId), updates);
};

/**
 * Delete a cohort and every project in it.
 *
 * A project with a lead or members is never deleted with its cohort: deleting
 * it would destroy that team's work and their route to a badge. Without
 * keepTeams the delete is refused. With keepTeams those projects are kept,
 * untouched except that they leave the cohort, and everything else goes.
 */
export const deleteCohort = async (cohortId, { keepTeams = false } = {}) => {
  const projects = await getCohortProjects(cohortId);
  const withTeams = projects.filter(hasTeam);
  if (withTeams.length && !keepTeams) {
    throw new Error(
      `${withTeams.length} project${withTeams.length === 1 ? ' has a lead or members' : 's have leads or members'}. ` +
        'Delete those individually first, or cancel the cohort instead.'
    );
  }
  for (const p of withTeams) {
    // eslint-disable-next-line no-await-in-loop
    await removeProjectFromCohort(p);
  }
  const empty = projects.filter((p) => !hasTeam(p));
  for (const p of empty) {
    // eslint-disable-next-line no-await-in-loop
    await deleteDoc(doc(db, 'projects', p.id));
    deleteProjectActivity(p.id);
  }
  await deleteDoc(doc(db, 'cohorts', cohortId));
  return { deletedProjects: empty.length, keptProjects: withTeams.length };
};

/** A lead or anyone on the team: such a project is never deleted in bulk. */
export const hasTeam = (p) => (p.members?.length || 0) > 0 || !!p.leadConfirmed;

/**
 * Take a project out of its cohort without deleting it. Only the cohort link
 * is cleared (cohortId, cohortNumber, isCohort); its team, lead, workspace and
 * any other project are not touched.
 */
export const removeProjectFromCohort = async (project) => {
  await updateDoc(doc(db, 'projects', project.id), {
    cohortId: null,
    cohortNumber: null,
    isCohort: false,
    removedFromCohort: project.cohortId || null,
    updatedAt: serverTimestamp(),
  });
};

// Project names are unique across the whole site (case and spaces ignored),
// so two cohorts never show a project with the same name.
const normTitle = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();

export const loadProjectTitles = async () => {
  const snap = await getDocs(collection(db, 'projects'));
  return snap.docs.map((d) => ({ id: d.id, title: normTitle(d.data().projectTitle || d.data().title) }));
};

export const isProjectTitleTaken = async (title, exceptId = null) => {
  const n = normTitle(title);
  if (!n) return false;
  return (await loadProjectTitles()).some((x) => x.id !== exceptId && x.title === n);
};

/** A free version of a name: "Name", else "Name (Cohort 2)", else "Name (Cohort 2, 2)". */
export const uniqueProjectTitle = (title, takenSet, cohortNumber = null) => {
  const base = String(title || '').trim();
  if (!takenSet.has(normTitle(base))) return base;
  const tag = cohortNumber ? `Cohort ${cohortNumber}` : 'new';
  let candidate = `${base} (${tag})`;
  for (let i = 2; takenSet.has(normTitle(candidate)); i += 1) candidate = `${base} (${tag}, ${i})`;
  return candidate;
};
export { normTitle as normalizeProjectTitle };

/** Edit a generated brief before it is revealed. */
// Fit a project's roles to a team size: the lead plus (size - 1) people.
export const fitRolesToTeamSize = (roles, size) => {
  const list = (Array.isArray(roles) ? roles : []).map((r) => ({ ...r, count: 0 }));
  if (!list.length) return roles || [];
  for (let i = 0; i < Math.max(1, Number(size) - 1); i += 1) list[i % list.length].count += 1;
  return list.filter((r) => r.count > 0);
};

export const setProjectTeamSize = async (project, size) => {
  const n = Math.max(2, Number(size) || 2);
  if ((project.members || []).length > 0) throw new Error('People have already joined this project, so its team size can’t change here.');
  const updates = { maxTeamSize: n, updatedAt: serverTimestamp() };
  if (project.teamRoles && project.teamRoles.length) {
    updates.teamRoles = fitRolesToTeamSize(project.teamRoles, n);
    if (project.cohortPaid || project.isPaid) {
      updates.totalBudget = updates.teamRoles.reduce((t, r) => t + (Number(r.count) || 1) * (Number(r.payAmount) || 0), 0);
    }
  }
  if (project.briefRoles && project.briefRoles.length) updates.proposedRoles = fitBriefRoles(project.briefRoles, n);
  else if (project.proposedRoles && project.proposedRoles.length) updates.proposedRoles = fitRolesToTeamSize(project.proposedRoles, n);
  await updateDoc(doc(db, 'projects', project.id), updates);
};

export const updateCohortProject = async (
  projectId,
  { projectTitle, projectDescription, industryTrack }
) => {
  const updates = { updatedAt: serverTimestamp() };
  if (projectTitle !== undefined) {
    if (!String(projectTitle).trim()) throw new Error('Give the project a name.');
    if (await isProjectTitleTaken(projectTitle, projectId)) {
      throw new Error('Another project already has this name. Choose a different one.');
    }
    updates.projectTitle = String(projectTitle).trim();
  }
  if (projectDescription !== undefined) updates.projectDescription = projectDescription;
  if (industryTrack !== undefined) updates.industryTrack = industryTrack;
  await updateDoc(doc(db, 'projects', projectId), updates);
};

/** Delete one project from a cohort. Refuses if a team is already on it. */
export const deleteCohortProject = async (project) => {
  if ((project.members?.length || 0) > 0) {
    throw new Error('This project has approved members. Removing it would destroy their work.');
  }
  await deleteDoc(doc(db, 'projects', project.id));
  deleteProjectActivity(project.id); // its Proof Wall entries too
};

/** All projects belonging to a cohort. */
export const getCohortProjects = async (cohortId) => {
  const snap = await getDocs(query(collection(db, 'projects'), where('cohortId', '==', cohortId)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};

/**
 * Completion stats - the number that actually matters. "22 of 30 completed"
 * is what you show a partner company; "400 members" is not.
 */
export const getCohortStats = async (cohortId, preloadedProjects = null) => {
  // Callers that already loaded the cohort's projects pass them in to avoid a second read.
  const projects = Array.isArray(preloadedProjects) ? preloadedProjects : await getCohortProjects(cohortId);
  const completed = projects.filter(
    (p) => p.status === 'completed' || p.status === 'awaiting_payment_confirmation'
  );
  const lapsed = projects.filter((p) => p.status === 'lapsed');
  const memberCount = projects.reduce((n, p) => n + 1 + (p.members?.length || 0), 0);
  const completedMembers = completed.reduce((n, p) => n + 1 + (p.members?.length || 0), 0);
  return {
    projects: projects.length,
    completed: completed.length,
    lapsed: lapsed.length,
    inProgress: projects.length - completed.length - lapsed.length,
    memberCount,
    completedMembers,
    completionRate: projects.length ? Math.round((completed.length / projects.length) * 100) : 0,
  };
};

/** Days remaining until a date (negative = overdue). */
export const daysUntil = (dateStr) => {
  if (!dateStr) return null;
  const target = new Date(dateStr);
  const today = new Date();
  target.setHours(0, 0, 0, 0);
  today.setHours(0, 0, 0, 0);
  return Math.round((target - today) / DAY_MS);
};
