// src/Pages/admin/CohortManager.jsx
//
// Where you actually run cohorts. Admin or editor.
//
// The flow this screen supports:
// 1. Create a cohort -> dates are computed from the 6-week schedule
// 2. Generate 6 projects (DRAFT, hidden) -> you read the briefs
// 3. Reveal -> projects go live, lead applications open
// 4. Advance phases -> lead review, team formation, building
// 5. Watch completion -> the number you show partners
//
// Generation is deliberately a BUTTON, not a scheduled job. Auto-publishing
// six unreviewed AI-written briefs into a live cohort means one weak brief
// wastes five women's six weeks. The convenience isn't worth that.

import React, { useState, useEffect, useCallback } from 'react';
import { sendPush } from '../../utils/pushNotifications';
import { useNavigate, Link } from 'react-router-dom';
import { collection, getDocs, query, orderBy, doc, writeBatch, arrayUnion, updateDoc, serverTimestamp, where, documentId } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAuth } from '../../context/AuthContext';
import { toast } from 'react-toastify';
import { usePermissions } from '../../utils/permissions';
import {
  createCohort,
  setCohortStatus,
  getCohortProjects,
  getCohortStats,
  buildSchedule,
  COHORT_STATUS,
  DEFAULT_PROJECTS_PER_COHORT,
  daysUntil,
  updateCohort,
  deleteCohort,
  updateCohortProject,
  setProjectTeamSize,
  deleteCohortProject,
  hasTeam,
  removeProjectFromCohort,
  normalizeProjectTitle,
} from '../../utils/cohorts';
import { batchGenerateProjects } from '../../utils/batchGenerateProjects';
import { logActivity as logProof } from '../../utils/activityFeed';
import { approveProposal, listProposals } from '../../utils/projectProposals';
import { declineSponsorRequest, listSponsorRequests, markSponsorPaid, markSponsorScheduled } from '../../utils/sponsorships2';
import { checkDates, minEndDate, minStartDate, todayISO } from '../../utils/dateRules';
import NoteDialog from '../../components/NoteDialog';
import PeopleListModal from '../../components/admin/PeopleListModal';
import { useFeatures } from '../../utils/features';
import { notifyLeadWaitlist } from '../../utils/projectProposals';
import { BADGE_TRACKS, suggestTrack, roleTrack, trackByKey } from '../../config/badgeTracks';
import EmptyState from '../../components/EmptyState';

const PHASES = [
  { id: COHORT_STATUS.DRAFT, label: 'Draft', hint: 'Projects generated, hidden from members' },
  {
    id: COHORT_STATUS.LEAD_RECRUITMENT,
    label: 'Lead applications',
    hint: 'Projects visible, women applying to lead',
  },
  {
    id: COHORT_STATUS.LEAD_REVIEW,
    label: 'Interviewing',
    hint: 'Applications closed, you are interviewing',
  },
  {
    id: COHORT_STATUS.TEAM_FORMATION,
    label: 'Team formation',
    hint: 'Leads assigned, contributors applying',
  },
  { id: COHORT_STATUS.BUILDING, label: 'Building', hint: 'Teams locked, 6 weeks running' },
  { id: COHORT_STATUS.GRACE, label: 'Grace period', hint: 'Past deadline, 7 days to finish' },
  { id: COHORT_STATUS.COMPLETE, label: 'Complete', hint: 'Badges and certificates issued' },
];

// Bell notification to members about a newly published cohort. Paid cohorts
// go to members 18 and older; companies aren't notified.
const announceCohort = async (cohort, count) => {
  const users = await getDocs(collection(db, 'users'));
  const targets = users.docs.filter((d) => {
    const u = d.data();
    return !u.isCompany && !(cohort.isPaid && u.isMinor) && u.onboardingComplete;
  });
  const title = cohort.isPaid ? 'New paid cohort' : 'New cohort';
  const body = `${cohort.name || 'A new cohort'}: ${count} project${count === 1 ? '' : 's'}${cohort.isPaid ? `, $${Number(cohort.payPerPerson) || 0} per person` : ''}. Apply to lead or join a team.`;
  for (let i = 0; i < targets.length; i += 400) {
    const batch = writeBatch(db);
    targets.slice(i, i + 400).forEach((d) => {
      batch.set(doc(collection(db, 'notifications')), {
        userId: d.id, type: 'cohort_published', title, message: body, link: '/projects', isRead: false, createdAt: serverTimestamp(),
      });
    });
    await batch.commit();
  }
  // Phone push too (members choose this in Settings → Notifications).
  // Small batches, so each server call finishes well within its time limit.
  for (let i = 0; i < targets.length; i += 100) {
    await sendPush({ recipientUids: targets.slice(i, i + 100).map((d) => d.id), title, body, link: '/projects' });
  }
  return targets.length;
};

const CohortManager = () => {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const { isReviewer, loading: permsLoading } = usePermissions(currentUser?.uid);

  const [cohorts, setCohorts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [showNew, setShowNew] = useState(false);
  const [openCohort, setOpenCohort] = useState(null); // cohort id whose briefs are open
  const [memberView, setMemberView] = useState(null); // { title, subtitle, groups, loading, error }
  const [editingProject, setEditingProject] = useState(null);
  const [draft, setDraft] = useState({ projectTitle: '', projectDescription: '' });
  const [editingCohort, setEditingCohort] = useState(null);
  const [cohortDraft, setCohortDraft] = useState({ name: '', startDate: '' });
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endDate, setEndDate] = useState('');
  const [isPaid, setIsPaid] = useState(false);
  const [payPerPerson, setPayPerPerson] = useState(''); // USD, paid cohorts
  const features = useFeatures();
  // Company sponsorship requests (a sponsored cohort adds the company to every workspace).
  const [sponsorReqs, setSponsorReqs] = useState([]);
  const [sponsorReqId, setSponsorReqId] = useState('');
  const [declineSponsor, setDeclineSponsor] = useState(null);
  useEffect(() => {
    listSponsorRequests().then((l) => setSponsorReqs(l.filter((x) => ['new', 'paid'].includes(x.status)))).catch(() => {});
  }, []);
  const [count, setCount] = useState(1);
  const [teamSize, setTeamSize] = useState(4); // people per project, including the lead

  useEffect(() => {
    if (!currentUser) {
      navigate('/login');
      return;
    }
    if (!permsLoading && !isReviewer) navigate('/');
  }, [currentUser, permsLoading, isReviewer, navigate]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'cohorts'), orderBy('number', 'desc')));
      const rows = await Promise.all(
        snap.docs.map(async (d) => {
          const cohort = { id: d.id, ...d.data() };
          // One projects read per cohort; the stats are worked out from it.
          const loaded = await getCohortProjects(d.id).catch(() => null);
          const projects = loaded || [];
          const stats = loaded ? await getCohortStats(d.id, loaded).catch(() => null) : null;
          return { cohort, projects, stats };
        })
      );
      setCohorts(rows);
      // Paid cohorts: the She Model Tech person who created them is always in
      // every project workspace (quietly fixes cohorts made before this rule).
      rows.forEach(({ cohort, projects }) => {
        const c = cohort.creator;
        if (!cohort.isPaid || !c?.uid) return;
        projects
          .filter((p) => !(p.observers || []).includes(c.uid))
          .forEach((p) => {
            updateDoc(doc(db, 'projects', p.id), {
              observers: arrayUnion(c.uid),
              observerInfo: arrayUnion({ uid: c.uid, name: c.name, label: 'She Model Tech (created this cohort)' }),
            }).catch(() => {});
          });
      });
    } catch (e) {
      console.error(e);
      toast.error('Could not load cohorts.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (isReviewer) load();
  }, [isReviewer, load]);

  const create = async () => {
    const dateErr = checkDates({ start: startDate, end: endDate, startTime });
    if (dateErr) {
      toast.error(dateErr);
      return;
    }
    if (isPaid && !(Number(payPerPerson) > 0)) {
      toast.error('Set the pay per person for a paid cohort.');
      return;
    }
    if (Number(count) < 1) {
      toast.error('A cohort needs at least one project.');
      return;
    }
    setBusy('create');
    try {
      const c = await createCohort({
        startDate,
        startTime,
        endDate,
        projectCount: Number(count),
        isPaid,
        payPerPerson: Number(payPerPerson) || 0,
        teamSize: Math.max(2, Number(teamSize) || 4),
        sponsor: (() => {
          const req = sponsorReqs.find((x) => x.id === sponsorReqId);
          return req ? { uid: req.companyUid, name: req.companyName, requestId: req.id } : null;
        })(),
        createdBy: currentUser.email,
        creator: { uid: currentUser.uid, name: currentUser.displayName || currentUser.email },
      });
      const req = sponsorReqs.find((x) => x.id === sponsorReqId);
      if (req) {
        await markSponsorScheduled(req, { id: c.id, name: `Cohort ${c.number}`, startDate }).catch(() => {});
        setSponsorReqs((xs) => xs.filter((x) => x.id !== req.id));
        setSponsorReqId('');
      }
      // Create the cohort's draft projects straight away (the number chosen
      // above), so the new cohort is never an empty card. They stay hidden from
      // members until you read the briefs and press Publish.
      let made = 0;
      try {
        const res = await batchGenerateProjects(Number(count), {
          cohortId: c.id,
          cohortNumber: c.number,
          startDate: c.startDate,
          endDate: c.endDate,
          startAt: c.startAt || null,
          isPaid,
          payPerPerson: isPaid ? Number(payPerPerson) || 0 : 0,
          sponsor: req ? { uid: req.companyUid, name: req.companyName, requestId: req.id } : null,
          teamSize: Math.max(2, Number(teamSize) || 4),
          creator: { uid: currentUser.uid, name: currentUser.displayName || currentUser.email },
          draft: true,
        });
        made = res.created || 0;
        await updateCohort(c.id, { projectCount: made || Number(count) }).catch(() => {});
      } catch (genErr) {
        console.error(genErr);
      }
      if (made > 0) {
        toast.success(`Cohort ${c.number} created with ${made} draft project${made === 1 ? '' : 's'}. Read the briefs, then press Publish to put them on the Projects page.`);
        setOpenCohort(c.id);
      } else {
        toast.warn(`Cohort ${c.number} created, but its projects couldn’t be made. Press Generate on its card.`);
      }
      setShowNew(false);
      setStartDate('');
      await load();
    } catch (e) {
      toast.error(e.message || 'Could not create the cohort.');
    }
    setBusy(null);
  };

  // Member proposals waiting for a decision: add them to a cohort from its card.
  const [proposals, setProposals] = useState([]);
  const loadProposals = () => listProposals().then((l) => setProposals(l.filter((x) => x.status === 'new'))).catch(() => setProposals([]));
  useEffect(() => {
    loadProposals();
  }, []);
  const addProposal = async (p, cohort) => {
    if (cohort.isPaid) return toast.error('Member proposals join free cohorts.');
    setBusy(cohort.id);
    try {
      await approveProposal(p, currentUser, cohort);
      toast.success(`"${p.title}" added to ${cohort.name}. ${p.name} is its lead.`);
      await loadProposals();
      await load();
    } catch (e) {
      toast.error(e.message || 'Could not add it.');
    }
    setBusy(null);
  };

  // How many projects to generate for each cohort (you choose; at least 1).
  const [genCount, setGenCount] = useState({});
  // After a cohort's projects are generated, the generator is tucked away so the
  // same cohort isn't generated twice by accident.
  const [addMore, setAddMore] = useState({});
  const generate = async (cohort, n = null, existing = 0) => {
    if (busy) return; // one generation at a time
    const howMany = Math.max(1, Number(n ?? genCount[cohort.id] ?? cohort.projectCount ?? 1) || 1);
    setBusy(cohort.id);
    try {
      const res = await batchGenerateProjects(howMany, {
        cohortId: cohort.id,
        cohortNumber: cohort.number,
        startDate: cohort.startDate,
        endDate: cohort.endDate,
        startAt: cohort.startAt || null,
        isPaid: !!cohort.isPaid,
        payPerPerson: cohort.payPerPerson || 0,
        sponsor: cohort.sponsor || null,
        teamSize: cohort.teamSize || null,
        creator: cohort.creator || { uid: currentUser.uid, name: currentUser.displayName || currentUser.email },
        // Whoever generates is also added (below, on reveal) so staff never have to ask.
        draft: true, // hidden until you have read the briefs
      });
      await updateCohort(cohort.id, { projectCount: existing + (res.created || 0) }).catch(() => {});
      setAddMore((m) => ({ ...m, [cohort.id]: false }));
      toast.success(`${res.created} draft project${res.created === 1 ? '' : 's'} created. Read the briefs, then publish.`);
      await load();
    } catch (e) {
      toast.error('Generation failed.');
    }
    setBusy(null);
  };

  /** Reveal makes every draft project visible and opens lead applications. */
  const reveal = async (cohort, projects) => {
    const drafts = projects.filter((p) => p.isActive === false);
    if (!drafts.length) {
      toast.error('Nothing to publish, generate projects first.');
      return;
    }
    if (!window.confirm(`Make ${drafts.length} projects visible and open lead applications?`))
      return;

    setBusy(cohort.id);
    try {
      // One batch, not N writes, this is the moment members start hitting
      // the page, so it should land atomically.
      // Everyone who should follow the cohort's workspaces: its creator and sponsor.
      const followers = [
        ...(cohort.creator?.uid ? [{ uid: cohort.creator.uid, name: cohort.creator.name, label: 'She Model Tech (created this cohort)' }] : []),
        ...(currentUser && currentUser.uid !== cohort.creator?.uid ? [{ uid: currentUser.uid, name: currentUser.displayName || currentUser.email, label: 'She Model Tech' }] : []),
        ...(cohort.sponsor?.uid ? [{ uid: cohort.sponsor.uid, name: cohort.sponsor.name, label: 'Sponsor' }] : []),
      ];
      // One write per project (followers and visibility together), and a new
      // batch every 450 projects: Firestore refuses a batch over 500 writes.
      for (let i = 0; i < drafts.length; i += 450) {
        const batch = writeBatch(db);
        drafts.slice(i, i + 450).forEach((p) => {
          const update = followers.length
            ? {
                observers: arrayUnion(...followers.map((f) => f.uid)),
                observerInfo: arrayUnion(...followers),
              }
            : {};
          // She Model Tech sets the number of people (and pay on paid cohorts);
          // the lead creates the roles. No roles are published from the brief.
          if (cohort.isPaid) {
            const size = Number(p.maxTeamSize) || 0;
            Object.assign(update, {
              isActive: true,
              teamRoles: [],
              payPerPerson: Number(cohort.payPerPerson) || 0,
              totalBudget: size * (Number(cohort.payPerPerson) || 0),
            });
          } else {
            update.isActive = true;
          }
          batch.update(doc(db, 'projects', p.id), update);
        });
        // eslint-disable-next-line no-await-in-loop
        await batch.commit();
      }
      await setCohortStatus(cohort.id, COHORT_STATUS.LEAD_RECRUITMENT);

      // Announce each project on the Proof Wall. Generation deliberately
      // skips this for drafts (nothing should be advertised while hidden),
      // so reveal is the moment it has to happen, otherwise the "Needs a
      // lead" feed stays empty even though the projects are live.
      for (const p of drafts) {
        try {
          // eslint-disable-next-line no-await-in-loop
          await logProof({
            type: 'lead',
            actorName: 'She Model Tech',
            projectId: p.id,
            projectTitle: p.projectTitle || p.title,
            meta: 'Open to anyone, apply to lead',
          });
        } catch (_) {
          /* non-blocking: a missing feed post must not fail the reveal */
        }
      }

      // Record when the cohort went out (for the daily and weekly emails), and
      // tell members in their notification bell.
      updateDoc(doc(db, 'cohorts', cohort.id), { publishedAt: serverTimestamp() }).catch(() => {});
      announceCohort(cohort, drafts.length)
        .then((n) => n > 0 && toast.info(`${n} member${n === 1 ? '' : 's'} were notified.`))
        .catch(() => {});
      // Email everyone on the lead waitlist: new projects need leads.
      notifyLeadWaitlist(`${cohort.name || 'A new cohort'} (${projects.length} project${projects.length === 1 ? '' : 's'})`)
        .then((n) => n > 0 && toast.info(`${n} ${n === 1 ? 'person' : 'people'} on the lead waitlist were emailed.`))
        .catch(() => {});
      toast.success('Cohort published. Lead applications are open.');
      await load();
    } catch (e) {
      toast.error('Could not publish the cohort.');
    }
    setBusy(null);
  };

  const saveProject = async (project) => {
    setBusy(project.id);
    try {
      await updateCohortProject(project.id, draft);
      if (draft.proposedRoles && draft.proposedRoles.length) {
        await updateDoc(doc(db, 'projects', project.id), { proposedRoles: draft.proposedRoles });
      }
      if (draft.teamSize && Number(draft.teamSize) !== Number(project.maxTeamSize || 0)) {
        await setProjectTeamSize(project, draft.teamSize);
      }
      toast.success('Brief updated.');
      setEditingProject(null);
      await load();
    } catch (e) {
      toast.error(e.message || 'Could not save the brief.');
    }
    setBusy(null);
  };

  const removeProject = async (project) => {
    const name = project.projectTitle || project.title;
    // A project with a lead or members is never deleted from here: it is only
    // taken out of the cohort, with its team and work kept.
    if (hasTeam(project)) {
      if (!window.confirm(`"${name}" has a lead or members, so it won’t be deleted. Take it out of this cohort instead? The project, its team and its workspace are kept, and no other project is changed.`)) return;
      setBusy(project.id);
      try {
        await removeProjectFromCohort(project);
        toast.success('Taken out of the cohort. The project itself is unchanged.');
        await load();
      } catch (e) {
        toast.error(e.message || 'Could not take it out of the cohort.');
      }
      setBusy(null);
      return;
    }
    if (!window.confirm(`Delete "${name}"? This cannot be undone.`)) return;
    setBusy(project.id);
    try {
      await deleteCohortProject(project);
      toast.success('Project deleted.');
      await load();
    } catch (e) {
      toast.error(e.message);
    }
    setBusy(null);
  };

  const saveCohort = async (cohort) => {
    const dateErr = checkDates({ start: cohortDraft.startDate, end: cohortDraft.endDate, startTime: cohortDraft.startTime, originalStart: cohort.startDate });
    if (dateErr) {
      toast.error(dateErr);
      return;
    }
    setBusy(cohort.id);
    try {
      await updateCohort(cohort.id, cohortDraft);
      toast.success('Cohort updated. Project deadlines moved to match.');
      setEditingCohort(null);
      await load();
    } catch (e) {
      toast.error(e.message || 'Could not update the cohort.');
    }
    setBusy(null);
  };

  const removeCohort = async (cohort) => {
    const row = cohorts.find((r) => r.cohort.id === cohort.id);
    const projects = row ? row.projects : [];
    const teamed = projects.filter(hasTeam);
    const others = projects.length - teamed.length;
    const msg = teamed.length
      ? `Delete ${cohort.name}?\n\n${teamed.length === 1 ? 'This project has' : 'These projects have'} a lead or members, so ${teamed.length === 1 ? 'it' : 'they'} won’t be deleted. ${teamed.length === 1 ? 'It is' : 'They are'} only taken out of the cohort, with the team kept:\n${teamed.map((p) => `• ${p.projectTitle || p.title}`).join('\n')}\n\n${others ? `The other ${others} project${others === 1 ? '' : 's'} in this cohort will be deleted. ` : ''}No project in any other cohort is touched. This cannot be undone.`
      : `Delete ${cohort.name} and its ${projects.length} project${projects.length === 1 ? '' : 's'}? No project in any other cohort is touched. This cannot be undone.`;
    if (!window.confirm(msg)) return;
    setBusy(cohort.id);
    try {
      const res = await deleteCohort(cohort.id, { keepTeams: true });
      toast.success(`Deleted ${cohort.name}${res.deletedProjects ? ` and ${res.deletedProjects} project${res.deletedProjects === 1 ? '' : 's'}` : ''}.${res.keptProjects ? ` ${res.keptProjects} project${res.keptProjects === 1 ? ' with a team was' : 's with teams were'} kept, outside any cohort.` : ''}`);
      await load();
    } catch (e) {
      toast.error(e.message || 'Could not delete the cohort.');
    }
    setBusy(null);
  };

  // Which cohort each project name is used in, to flag the same name twice.
  const nameUse = {};
  cohorts.forEach(({ cohort, projects }) => projects.forEach((p) => {
    const n = normalizeProjectTitle(p.projectTitle || p.title);
    if (n) (nameUse[n] = nameUse[n] || []).push({ id: p.id, cohortName: cohort.name });
  }));
  const sameNameElsewhere = (pr) => (nameUse[normalizeProjectTitle(pr.projectTitle || pr.title)] || []).filter((x) => x.id !== pr.id);

  const advance = async (cohort, status) => {
    setBusy(cohort.id);
    try {
      await setCohortStatus(cohort.id, status);
      toast.success('Phase updated.');
      await load();
    } catch (e) {
      toast.error('Could not update the phase.');
    }
    setBusy(null);
  };

  // Members tile: who is on each of the cohort's projects (lead + team), with
  // the role they joined as. Loaded only when the tile is pressed.
  const showMembers = async (cohort, projects) => {
    const title = `${cohort.name} members`;
    setMemberView({ title, loading: true, groups: [] });
    try {
      const uids = new Set();
      projects.forEach((p) => {
        if (p.submitterId && p.submitterId !== 'system') uids.add(p.submitterId);
        (p.members || []).forEach((m) => { if (m && !String(m).includes('@')) uids.add(m); });
      });
      const ids = [...uids];
      const users = {};
      for (let i = 0; i < ids.length; i += 30) {
        // eslint-disable-next-line no-await-in-loop
        const snap = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', ids.slice(i, i + 30))));
        snap.docs.forEach((d) => { users[d.id] = d.data(); });
      }
      const roles = {}; // projectId -> uid -> role
      await Promise.all(projects.map(async (p) => {
        try {
          const snap = await getDocs(query(collection(db, 'project_applications'), where('projectId', '==', p.id), where('status', '==', 'approved')));
          roles[p.id] = {};
          snap.docs.forEach((d) => { const a = d.data(); if (a.applicantUid && a.role) roles[p.id][a.applicantUid] = a.role; });
        } catch (_) { /* roles are a nice-to-have */ }
      }));
      const person = (p, id, note) => {
        const u = users[id] || {};
        const isEmail = String(id).includes('@');
        return {
          key: `${p.id}-${id}`,
          name: isEmail ? '' : u.displayName || u.name || u.fullName || (id === p.submitterId ? p.submitterName : '') || '',
          email: isEmail ? id : u.email || (id === p.submitterId ? p.submitterEmail : '') || '',
          photo: u.photoURL || '',
          note,
        };
      };
      const groups = projects.map((p) => {
        const people = [];
        if (p.submitterId && p.submitterId !== 'system') people.push(person(p, p.submitterId, 'Project lead'));
        [...new Set(p.members || [])].forEach((m) => {
          if (!m || m === p.submitterId) return;
          people.push(person(p, m, roles[p.id]?.[m] || 'Member'));
        });
        return { key: p.id, heading: p.projectTitle || 'Untitled project', sub: p.leadConfirmed ? '' : 'no lead yet', people };
      });
      const total = groups.reduce((n, g) => n + g.people.length, 0);
      setMemberView({ title, subtitle: `${total} ${total === 1 ? 'person' : 'people'} across ${projects.length} project${projects.length === 1 ? '' : 's'}`, groups });
    } catch (e) {
      setMemberView({ title, groups: [], error: 'Could not load the members. Try again.' });
    }
  };

  if (permsLoading || loading) {
    return <div className="min-h-screen grid place-items-center text-gray-500">Loading…</div>;
  }
  if (!isReviewer) return null;

  const preview = startDate ? buildSchedule(startDate) : null;

  return (
    <div className="max-w-6xl mx-auto pt-2 pb-10">
      <div className="flex items-center justify-between gap-3 mb-6 flex-wrap">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Cohorts</h1>
          <p className="text-gray-500 text-sm">Groups of projects that start and finish together. Free or paid, one project or more.</p>
        </div>
        <button
          onClick={() => setShowNew(!showNew)}
          className="bg-pink-600 hover:bg-pink-700 text-white font-semibold text-sm px-5 py-2.5 rounded-lg"
        >
          {showNew ? 'Cancel' : 'New cohort'}
        </button>
      </div>

      <NoteDialog
        open={!!declineSponsor}
        title="Decline this sponsorship"
        description={declineSponsor ? `Tell ${declineSponsor.companyName} why (optional). They can reply in Messages.` : ''}
        placeholder="For example: we can't fit this into a cohort before next quarter."
        confirmLabel="Decline"
        onCancel={() => setDeclineSponsor(null)}
        onConfirm={async (note) => {
          const x = declineSponsor;
          try {
            await declineSponsorRequest(x, note || '', currentUser);
            setSponsorReqs((xs) => xs.filter((y) => y.id !== x.id));
            toast.success('Declined. The company has been told.');
          } catch (e) {
            toast.error('Could not decline it.');
          }
          setDeclineSponsor(null);
        }}
      />

      {/* Create */}
      {showNew && (
        <div className="bg-white border border-gray-200 rounded-xl p-5 mb-8">
          <div className="grid sm:grid-cols-2 gap-3 mb-3">
            <div>
              <label className="block text-xs font-bold text-gray-900 mb-1" htmlFor="c-start">Starts on</label>
              <input id="c-start" type="date" value={startDate} min={todayISO()} onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-900 mb-1" htmlFor="c-time">Start time (your time zone)</label>
              <input id="c-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-900 mb-1" htmlFor="c-end">Ends on (deadline)</label>
              <input id="c-end" type="date" value={endDate} min={minEndDate(startDate)} onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-900 mb-1" htmlFor="c-count">Number of projects <span className="font-normal text-gray-500">(1 or more)</span></label>
              <input id="c-count" type="number" min="1" max="30" value={count} onChange={(e) => setCount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-900 mb-1" htmlFor="c-team">People per project <span className="font-normal text-gray-500">(including the lead, 2 or more)</span></label>
              <input id="c-team" type="number" min="2" max="20" value={teamSize} onChange={(e) => setTeamSize(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
            </div>
          </div>
          <fieldset className="mb-3">
            <legend className="block text-xs font-bold text-gray-900 mb-1">Type</legend>
            <div className="flex gap-2">
              {[[false, 'Free cohort'], [true, 'Paid cohort (paid by She Model Tech)']].map(([v, l]) => (
                <button key={l} type="button" aria-pressed={isPaid === v} onClick={() => setIsPaid(v)}
                  className={`text-sm font-semibold px-3 py-1.5 rounded-full border ${isPaid === v ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-300 text-gray-700'}`}>{l}</button>
              ))}
            </div>
          </fieldset>
          {isPaid && (
            <div className="mb-3">
              <label className="block text-xs font-bold text-gray-900 mb-1" htmlFor="c-pay">Pay per person (USD) <span className="font-normal text-gray-500">(paid by She Model Tech on completion)</span></label>
              <input id="c-pay" type="number" min="1" value={payPerPerson} onChange={(e) => setPayPerPerson(e.target.value)} placeholder="e.g. 300"
                className="w-40 px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
            </div>
          )}
          <p className="text-gray-500 text-xs mb-3 leading-relaxed">
            Everyone in the cohort starts at the same time and finishes on the same deadline. Leads can’t change these
            dates; they can request extra time, which you approve. On a paid cohort, leads can’t change anything in the
            project (content, roles, skills, or people needed). Lead applications stay open on each project until a
            lead is assigned. The cohort’s projects are created as drafts: only staff see them until you press Publish.
          </p>
          <button
            onClick={create}
            disabled={busy === 'create' || !startDate}
            className="bg-gray-900 hover:bg-gray-800 disabled:bg-gray-200 text-white font-semibold text-sm px-5 py-2.5 rounded-lg"
          >
            {busy === 'create' ? 'Creating…' : 'Create cohort'}
          </button>
        </div>
      )}

      {cohorts.length === 0 && (
        <EmptyState compact title="No cohorts yet" subtitle="Create one to get started." />
      )}

      {/* Cohorts */}
      <div className="space-y-4">
        {cohorts.map(({ cohort, projects, stats }) => {
          const drafts = projects.filter((p) => p.isActive === false).length;
          const led = projects.filter((p) => p.leadConfirmed).length;
          const daysLeft = daysUntil(cohort.endDate);

          return (
            <div key={cohort.id} className="bg-white border border-gray-200 rounded-xl p-5">
              <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
                <div>
                  <h2 className="font-bold text-gray-900">{cohort.name}</h2>
                  <p className="text-gray-500 text-xs">
                    {cohort.startDate}{cohort.startAt ? ` ${new Date(cohort.startAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''} → {cohort.endDate}
                    {cohort.isPaid ? ` · Paid ($${cohort.payPerPerson || 0} per person)` : ' · Free'}
                    {cohort.sponsor?.name ? ` · Sponsored by ${cohort.sponsor.name}` : ''}
                    {daysLeft !== null &&
                      cohort.status === COHORT_STATUS.BUILDING &&
                      ` · ${daysLeft} days left`}
                  </p>
                </div>
                <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-pink-100 text-pink-700 uppercase">
                  {PHASES.find((p) => p.id === cohort.status)?.label || cohort.status}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 border-y border-gray-100 mb-3">
                <Stat label="Projects" value={projects.length} />
                <Stat label="With a lead" value={`${led}/${projects.length}`} />
                <Stat
                  label="Members"
                  value={stats?.memberCount ?? ' - '}
                  onClick={projects.length ? () => showMembers(cohort, projects) : undefined}
                />
                <Stat
                  label="Completed"
                  value={stats ? `${stats.completed} (${stats.completionRate}%)` : ' - '}
                />
              </div>

              <div className="flex flex-wrap gap-2 mb-3">
                {(projects.length === 0 || addMore[cohort.id]) ? (
                  <span className="inline-flex items-center gap-2 rounded-lg border border-gray-200 px-2 py-1">
                  <label htmlFor={`gen-${cohort.id}`} className="text-xs font-semibold text-gray-700">
                    {projects.length === 0 ? 'Projects to create' : 'Add projects'} <span className="font-normal text-gray-500">(1 or more)</span>
                  </label>
                  <input
                    id={`gen-${cohort.id}`}
                    type="number"
                    min="1"
                    max="30"
                    value={genCount[cohort.id] ?? (projects.length === 0 ? cohort.projectCount || 1 : 1)}
                    onChange={(e) => setGenCount((g) => ({ ...g, [cohort.id]: e.target.value }))}
                    className="w-16 px-2 py-1 rounded-md border border-gray-300 text-sm"
                  />
                  <button
                    onClick={() => generate(cohort, genCount[cohort.id] ?? (projects.length === 0 ? cohort.projectCount || 1 : 1), projects.length)}
                    disabled={busy === cohort.id || Number(genCount[cohort.id] ?? 1) < 1}
                    className="bg-gray-900 hover:bg-gray-800 disabled:bg-gray-200 text-white text-xs font-semibold px-3 py-1.5 rounded-md"
                  >
                    {busy === cohort.id ? 'Generating…' : 'Generate'}
                  </button>
                </span>
                ) : (
                  <button type="button" onClick={() => setAddMore((m) => ({ ...m, [cohort.id]: true }))} className="text-gray-500 hover:text-gray-900 text-xs font-semibold px-2">
                    Add more projects
                  </button>
                )}
                {drafts > 0 && (
                  <button
                    onClick={() => reveal(cohort, projects)}
                    disabled={busy === cohort.id}
                    className="bg-pink-600 hover:bg-pink-700 disabled:bg-gray-200 text-white text-xs font-semibold px-4 py-2 rounded-lg"
                  >
                    Publish {drafts} project{drafts === 1 ? '' : 's'}
                  </button>
                )}
                <Link
                  to="/admin/projects?view=applications"
                  className="bg-white border border-gray-300 hover:bg-gray-50 text-gray-900 text-xs font-semibold px-4 py-2 rounded-lg"
                >
                  Applications
                </Link>
                {projects.length > 0 && (
                  <button
                    onClick={() => setOpenCohort(openCohort === cohort.id ? null : cohort.id)}
                    className="bg-white border border-gray-300 hover:bg-gray-50 text-gray-900 text-xs font-semibold px-4 py-2 rounded-lg"
                  >
                    {openCohort === cohort.id ? 'Hide' : `Review ${projects.length} brief${projects.length === 1 ? '' : 's'}`}
                  </button>
                )}
                <button
                  onClick={() => {
                    setEditingCohort(cohort.id);
                    setCohortDraft({ name: cohort.name, startDate: cohort.startDate, endDate: cohort.endDate, startTime: cohort.startAt ? new Date(cohort.startAt).toTimeString().slice(0, 5) : '09:00', isPaid: !!cohort.isPaid, payPerPerson: cohort.payPerPerson || '', teamSize: cohort.teamSize || '' });
                  }}
                  className="text-gray-500 hover:text-gray-800 text-xs font-semibold px-2 py-2"
                >
                  Edit cohort
                </button>

                <button
                  onClick={() => removeCohort(cohort)}
                  disabled={busy === cohort.id}
                  className="text-gray-400 hover:text-red-600 text-xs font-semibold px-2 py-2"
                >
                  Delete
                </button>
              </div>

              {/* Edit cohort dates. Moving the start date recomputes the whole
                  schedule AND pushes the new deadline onto every project, so
                  reminders and grace never fire on stale dates. */}
              {!cohort.isPaid && !['building', 'grace', 'complete'].includes(cohort.status) && proposals.length > 0 && (
                <div className="mb-3 rounded-lg border border-pink-200 bg-pink-50/50 p-3">
                  <p className="text-xs font-bold text-gray-900 mb-2">Member proposals you can add ({proposals.length})</p>
                  <ul className="space-y-2">
                    {proposals.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 bg-white border border-gray-200 rounded-lg px-3 py-2">
                        <span className="text-sm">
                          <span className="font-semibold text-gray-900">{p.title}</span>
                          <span className="text-gray-500"> · proposed by {p.name}</span>
                        </span>
                        <button
                          onClick={() => addProposal(p, cohort)}
                          disabled={busy === cohort.id}
                          className="text-xs font-semibold bg-pink-600 hover:bg-pink-700 text-white px-3 py-1.5 rounded-lg disabled:opacity-50"
                        >
                          Add to this cohort (she leads)
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-gray-500 mt-2">Added proposals count on top of the projects you generate, and take this cohort’s dates.</p>
                </div>
              )}

              {editingCohort === cohort.id && (
                <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 mb-3">
                  <div className="flex flex-wrap gap-2 mb-2">
                    <input
                      value={cohortDraft.name}
                      onChange={(e) => setCohortDraft((d) => ({ ...d, name: e.target.value }))}
                      className="flex-1 min-w-[10rem] px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500"
                    />
                    <label className="text-xs text-gray-600">Starts
                      <input type="date" value={cohortDraft.startDate} min={minStartDate(cohort.startDate)}
                        onChange={(e) => setCohortDraft((d) => ({ ...d, startDate: e.target.value }))}
                        className="block px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
                    </label>
                    <label className="text-xs text-gray-600">Start time
                      <input type="time" value={cohortDraft.startTime || '09:00'}
                        onChange={(e) => setCohortDraft((d) => ({ ...d, startTime: e.target.value }))}
                        className="block px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
                    </label>
                    <label className="text-xs text-gray-600">Ends (deadline)
                      <input type="date" value={cohortDraft.endDate || ''} min={minEndDate(cohortDraft.startDate)}
                        onChange={(e) => setCohortDraft((d) => ({ ...d, endDate: e.target.value }))}
                        className="block px-3 py-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500" />
                    </label>
                  </div>
                  <label className="flex items-center gap-2 mb-2 text-xs font-semibold text-gray-700">People per project <span className="font-normal text-gray-500">(including the lead)</span>
                    <input type="number" min="2" max="20" value={cohortDraft.teamSize || ''} onChange={(e) => setCohortDraft((d) => ({ ...d, teamSize: e.target.value }))}
                      className="w-20 px-2 py-1.5 rounded-lg border border-gray-300 text-sm" />
                  </label>
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <span className="text-xs font-semibold text-gray-700">Type</span>
                    {[[false, 'Free'], [true, 'Paid by She Model Tech']].map(([v, l]) => (
                      <button key={l} type="button" aria-pressed={!!cohortDraft.isPaid === v} onClick={() => setCohortDraft((d) => ({ ...d, isPaid: v }))}
                        className={`text-xs font-semibold px-3 py-1.5 rounded-full border ${!!cohortDraft.isPaid === v ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-300 text-gray-700'}`}>{l}</button>
                    ))}
                    {cohortDraft.isPaid && (
                      <label className="text-xs text-gray-600 flex items-center gap-1.5">Pay per person (USD)
                        <input type="number" min="1" value={cohortDraft.payPerPerson || ''} onChange={(e) => setCohortDraft((d) => ({ ...d, payPerPerson: e.target.value }))}
                          className="w-24 px-2 py-1.5 rounded-lg border border-gray-300 text-sm" />
                      </label>
                    )}
                  </div>
                  <p className="text-gray-500 text-[11px] mb-2">
                    Free or paid can be changed until members join a project. Changing these dates moves every project in this cohort. Extra time you’ve approved for a project is
                    kept on top of the new deadline.
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => saveCohort(cohort)}
                      disabled={busy === cohort.id}
                      className="bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold px-4 py-2 rounded-lg"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setEditingCohort(null)}
                      className="text-gray-500 text-xs px-2"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Six-track coverage across the cohort's projects. */}
              {openCohort === cohort.id && projects.length > 0 && (() => {
                const covered = new Set(['mentorship']);
                projects.forEach((pr) => ((pr.teamRoles && pr.teamRoles.length ? pr.teamRoles : pr.proposedRoles) || []).forEach((r) => covered.add(roleTrack(r))));
                const missing = BADGE_TRACKS.filter((t) => !covered.has(t.key));
                return (
                  <p className={`text-xs mb-2 ${missing.length ? 'text-red-700' : 'text-gray-600'}`}>
                    <strong>Tracks covered:</strong>{' '}
                    {BADGE_TRACKS.map((t) => `${t.name}${covered.has(t.key) ? ' ✓' : ' ✗'}`).join(' · ')}
                    {missing.length ? ` Missing ${missing.map((t) => t.name).join(', ')}: add a project or a bigger team.` : ''}
                  </p>
                );
              })()}

              {/* Brief review: edit a weak brief before it goes live. */}
              {openCohort === cohort.id && (
                <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 mb-3">
                  {projects.map((pr) => (
                    <div key={pr.id} className="p-3">
                      {editingProject === pr.id ? (
                        <>
                          <input
                            value={draft.projectTitle}
                            onChange={(e) =>
                              setDraft((d) => ({ ...d, projectTitle: e.target.value }))
                            }
                            className="w-full px-3 py-2 mb-2 rounded-lg border border-gray-300 text-sm font-semibold outline-none focus:border-pink-500"
                          />
                          <textarea
                            value={draft.projectDescription}
                            onChange={(e) =>
                              setDraft((d) => ({ ...d, projectDescription: e.target.value }))
                            }
                            rows={5}
                            className="w-full px-3 py-2 mb-2 rounded-lg border border-gray-300 text-sm outline-none focus:border-pink-500 resize-y"
                          />
                          <label className="flex items-center gap-2 mb-2 text-xs font-semibold text-gray-700">
                            People on this project <span className="font-normal text-gray-500">(including the lead)</span>
                            <input type="number" min="2" max="20" value={draft.teamSize || ''} onChange={(e) => setDraft((d) => ({ ...d, teamSize: e.target.value }))}
                              className="w-20 px-2 py-1.5 rounded-lg border border-gray-300 text-sm" />
                          </label>
                          <div className="flex gap-2">
                            <button
                              onClick={() => saveProject(pr)}
                              disabled={busy === pr.id}
                              className="bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold px-4 py-2 rounded-lg"
                            >
                              Save brief
                            </button>
                            <button
                              onClick={() => setEditingProject(null)}
                              className="text-gray-500 text-xs px-2"
                            >
                              Cancel
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-3 flex-wrap">
                            <div className="min-w-0">
                              <p className="font-semibold text-gray-900 text-sm">
                                <Link to={`/projects/${pr.id}`} target="_blank" rel="noopener noreferrer" className="hover:underline" title="Open this exact project in a new tab">
                                  {pr.projectTitle || pr.title}
                                </Link>
                              </p>
                              {sameNameElsewhere(pr).length > 0 && (
                                <p className="text-red-700 text-[11px] font-semibold">
                                  Same name as a project in {[...new Set(sameNameElsewhere(pr).map((x) => x.cohortName))].join(', ')}. Rename it with Edit.
                                </p>
                              )}
                              <p className="text-gray-400 text-[11px]">
                                {pr.industryTrack}
                                {pr.isActive === false ? ' · hidden' : ' · live'}
                                {pr.leadConfirmed ? ` · led by ${pr.submitterName}` : ''}
                                {pr.maxTeamSize ? ` · ${pr.maxTeamSize} people` : ''}
                                {pr.members?.length ? ` · ${pr.members.length} members` : ''}
                                {pr.status ? ` · ${String(pr.status).replace(/_/g, ' ')}` : ''}
                                {` · ID ${pr.id.slice(0, 6)}`}
                              </p>
                            </div>
                            <div className="flex gap-2 shrink-0">
                              <button
                                onClick={() => {
                                  setEditingProject(pr.id);
                                  setDraft({
                                    teamSize: pr.maxTeamSize || '',
                                    projectTitle: pr.projectTitle || pr.title || '',
                                    projectDescription:
                                      pr.projectDescription || pr.description || '',
                                  });
                                }}
                                className="text-pink-600 hover:underline text-xs font-semibold"
                              >
                                Edit
                              </button>
                              <button
                                onClick={() => removeProject(pr)}
                                disabled={busy === pr.id}
                                className="text-gray-400 hover:text-red-600 text-xs font-semibold"
                                title={hasTeam(pr) ? 'Has a lead or members: taken out of the cohort, not deleted' : 'Delete this project'}
                              >
                                {hasTeam(pr) ? 'Remove from cohort' : 'Delete'}
                              </button>
                            </div>
                          </div>
                          <p className="text-gray-600 text-xs mt-1.5 line-clamp-3">
                            {pr.projectDescription || pr.description}
                          </p>
                          {((pr.teamRoles && pr.teamRoles.length ? pr.teamRoles : pr.proposedRoles) || []).length > 0 && (
                            <p className="text-gray-500 text-[11px] mt-1">
                              Roles: {((pr.teamRoles && pr.teamRoles.length ? pr.teamRoles : pr.proposedRoles) || [])
                                .map((r) => `${r.role}${Number(r.count) > 1 ? ` ×${r.count}` : ''} (${trackByKey(roleTrack(r))?.name || 'track'})`)
                                .join(' · ')}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {drafts > 0 && (
                <p className="text-gray-800 text-xs mb-3">
                  {drafts} project{drafts === 1 ? ' is' : 's are'} still hidden. Read the briefs
                  before publishing, a weak brief costs a team six weeks.
                </p>
              )}

              {/* Phase control */}
              <details>
                <summary className="text-gray-500 text-xs cursor-pointer hover:text-gray-700">
                  Change phase
                </summary>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {PHASES.map((ph) => (
                    <button
                      key={ph.id}
                      onClick={() => advance(cohort, ph.id)}
                      disabled={busy === cohort.id || cohort.status === ph.id}
                      title={ph.hint}
                      className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition-all ${
                        cohort.status === ph.id
                          ? 'bg-pink-100 border-pink-300 text-pink-700'
                          : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      {ph.label}
                    </button>
                  ))}
                </div>
              </details>
            </div>
          );
        })}
      </div>
      {memberView && <PeopleListModal {...memberView} onClose={() => setMemberView(null)} />}
    </div>
  );
};

const Stat = ({ label, value, onClick }) => (onClick ? (
  <button type="button" onClick={onClick} className="text-left group" title={`See the ${label.toLowerCase()}`}>
    <p className="text-gray-400 text-[10px] uppercase tracking-wide font-bold">{label}</p>
    <p className="text-pink-700 text-sm font-semibold group-hover:underline">{value} <span className="text-xs font-normal">· See who</span></p>
  </button>
) : (
  <div>
    <p className="text-gray-400 text-[10px] uppercase tracking-wide font-bold">{label}</p>
    <p className="text-gray-900 text-sm font-semibold">{value}</p>
  </div>
));

export default CohortManager;
