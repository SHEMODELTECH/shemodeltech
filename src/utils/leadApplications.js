// src/utils/leadApplications.js
//
// Applying to LEAD a cohort project.
//
// WHY THIS REPLACES THE OLD FLOW
// Previously the first person to click "Apply to Lead" instantly became the
// owner. On an open board that was fine. In a cohort it is not: one flaky
// lead sinks a whole team's eight weeks, and there was no way to choose
// between two good candidates. Leads are now SELECTED after an interview.
//
// RANKED CHOICES
// An applicant ranks up to 3 projects. With ~6 projects and many applicants,
// most people will not get their first choice, and a strong candidate who
// loses one project should be offered another rather than nothing. Ranking
// makes that automatic instead of a manual scramble.
//
// SCHEDULING
// Interviews happen on Google Meet. We store the link and time rather than
// building video or a calendar OAuth integration, at ~6 interviews per
// 8-week cycle, that is not worth the consent-screen friction.

import { collection, doc, addDoc, getDoc, getDocs, updateDoc, query, where, orderBy, serverTimestamp, arrayUnion } from 'firebase/firestore';
import { db } from '../firebase/config';
import { authFetch } from './authFetch';
import { alertStaff } from './staffAlerts';
import { logActivity as logProof } from './activityFeed';

// Text for the HTML parts of an email (heading, body).
const esc = (t) =>
  String(t || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const LEAD_APP_STATUS = {
  SUBMITTED: 'submitted',
  INTERVIEW_SCHEDULED: 'interview_scheduled',
  ASSIGNED: 'assigned', // got a project to lead
  OFFERED_ROLE: 'offered_role', // not leading, but invited as a contributor
  REJECTED: 'rejected',
  WITHDRAWN: 'withdrawn',
};

export const MAX_RANKED_CHOICES = 3;

// Lead applications run on a rolling basis: every open She Model Tech project
// that needs a lead can be applied for at any time. (Stored with this pool id
// in the existing cohortId field, so older records keep working.)
export const ROLLING_POOL = 'rolling';

// Statuses that mean an application is still being decided.
export const LIVE_STATUSES = ['submitted', 'interview_scheduled'];

// ---------------------------------------------------------------------
// Applicant side
// ---------------------------------------------------------------------

/**
 * Apply to lead, ranking up to 3 projects in preference order.
 * One live application per person per cohort.
 */
export const applyToLead = async ({
  cohortId,
  applicant,
  rankedProjectIds,
  pitch,
  experience,
  availabilityHours,
}) => {
  if (!rankedProjectIds?.length) {
    throw new Error('Choose at least one project you would like to lead.');
  }
  if (rankedProjectIds.length > MAX_RANKED_CHOICES) {
    throw new Error(`You can rank up to ${MAX_RANKED_CHOICES} projects.`);
  }
  if (!pitch || pitch.trim().length < 40) {
    throw new Error(
      'Tell us a little more about why you want to lead, a couple of sentences at least.'
    );
  }

  const existing = await getDocs(
    query(
      collection(db, 'lead_applications'),
      where('cohortId', '==', cohortId),
      where('applicantUid', '==', applicant.uid)
    )
  );
  const live = existing.docs.find((d) => LIVE_STATUSES.includes(d.data().status));
  if (live) {
    throw new Error('You already have a lead application waiting for a decision. You can apply again once it is decided.');
  }

  const ref = await addDoc(collection(db, 'lead_applications'), {
    cohortId,
    applicantUid: applicant.uid,
    applicantEmail: applicant.email,
    applicantName: applicant.displayName || applicant.email,
    applicantPhoto: applicant.photoURL || null,
    rankedProjectIds,
    pitch: pitch.trim(),
    experience: (experience || '').trim() || null,
    availabilityHours: availabilityHours || null,
    status: LEAD_APP_STATUS.SUBMITTED,
    // Reviewer fields, filled in later.
    interviewScheduledAt: null,
    meetLink: null,
    reviewerNotes: null,
    decidedBy: null,
    decidedAt: null,
    assignedProjectId: null,
    createdAt: serverTimestamp(),
  });
  alertStaff({
    type: 'lead_application_submitted',
    title: 'New project lead application',
    body: `${applicant.displayName || applicant.email} applied to lead a project.`,
    link: '/admin/projects?view=applications',
    roles: ['admin', 'editor'],
  });
  return ref.id;
};

/** Applicant withdraws. The only self-service change they can make. */
export const withdrawApplication = async (appId) =>
  updateDoc(doc(db, 'lead_applications', appId), {
    status: LEAD_APP_STATUS.WITHDRAWN,
    withdrawnAt: serverTimestamp(),
  });

/** This person's application for a cohort, if any. */
export const getMyApplication = async (cohortId, uid) => {
  const snap = await getDocs(
    query(
      collection(db, 'lead_applications'),
      where('cohortId', '==', cohortId),
      where('applicantUid', '==', uid)
    )
  );
  if (snap.empty) return null;
  const live = snap.docs.find((d) => LIVE_STATUSES.includes(d.data().status));
  return live ? { id: live.id, ...live.data() } : null;
};

// ---------------------------------------------------------------------
// Reviewer side (admin + editor)
// ---------------------------------------------------------------------

/** The review queue for a cohort. One indexed query, no N+1. */
export const getApplicationsForCohort = async (cohortId) => {
  const snap = await getDocs(
    query(
      collection(db, 'lead_applications'),
      where('cohortId', '==', cohortId),
      orderBy('createdAt', 'asc')
    )
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};

/**
 * Group applications by project, so a reviewer sees "4 people want to lead
 * Project A, nobody wants Project D", which is the view that actually
 * drives decisions.
 */
export const groupByProject = (applications, projects, { includeDecided = false } = {}) => {
  const map = new Map(projects.map((p) => [p.id, { project: p, applicants: [] }]));
  for (const app of applications) {
    if (app.status === LEAD_APP_STATUS.WITHDRAWN) continue;
    if (!includeDecided && app.status === LEAD_APP_STATUS.REJECTED) continue;
    (app.rankedProjectIds || []).forEach((pid, rank) => {
      const entry = map.get(pid);
      if (entry) entry.applicants.push({ ...app, rank: rank + 1 });
    });
  }
  // Within a project, first choices before second, then earliest applied.
  for (const entry of map.values()) {
    entry.applicants.sort(
      (a, b) => a.rank - b.rank || (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0)
    );
  }
  return [...map.values()];
};

/** Record a scheduled Google Meet interview and notify the applicant. */
export const scheduleInterview = async ({ appId, scheduledAt, meetLink, reviewer }) => {
  await updateDoc(doc(db, 'lead_applications', appId), {
    status: LEAD_APP_STATUS.INTERVIEW_SCHEDULED,
    interviewScheduledAt: scheduledAt,
    meetLink: meetLink || null,
    scheduledBy: reviewer?.email || null,
    updatedAt: serverTimestamp(),
  });

  const snap = await getDoc(doc(db, 'lead_applications', appId));
  const app = snap.data();
  await notify(
    app.applicantUid,
    {
      type: 'lead_interview_scheduled',
      title: 'Your lead interview is scheduled',
      body: `We'd love to talk about you leading a project. ${
        scheduledAt ? `Scheduled for ${new Date(scheduledAt).toLocaleString()}.` : ''
      }`,
      link: meetLink || '/apply-to-lead',
    },
    app.applicantEmail
  );
};

/** Save private notes during or after the interview. Reviewer-only. */
export const saveReviewerNotes = async (appId, notes, reviewer) =>
  updateDoc(doc(db, 'lead_applications', appId), {
    reviewerNotes: notes,
    notesBy: reviewer?.email || null,
    updatedAt: serverTimestamp(),
  });

/**
 * Assign this applicant as lead of a project.
 * Only admin/editor can do this, firestore.rules enforces it, because
 * `submitterId` on a project is reviewer-writable only.
 */
export const assignAsLead = async ({ appId, projectId, applicant, reviewer }) => {
  const projectRef = doc(db, 'projects', projectId);
  const projectSnap = await getDoc(projectRef);
  if (!projectSnap.exists()) throw new Error('Project not found.');
  const project = projectSnap.data();

  if (project.leadConfirmed) {
    throw new Error('That project already has a confirmed lead.');
  }

  await updateDoc(projectRef, {
    submitterId: applicant.applicantUid,
    submitterEmail: applicant.applicantEmail,
    submitterName: applicant.applicantName,
    leadConfirmed: true,
    leadAssignedBy: reviewer?.email || null,
    leadAssignedAt: serverTimestamp(),
    // A new lead refines the brief and opens roles. A project whose lead was
    // replaced mid-build keeps running ('active').
    status: project.status === 'active' ? 'active' : 'setup',
    isActive: true,
    leadHealth: 'ok',
    missedCheckins: 0,
    lastCheckinAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await updateDoc(doc(db, 'lead_applications', appId), {
    status: LEAD_APP_STATUS.ASSIGNED,
    assignedProjectId: projectId,
    decidedBy: reviewer?.email || null,
    decidedAt: serverTimestamp(),
  });

  const title = project.projectTitle || project.title || 'your project';

  // Proof Wall: "<name> stepped up to lead <project>" (non-blocking).
  logProof({
    type: 'lead',
    actorId: applicant.applicantUid || null,
    actorName: applicant.applicantName || 'A member',
    projectId,
    projectTitle: project.projectTitle || project.title || null,
  });

  const startsOn = project.startDate
    ? ` It starts on ${new Date(project.startDate).toLocaleDateString()}, so you have time to get it ready.`
    : '';
  await notify(
    applicant.applicantUid,
    {
      type: 'lead_assigned',
      projectId,
      forOwner: true,
      title: `Your application to lead "${title}" was approved`,
      body:
        `You're now the lead. You can edit the project details, adjust the team roles and size, and open it for applications.${startsOn}`,
      link: `/projects/${projectId}/setup`,
    },
    applicant.applicantEmail
  );
};

/**
 * Not selected to lead, but invited to join as a contributor instead.
 *
 * This matters: someone confident enough to apply to lead is exactly who you
 * want on a team. Losing them to a bare rejection is the most expensive
 * mistake in the whole selection process, so this is one click, not a
 * manual message.
 */
export const rejectAsLeadInviteAsContributor = async ({
  appId,
  applicant,
  suggestedProjectId,
  suggestedRole,
  message,
  reviewer,
}) => {
  await updateDoc(doc(db, 'lead_applications', appId), {
    status: LEAD_APP_STATUS.OFFERED_ROLE,
    suggestedProjectId: suggestedProjectId || null,
    suggestedRole: suggestedRole || null,
    decisionMessage: message || null,
    decidedBy: reviewer?.email || null,
    decidedAt: serverTimestamp(),
  });

  let projectTitle = 'a project on She Model Tech';
  if (suggestedProjectId) {
    try {
      const ps = await getDoc(doc(db, 'projects', suggestedProjectId));
      if (ps.exists()) projectTitle = ps.data().projectTitle || ps.data().title;
    } catch (_) {
      /* fall back to generic wording */
    }
  }

  await notify(
    applicant.applicantUid,
    {
      type: 'lead_role_offered',
      title: 'We\u2019d like you on a project team',
      body:
        message ||
        `We had more strong lead applicants than projects. We'd love you on ${projectTitle}${
          suggestedRole ? ` as ${suggestedRole}` : ''
        }.`,
      link: suggestedProjectId ? `/projects/${suggestedProjectId}` : '/projects',
      ...(suggestedProjectId ? { projectId: suggestedProjectId } : {}),
    },
    applicant.applicantEmail
  );
};

/** Straight rejection, with a reason. Used sparingly. */
export const rejectApplication = async ({ appId, applicant, reason, reviewer }) => {
  await updateDoc(doc(db, 'lead_applications', appId), {
    status: LEAD_APP_STATUS.REJECTED,
    decisionMessage: reason || null,
    decidedBy: reviewer?.email || null,
    decidedAt: serverTimestamp(),
  });
  await notify(
    applicant.applicantUid,
    {
      type: 'lead_not_selected',
      title: 'Update on your lead application',
      body:
        reason ||
        'You weren\u2019t selected to lead this time, but you can apply to lead another project any time.',
      link: '/projects',
    },
    applicant.applicantEmail
  );
};

/**
 * After leads are assigned, find applicants who ranked a still-unled project
 * second or third, so a strong candidate who lost their first choice gets
 * offered another rather than nothing.
 */
export const getFallbackCandidates = (applications, unassignedProjectId) =>
  applications
    .filter(
      (a) =>
        a.status === LEAD_APP_STATUS.SUBMITTED || a.status === LEAD_APP_STATUS.INTERVIEW_SCHEDULED
    )
    .map((a) => ({ ...a, rank: (a.rankedProjectIds || []).indexOf(unassignedProjectId) + 1 }))
    .filter((a) => a.rank > 0)
    .sort((a, b) => a.rank - b.rank);

// ---------------------------------------------------------------------
/**
 * Notify a member in the app AND by email.
 *
 * In-app alone is not enough here: a woman waiting on a lead decision is not
 * sitting on the site refreshing, so a bell she never sees is the same as no
 * decision at all. Email is the channel that actually reaches her.
 *
 * @param {string} uid
 * @param {object} payload  { type, title, body, link }
 * @param {string} [email]  recipient address; skips email if omitted
 */
const notify = async (uid, payload, email) => {
  if (!uid) return;

  // In-app first: it is the record, and must not fail because email fails.
  try {
    await addDoc(collection(db, 'notifications'), {
      userId: uid,
      recipientId: uid,
      isRead: false,
      read: false,
      createdAt: serverTimestamp(),
      // `message` is what the Notifications page has always rendered. Without
      // it, these decision notifications showed up as a generic "interacted
      // with your content" line, so applicants never saw the decision.
      message: [payload.title, payload.body].filter(Boolean).join(' - '),
      ...payload,
    });
  } catch (e) {
    console.error('notify failed:', e); // never block the decision on a notification
  }

  if (!email) return;
  try {
    const site = window.location.origin;
    await authFetch('/api/notifications/send-generic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: email,
        subject: payload.title || 'Update from She Model Tech',
        // heading and body are HTML in the email: escape what people typed
        // (project titles, reviewer messages), like staffAlerts.js does.
        heading: esc(payload.title),
        body: esc(payload.body),
        ctaLabel: 'Open She Model Tech',
        ctaUrl: payload.link
          ? `${site}${payload.link.startsWith('http') ? '' : ''}${payload.link}`
          : site,
      }),
    });
  } catch (e) {
    console.error('notify email failed:', e); // non-blocking
  }
};

/**
 * Suggest another project for an applicant to lead, keeping her application
 * open: the project is added to her choices and she's told about it. Used when
 * the project she applied for got a different lead.
 */
export const suggestAnotherProjectToLead = async ({ appId, applicant, projectId, projectTitle, message, reviewer }) => {
  await updateDoc(doc(db, 'lead_applications', appId), {
    rankedProjectIds: arrayUnion(projectId),
    suggestedLeadProjectId: projectId,
    reviewerNotes: null,
  });
  await addDoc(collection(db, 'notifications'), {
    userId: applicant.applicantUid,
    recipientId: applicant.applicantUid,
    type: 'lead_application_update',
    title: 'We’d like you to consider leading another project',
    body: `${message ? `${message} ` : ''}Take a look at "${projectTitle}". Your lead application is still open.`,
    message: `Consider leading "${projectTitle}"`,
    link: `/projects/${projectId}`,
    isRead: false,
    read: false,
    createdAt: serverTimestamp(),
  }).catch(() => {});
  return { reviewer };
};

/**
 * Staff suggest a different way for an applicant to take part, without
 * deciding her application: lead a project, or join one as a collaborator
 * (the same project she applied to, or another). She gets a notification and
 * an email with a link to the project, where she can apply. The suggestion is
 * recorded on her application so the team can see it.
 *
 *   kind: 'lead' | 'collaborate'
 *   source: 'lead' (lead_applications) | 'collaborator' (project_applications)
 */
export const suggestToApplicant = async ({ source, appId, applicant, kind, projectId, projectTitle, role, message, reviewer }) => {
  if (!applicant?.applicantUid) throw new Error('This applicant has no account to notify.');
  if (!projectId) throw new Error('Choose a project.');
  const title = projectTitle || 'a She Model Tech project';
  const roleText = kind === 'collaborate' && role ? ` as ${role}` : '';
  const body = `${message ? `${message.trim()} ` : ''}${
    kind === 'lead'
      ? `We think you'd be a great lead for "${title}". Take a look and apply to lead it.`
      : `We'd love you on the "${title}" team${roleText}. Take a look and join the project.`
  }`;
  await notify(
    applicant.applicantUid,
    {
      type: 'staff_suggestion',
      title: kind === 'lead' ? `We'd like you to consider leading "${title}"` : `We'd love you on the "${title}" team`,
      body,
      link: `/projects/${projectId}`,
      projectId,
    },
    applicant.applicantEmail
  );
  const record = {
    kind,
    projectId,
    projectTitle: title,
    role: kind === 'collaborate' ? (role || null) : null,
    by: reviewer?.email || null,
    at: new Date().toISOString(),
  };
  const col = source === 'lead' ? 'lead_applications' : 'project_applications';
  await updateDoc(doc(db, col, appId), { staffSuggestions: arrayUnion(record) }).catch(() => {});
  return record;
};
