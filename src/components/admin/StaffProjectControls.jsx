// src/components/admin/StaffProjectControls.jsx
// She Model Tech staff (admins and editors) only, shown on a project's page.
//
//  1. Lead: change the lead to a team member or anyone by email, or remove the
//     lead so the project goes back to "needs a lead".
//  2. Applicants: approve or decline people who applied to join, at any time,
//     including after a lead is assigned. Newest first, details shown in full.
//  3. Team: remove a member from the team.
//
// firestore.rules already allow both for isReviewer() (projects update and
// project_applications update). This file only adds the buttons.

import React, { useEffect, useState } from 'react';
import { collection, documentId, getDocs, query, where } from 'firebase/firestore';
import { toast } from 'react-toastify';
import { db } from '../../firebase/config';
import {
  findUserByEmail,
  getReassignmentCandidates,
  reassignLead,
  removeLead,
} from '../../utils/leadHealth';
import { staffApproveApplication, staffRejectApplication, staffRemoveMember } from '../../utils/staffTeam';

const box = 'rounded-xl border border-gray-200 bg-white p-4 mb-4';
const btn = 'text-xs font-semibold px-3 py-1.5 rounded-lg disabled:opacity-50';

export default function StaffProjectControls({ project, currentUser, onChanged }) {
  const [open, setOpen] = useState(true);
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

  // Team
  const [team, setTeam] = useState([]);

  const hasLead = !!project?.submitterId && project.submitterId !== 'system';
  const reviewer = { email: currentUser?.email, uid: currentUser?.uid };

  useEffect(() => {
    if (!open || !project?.id) return;
    let alive = true;
    getReassignmentCandidates(project)
      .then((c) => alive && setCandidates(c.filter((x) => x.uid !== project.submitterId)))
      .catch(() => alive && setCandidates([]));
    getDocs(query(collection(db, 'project_applications'), where('projectId', '==', project.id)))
      .then(async (snap) => {
        if (!alive) return;
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)); // newest first
        setApps(list);
        setAppsLoaded(true);
        // Team members with their names and roles.
        const members = (project.members || []).filter((m) => m && m !== project.submitterId);
        const uids = members.filter((m) => !m.includes('@'));
        const profiles = {};
        for (let i = 0; i < uids.length; i += 30) {
          // eslint-disable-next-line no-await-in-loop
          const u = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', uids.slice(i, i + 30)))).catch(() => null);
          (u ? u.docs : []).forEach((d) => { profiles[d.id] = d.data(); });
        }
        if (!alive) return;
        setTeam(
          members.map((m) => {
            const isEmail = m.includes('@');
            const app = list.find(
              (a) => a.status === 'approved' && (isEmail ? a.applicantEmail === m : a.applicantUid === m || a.applicantId === m)
            );
            const prof = isEmail ? {} : profiles[m] || {};
            return {
              key: m,
              uid: isEmail ? null : m,
              email: isEmail ? m : prof.email || app?.applicantEmail || null,
              name: prof.displayName || app?.applicantName || prof.email || m,
              role: app?.role || '',
            };
          })
        );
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

  const approve = (app) =>
    run(
      'a' + app.id,
      async () => {
        await staffApproveApplication(app, project, currentUser);
        setApps((prev) => prev.map((x) => (x.id === app.id ? { ...x, status: 'approved' } : x)));
      },
      `${app.applicantName || 'Applicant'} accepted into the team.`
    );

  const decline = (app) =>
    run(
      'r' + app.id,
      async () => {
        await staffRejectApplication(app, project, currentUser);
        setApps((prev) => prev.map((x) => (x.id === app.id ? { ...x, status: 'rejected' } : x)));
      },
      'Application rejected.'
    );

  const removeMember = (m) =>
    run(
      'm' + m.key,
      async () => {
        const why = window.prompt(`Remove ${m.name} from "${project.projectTitle}"? Add a reason (optional):`, '');
        if (why === null) throw new Error('Cancelled.');
        await staffRemoveMember({ project, uid: m.uid, email: m.email, name: m.name, role: m.role, staff: currentUser, reason: why.trim() });
        setTeam((prev) => prev.filter((x) => x.key !== m.key));
      },
      `${m.name} removed from the team.`
    );

  if (!project) return null;
  const pending = apps.filter((a) => a.status === 'submitted');

  return (
    <div className="mb-6 rounded-xl border border-pink-200 bg-pink-50/40 p-4">
      <button type="button" onClick={() => setOpen((o) => !o)} className="text-sm font-bold text-gray-900 flex items-center gap-2">
        <span>{open ? '▾' : '▸'}</span> Staff controls (She Model Tech): lead, applicants and team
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
                      <p className="text-sm font-semibold text-gray-900">{a.applicantName || a.applicantEmail}</p>
                      <p className="text-xs text-gray-600">
                        {a.role || 'No role given'}
                        {a.applicantEmail ? ` · ${a.applicantEmail}` : ''}
                        {a.createdAt?.seconds ? ` · applied ${new Date(a.createdAt.seconds * 1000).toLocaleDateString()}` : ''}
                      </p>
                      {a.skills && <p className="text-xs text-gray-700 mt-1"><span className="text-gray-500">Skills:</span> {a.skills}</p>}
                      {a.message && <p className="text-xs text-gray-700 mt-1 whitespace-pre-wrap">{a.message}</p>}
                      {a.portfolioUrl && (
                        <a href={a.portfolioUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-pink-700 font-semibold hover:underline">Portfolio</a>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => approve(a)}
                        disabled={busy === 'a' + a.id}
                        className={`${btn} bg-green-600 hover:bg-green-700 text-white`}
                      >
                        Accept into team
                      </button>
                      <button
                        type="button"
                        onClick={() => decline(a)}
                        disabled={busy === 'r' + a.id}
                        className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`}
                      >
                        Reject
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* TEAM */}
          <div className={box}>
            <p className="text-sm font-bold text-gray-900 mb-1">Team members</p>
            <p className="text-xs text-gray-600 mb-3">The lead is not listed here. To change the lead, use Project lead above.</p>
            {!appsLoaded ? (
              <p className="text-xs text-gray-500">Loading…</p>
            ) : team.length === 0 ? (
              <p className="text-xs text-gray-500">No members yet.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {team.map((m) => (
                  <li key={m.key} className="py-2 flex items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-gray-900 truncate">{m.name}</p>
                      <p className="text-xs text-gray-600 truncate">{[m.role, m.email].filter(Boolean).join(' · ') || 'Member'}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeMember(m)}
                      disabled={busy === 'm' + m.key}
                      className={`${btn} border border-red-300 text-red-700 hover:bg-red-50`}
                    >
                      Remove from team
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
