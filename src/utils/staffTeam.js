// src/utils/staffTeam.js
// She Model Tech staff (admins and editors) managing a project's team directly:
// accept or reject someone who applied to join, remove a member, keep or remove
// a former lead. firestore.rules already allow every write here for
// isReviewer() (projects update, project_applications update).

import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { sendPush } from './pushNotifications';
import { notifyApplicationApproved, notifyApplicationRejected } from './emailNotifications';

const titleOf = (project) => project?.projectTitle || project?.title || 'the project';

const notify = async (uid, { type, title, body, projectId, link }) => {
  if (!uid) return;
  try {
    await addDoc(collection(db, 'notifications'), {
      userId: uid,
      recipientId: uid,
      type,
      title,
      message: body,
      body,
      projectId: projectId || null,
      isRead: false,
      read: false,
      createdAt: serverTimestamp(),
    });
    sendPush({ recipientUid: uid, title, body, link: link || (projectId ? `/projects/${projectId}` : '/') });
  } catch (_) {
    /* non-blocking */
  }
};

/** Accept a collaborator application into the team. */
export const staffApproveApplication = async (app, project, staff) => {
  await updateDoc(doc(db, 'project_applications', app.id), {
    status: 'approved',
    approvedAt: serverTimestamp(),
    approvedBy: staff?.email || null,
  });
  await updateDoc(doc(db, 'projects', project.id), {
    members: arrayUnion(app.applicantUid || app.applicantId || app.applicantEmail),
  });
  const body = `Your application for "${titleOf(project)}" has been approved! You can now access the workspace.`;
  await notify(app.applicantUid || app.applicantId, {
    type: 'application_approved',
    title: 'Application approved',
    body,
    projectId: project.id,
  });
  notifyApplicationApproved({
    id: app.id,
    applicantEmail: app.applicantEmail,
    applicantName: app.applicantName,
    projectTitle: titleOf(project),
    roleAppliedFor: app.role,
    projectOwner: project.contactName || project.submitterName || 'She Model Tech',
  }).catch(() => {});
};

/** Reject a collaborator application. */
export const staffRejectApplication = async (app, project, staff) => {
  await updateDoc(doc(db, 'project_applications', app.id), {
    status: 'rejected',
    rejectedAt: serverTimestamp(),
    rejectedBy: staff?.email || null,
  });
  await notify(app.applicantUid || app.applicantId, {
    type: 'application_rejected',
    title: 'Application not approved',
    body: `Your application for "${titleOf(project)}" was not approved this time.`,
    projectId: project.id,
  });
  notifyApplicationRejected(
    { id: app.id, applicantEmail: app.applicantEmail, applicantName: app.applicantName },
    { projectTitle: titleOf(project) },
    ''
  ).catch(() => {});
};

/**
 * Remove someone from a project's team. Their approved application (if any) is
 * marked 'removed' so they stop counting toward the role.
 */
export const staffRemoveMember = async ({ project, uid, email, name, role, staff, reason }) => {
  if (!uid && !email) throw new Error('Nobody to remove.');
  if (uid && uid === project.submitterId) {
    throw new Error('This person is the lead. Change or remove the lead first.');
  }
  const ids = [uid, email].filter(Boolean);
  await updateDoc(doc(db, 'projects', project.id), {
    members: arrayRemove(...ids),
    leaveReasons: arrayUnion({
      uid: uid || null,
      email: email || null,
      name: name || email || 'A member',
      role: role || '',
      reason: reason || 'Removed by She Model Tech',
      removedBy: staff?.email || null,
      at: new Date().toISOString(),
    }),
  });
  // Their approved application(s) for this project.
  try {
    const snap = await getDocs(
      query(collection(db, 'project_applications'), where('projectId', '==', project.id), where('status', '==', 'approved'))
    );
    await Promise.all(
      snap.docs
        .filter((d) => {
          const a = d.data();
          return (uid && (a.applicantUid === uid || a.applicantId === uid)) || (email && a.applicantEmail === email);
        })
        .map((d) =>
          updateDoc(d.ref, { status: 'removed', removedAt: serverTimestamp(), removedBy: staff?.email || null })
        )
    );
  } catch (_) {
    /* the member list is what grants access; this is bookkeeping */
  }
  await notify(uid, {
    type: 'member_removed',
    title: 'You were removed from a project',
    body: `She Model Tech removed you from the team of "${titleOf(project)}".${reason ? ` Reason: ${reason}` : ''}`,
    projectId: project.id,
  });
};

/** Add someone to a project's team (e.g. keep a former lead as a collaborator). */
export const staffAddMember = async ({ project, uid }) => {
  if (!uid) throw new Error('Nobody to add.');
  await updateDoc(doc(db, 'projects', project.id), { members: arrayUnion(uid) });
  await notify(uid, {
    type: 'member_added',
    title: 'You are on the team',
    body: `She Model Tech kept you on the team of "${titleOf(project)}" as a collaborator.`,
    projectId: project.id,
    link: `/projects/${project.id}/workspace`,
  });
};

/** Record what staff decided for a lead who was replaced (shown in Applications). */
export const recordFormerLeadDecision = (leadAppId, decision, staff) =>
  updateDoc(doc(db, 'lead_applications', leadAppId), {
    formerLeadDecision: decision, // 'kept' | 'removed'
    formerLeadDecidedBy: staff?.email || null,
    formerLeadDecidedAt: serverTimestamp(),
  });
