// src/components/admin/StaffProjectControls.jsx
// She Model Tech staff (admins and editors) only, shown on a project's page.
//
//  1. Lead: change the lead to a team member or anyone by email, or remove the
//     lead so the project goes back to "needs a lead".
//  2. Applicants: approve or decline people who applied to join, at any time,
//     including after a lead is assigned.
//  3. Visibility: unpublish the project (hidden from members, everything
//     kept) or republish it (shown again, team and applicants notified).
//
// firestore.rules already allow both for isReviewer() (projects update and
// project_applications update). This file only adds the buttons.

import React, { useEffect, useState } from 'react';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { toast } from 'react-toastify';
import { db } from '../../firebase/config';
import { sendPush } from '../../utils/pushNotifications';
import { notifyApplicationApproved, notifyApplicationRejected } from '../../utils/emailNotifications';
import {
  findUserByEmail,
  getReassignmentCandidates,
  reassignLead,
  removeLead,
} from '../../utils/leadHealth';
import { isUnpublished, republishProject, unpublishProject } from '../../utils/projectPublishing';

const box = 'rounded-xl border border-gray-200 bg-white p-4 mb-4';
const btn = 'text-xs font-semibold px-3 py-1.5 rounded-lg disabled:opacity-50';

export default function StaffProjectControls({ project, currentUser, onChanged }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');

  // Lead
  const [candidates, setCandidates] = useState([]);
  const [pick, setPick] = useState('');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [keepPrevious, setKeepPrevious] = useState(true);

  // Applicants
  const [apps, setApps] = useState([]);
  const [appsLoaded, setAppsLoaded] = useState(false);

  const hasLead = !!project?.submitterId && project.submitterId !== 'system';
  const reviewer = { email: currentUser?.email, uid: currentUser?.uid };

  useEffect(() => {
    if (!open || !project?.id) return;
    let alive = true;
    getReassignmentCandidates(project)
      .then((c) => alive && setCandidates(c.filter((x) => x.uid !== project.submitterId)))
      .catch(() => alive && setCandidates([]));
    getDocs(query(collection(db, 'project_applications'), where('projectId', '==', project.id)))
      .then((snap) => {
        if (!alive) return;
        setApps(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setAppsLoaded(true);
      })
      .catch(() => alive && setAppsLoaded(true));
    return () => {
      alive = false;
    };
  }, [open, project]);

  const run = async (key, fn, ok) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast.success(ok);
      onChanged && onChanged();
    } catch (e) {
      if (e.message !== 'Cancelled.') toast.error(e.message || 'Something went wrong.');
    }
    setBusy('');
  };

  const changeLead = () =>
    run(
      'lead',
      async () => {
        let newLead = candidates.find((c) => c.uid === pick) || null;
        if (!newLead && email.trim()) {
          newLead = await findUserByEmail(email);
          if (!newLead) throw new Error('No member has that email address.');
          if (newLead.isCompany) throw new Error('Company accounts cannot lead a project.');
        }
        if (!newLead) throw new Error('Choose a team member or enter an email.');
        if (!window.confirm(`Make ${newLead.name} the lead of "${project.projectTitle}"?`)) throw new Error('Cancelled.');
        await reassignLead({
          projectId: project.id,
          newLead,
          reviewer,
          reason: reason.trim() || 'Lead changed by She Model Tech',
          keepPreviousAsMember: keepPrevious,
        });
        setPick('');
        setEmail('');
        setReason('');
      },
      'Lead changed. The team has been told.'
    );

  const dropLead = () =>
    run(
      'remove',
      async () => {
        if (!window.confirm(`Remove ${project.submitterName || 'the lead'} as lead of "${project.projectTitle}"? The project will need a new lead.`))
          throw new Error('Cancelled.');
        await removeLead({
          projectId: project.id,
          reviewer,
          reason: reason.trim() || undefined,
          keepPreviousAsMember: keepPrevious,
        });
        setReason('');
      },
      'Lead removed. The project now shows as needing a lead.'
    );

  const notifyApplicant = async (app, type, title, body) => {
    const uid = app.applicantUid || app.applicantId;
    if (!uid) return;
    try {
      await addDoc(collection(db, 'notifications'), {
        userId: uid,
        type,
        message: body,
        projectId: project.id,
        projectTitle: project.projectTitle,
        isRead: false,
        createdAt: serverTimestamp(),
      });
      sendPush({ recipientUid: uid, title, body, link: `/projects/${project.id}` });
    } catch (_) {
      /* non-blocking */
    }
  };

  const approve = (app) =>
    run(
      'a' + app.id,
      async () => {
        await updateDoc(doc(db, 'project_applications', app.id), {
          status: 'approved',
          approvedAt: serverTimestamp(),
          approvedBy: currentUser.email,
        });
        await updateDoc(doc(db, 'projects', project.id), {
          members: arrayUnion(app.applicantUid || app.applicantId || app.applicantEmail),
        });
        setApps((prev) => prev.map((a) => (a.id === app.id ? { ...a, status: 'approved' } : a)));
        await notifyApplicant(
          app,
          'application_approved',
          'Application approved',
          `Your application for "${project.projectTitle}" has been approved! You can now access the workspace.`
        );
        notifyApplicationApproved({
          id: app.id,
          applicantEmail: app.applicantEmail,
          applicantName: app.applicantName,
          projectTitle: project.projectTitle,
          roleAppliedFor: app.role,
          projectOwner: project.contactName || project.submitterName || 'She Model Tech',
        }).catch(() => {});
      },
      `${app.applicantName || 'Applicant'} approved.`
    );

  const decline = (app) =>
    run(
      'r' + app.id,
      async () => {
        await updateDoc(doc(db, 'project_applications', app.id), {
          status: 'rejected',
          rejectedAt: serverTimestamp(),
          rejectedBy: currentUser.email,
        });
        setApps((prev) => prev.map((a) => (a.id === app.id ? { ...a, status: 'rejected' } : a)));
        await notifyApplicant(app, 'application_rejected', 'Application not approved', `Your application for "${project.projectTitle}" was not approved this time.`);
        notifyApplicationRejected(
          { id: app.id, applicantEmail: app.applicantEmail, applicantName: app.applicantName },
          { projectTitle: project.projectTitle },
          ''
        ).catch(() => {});
      },
      'Application declined.'
    );

  const unpublish = () =>
    run(
      'unpub',
      async () => {
        const why = window.prompt(
          `Unpublish "${project.projectTitle}"?\n\nMembers will no longer see it anywhere. The team, applicants and everything else are kept.\n\nReason (optional, staff only):`,
          ''
        );
        if (why === null) throw new Error('Cancelled.');
        await unpublishProject(project, reviewer, { reason: why.trim() });
      },
      'Project unpublished. The team has been told it is no longer available.'
    );

  const republish = () =>
    run(
      'repub',
      async () => {
        if (!window.confirm(`Republish "${project.projectTitle}"? It shows up again for members, and the team and applicants get a notification and an email.`))
          throw new Error('Cancelled.');
        await republishProject(project, reviewer);
      },
      'Project republished. The team and applicants have been told.'
    );

  if (!project) return null;
  const hidden = isUnpublished(project);
  const pending = apps.filter((a) => a.status === 'submitted');

  return (
    <div className="mb-6 rounded-xl border border-pink-200 bg-pink-50/40 p-4">
      {hidden && (
        <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 flex flex-col sm:flex-row sm:items-center gap-2">
          <p className="text-xs text-amber-900 flex-1">
            <strong>Unpublished.</strong> Members can't see this project. The team and applicants are kept.
            {project.unpublishReason ? ` Reason: ${project.unpublishReason}` : ''}
          </p>
          <button type="button" onClick={republish} disabled={busy === 'repub'} className={`${btn} bg-green-600 hover:bg-green-700 text-white`}>
            {busy === 'repub' ? 'Republishing…' : 'Republish'}
          </button>
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} className="text-sm font-bold text-gray-900 flex items-center gap-2">
        <span>{open ? '▾' : '▸'}</span> Staff controls (She Model Tech): lead, applicants and visibility
      </button>

      {open && (
        <div className="mt-4">
          {/* LEAD */}
          <div className={box}>
            <p className="text-sm font-bold text-gray-900 mb-1">Project lead</p>
            <p className="text-xs text-gray-600 mb-3">
              {hasLead ? (
                <>
                  Current lead: <strong>{project.submitterName || project.submitterEmail}</strong>
                </>
              ) : (
                'This project has no lead yet.'
              )}
            </p>

            <label className="block text-xs font-semibold text-gray-700 mb-1">{hasLead ? 'Change lead to' : 'Assign a lead'}</label>
            <div className="flex flex-col sm:flex-row gap-2 mb-2">
              <select
                value={pick}
                onChange={(e) => {
                  setPick(e.target.value);
                  if (e.target.value) setEmail('');
                }}
                className="border border-gray-300 rounded-lg px-2 py-1.5 text-xs flex-1"
              >
                <option value="">A team member…</option>
                {candidates.map((c) => (
                  <option key={c.uid} value={c.uid}>
                    {c.name}
                    {c.daysSinceActive != null ? ` (active ${c.daysSinceActive}d ago)` : ''}
                  </option>
                ))}
              </select>
              <input
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (e.target.value) setPick('');
                }}
                placeholder="…or anyone by email"
                className="border border-gray-300 rounded-lg px-2 py-1.5 text-xs flex-1"
              />
            </div>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason (kept in the project's lead history)"
              className="border border-gray-300 rounded-lg px-2 py-1.5 text-xs w-full mb-2"
            />
            {hasLead && (
              <label className="flex items-center gap-2 text-xs text-gray-700 mb-3">
                <input type="checkbox" checked={keepPrevious} onChange={(e) => setKeepPrevious(e.target.checked)} />
                Keep the current lead on the team as a member
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={changeLead}
                disabled={busy === 'lead' || (!pick && !email.trim())}
                className={`${btn} bg-pink-600 hover:bg-pink-700 text-white`}
              >
                {busy === 'lead' ? 'Saving…' : hasLead ? 'Change lead' : 'Assign lead'}
              </button>
              {hasLead && (
                <button
                  type="button"
                  onClick={dropLead}
                  disabled={busy === 'remove'}
                  className={`${btn} border border-red-300 text-red-700 hover:bg-red-50`}
                >
                  {busy === 'remove' ? 'Removing…' : 'Remove lead'}
                </button>
              )}
            </div>
          </div>

          {/* APPLICANTS */}
          <div className={box}>
            <p className="text-sm font-bold text-gray-900 mb-1">Applicants waiting for a decision</p>
            <p className="text-xs text-gray-600 mb-3">Staff can approve or decline at any time, even when the project has a lead.</p>
            {!appsLoaded ? (
              <p className="text-xs text-gray-500">Loading…</p>
            ) : pending.length === 0 ? (
              <p className="text-xs text-gray-500">No one is waiting.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {pending.map((a) => (
                  <li key={a.id} className="py-2 flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-gray-900 truncate">{a.applicantName || a.applicantEmail}</p>
                      <p className="text-xs text-gray-600 truncate">
                        {a.role || 'No role given'}
                        {a.applicantEmail ? ` · ${a.applicantEmail}` : ''}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => approve(a)}
                        disabled={busy === 'a' + a.id}
                        className={`${btn} bg-green-600 hover:bg-green-700 text-white`}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => decline(a)}
                        disabled={busy === 'r' + a.id}
                        className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`}
                      >
                        Decline
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* VISIBILITY */}
          <div className={box}>
            <p className="text-sm font-bold text-gray-900 mb-1">Visibility</p>
            <p className="text-xs text-gray-600 mb-3">
              {hidden
                ? 'Unpublished: hidden from members. Republish to show it in everyone\'s workspace again and notify the team and applicants by notification and email.'
                : 'Published. Unpublish to hide it from members without deleting anything: the team, applicants and history are kept.'}
            </p>
            {hidden ? (
              <button type="button" onClick={republish} disabled={busy === 'repub'} className={`${btn} bg-green-600 hover:bg-green-700 text-white`}>
                {busy === 'repub' ? 'Republishing…' : 'Republish'}
              </button>
            ) : (
              <button type="button" onClick={unpublish} disabled={busy === 'unpub'} className={`${btn} border border-red-300 text-red-700 hover:bg-red-50`}>
                {busy === 'unpub' ? 'Unpublishing…' : 'Unpublish'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
