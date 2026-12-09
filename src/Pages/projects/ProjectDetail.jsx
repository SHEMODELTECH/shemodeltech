// src/Pages/projects/ProjectDetail.jsx - View Single Project

import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import Navbar from '../../components/Navbar';
import {
  doc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  serverTimestamp,
  updateDoc,
  increment,
} from 'firebase/firestore';
import { db } from '../../firebase/config';
import { toast } from 'react-toastify';
import { notifyNewApplicationToOwner } from '../../utils/emailNotifications';
import { sendPush } from '../../utils/pushNotifications';
import { checkRoleEligibility } from '../../utils/roleEligibility';
import { checkProfileComplete } from '../../utils/profileCompletion';
import ProjectPayBadge from '../../components/ProjectPayBadge';
import { formatMoney, getPayRangeLabel } from '../../utils/paidProjects';
import { canApplyToCompanyCohort } from '../../utils/companyCohorts';
import { assignAsLead } from '../../utils/leadApplications';
import PaymentAgreement, { AGREEMENT_VERSION } from '../../components/PaymentAgreement';
import { BADGE_TRACKS, roleTrack, trackByKey, trackStanding } from '../../config/badgeTracks';
import { levelGuide, isStretch } from '../../utils/projectTemplates';
import TeamStrength from '../../components/TeamStrength';
import { dobFields } from '../../utils/age';
import { writeErrorMessage } from '../../utils/emailVerification';
import { addInterest, isInterested, recordLeadIntent } from '../../utils/projectInterest';
import { ShareDialogButton, shareUrl } from '../../components/ShareButtons';
import StaffProjectControls from '../../components/admin/StaffProjectControls';
import { isUnpublished } from '../../utils/projectPublishing';

const industryTracks = [
  { value: 'healthcare', label: 'Healthcare / Medical' },
  { value: 'finance', label: 'Finance / Fintech' },
  { value: 'education', label: 'Education' },
  { value: 'ecommerce', label: 'E-commerce' },
  { value: 'entertainment', label: 'Entertainment / Media' },
  { value: 'government', label: 'Government' },
  { value: 'technology', label: 'Technology / Software / SaaS' },
  { value: 'cybersecurity', label: 'Cybersecurity' },
  { value: 'transportation', label: 'Transportation / Logistics' },
  { value: 'realestate', label: 'Real Estate / PropTech' },
  { value: 'energy', label: 'Energy / Utilities' },
  { value: 'agriculture', label: 'Agriculture / AgTech' },
  { value: 'manufacturing', label: 'Manufacturing / Industrial' },
  { value: 'legal', label: 'Legal Tech' },
  { value: 'nonprofit', label: 'Non-Profit / Social Impact' },
  { value: 'travel', label: 'Travel / Hospitality' },
  { value: 'sports', label: 'Sports / Fitness' },
  { value: 'food', label: 'Food / Beverage' },
  { value: 'fashion', label: 'Fashion / Retail' },
  { value: 'construction', label: 'Construction / Infrastructure' },
  { value: 'marketing', label: 'Marketing / Advertising' },
];

const getIndustryLabel = (val) => industryTracks.find((t) => t.value === val)?.label || val;

const formatTimeline = (t) =>
  ({
    '1-week': '1 Week',
    '2-weeks': '2 Weeks',
    '1-month': '1 Month',
    '2-3-months': '2-3 Months',
    '3-6-months': '3-6 Months',
    '6-months-plus': '6+ Months',
    flexible: 'Flexible',
  })[t] || t;

const ProjectDetail = () => {
  const { projectId } = useParams();
  const { currentUser } = useAuth();
  const navigate = useNavigate();

  const [project, setProject] = useState(null);
  const [roleFill, setRoleFill] = useState({});
  const [loading, setLoading] = useState(true);
  const [hasApplied, setHasApplied] = useState(false);
  const [myApp, setMyApp] = useState(null); // my application (to change my badge track)
  const [interested, setInterested] = useState(false); // asked to hear when roles open
  const [joinChoice, setJoinChoice] = useState(false); // "Join": lead it, or join the team
  const joinTeam = async () => {
    setJoinChoice(false);
    try {
      await addInterest(projectId, currentUser, memberProfile?.displayName);
      setInterested(true);
      toast.success("You're on the list. We'll notify you when roles open.");
    } catch (e) {
      toast.error('Could not save that.');
    }
  };
  useEffect(() => {
    if (currentUser && projectId) isInterested(projectId, currentUser.uid).then(setInterested).catch(() => {});
  }, [currentUser, projectId]);
  const [wasRejected, setWasRejected] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [isMember, setIsMember] = useState(false);

  // Application form state
  const [showApplyForm, setShowApplyForm] = useState(false);
  const [applyForm, setApplyForm] = useState({
    role: '',
    badgeTrack: '', // the ONE badge track this project counts toward
    skills: '',
    message: '',
    portfolioUrl: '',
    linkedinUrl: '',
  });
  const [submittingApp, setSubmittingApp] = useState(false);
  const [agreementOpen, setAgreementOpen] = useState(false);
  const [agreementFor, setAgreementFor] = useState('role'); // 'role' | 'lead'
  const [memberProfile, setMemberProfile] = useState(null);

  useEffect(() => {
    if (currentUser) {
      getDoc(doc(db, 'users', currentUser.uid))
        .then((snap) => setMemberProfile(snap.exists() ? snap.data() : {}))
        .catch(() => setMemberProfile({}));
    }
  }, [currentUser]);

  useEffect(() => {
    const fetchProject = async () => {
      try {
        const snap = await getDoc(doc(db, 'projects', projectId));
        if (snap.exists()) {
          const data = { id: snap.id, ...snap.data() };
          setProject(data);
          // Count approved members per role (for the "X of N filled" soft-cap display).
          try {
            const approvedSnap = await getDocs(
              query(
                collection(db, 'project_applications'),
                where('projectId', '==', projectId),
                where('status', '==', 'approved')
              )
            );
            const fill = {};
            approvedSnap.docs.forEach((d) => {
              const r = d.data().role;
              if (r) fill[r] = (fill[r] || 0) + 1;
            });
            setRoleFill(fill);
          } catch (e) {
            /* non-blocking */
          }
          if (currentUser) {
            setIsOwner(
              data.submitterId === currentUser.uid || data.submitterEmail === currentUser.email
            );
            const membersList = data.members || [];
            // A user is a member if their uid OR email is in the members array, or they own it.
            const memberByArray =
              membersList.includes(currentUser.uid) || membersList.includes(currentUser.email);
            // Check their applications for this project.
            const appQuery = query(
              collection(db, 'project_applications'),
              where('projectId', '==', projectId),
              where('applicantEmail', '==', currentUser.email)
            );
            const appSnap = await getDocs(appQuery);
            const apps = appSnap.docs.map((d) => d.data());
            const mine = appSnap.docs.find((d) => ['approved', 'submitted', 'pending'].includes(d.data().status));
            setMyApp(mine ? { id: mine.id, ...mine.data() } : null);
            const approvedApp = apps.some((a) => a.status === 'approved');
            const pendingApp = apps.some((a) => a.status === 'submitted' || a.status === 'pending');
            const rejectedApp = apps.some((a) => a.status === 'rejected') && !approvedApp;

            const member =
              memberByArray ||
              approvedApp ||
              data.submitterId === currentUser.uid ||
              data.submitterEmail === currentUser.email;
            setIsMember(member);
            // "Applied" should only show while genuinely pending - not once approved.
            setHasApplied(pendingApp && !member);
            setWasRejected(rejectedApp && !member);
          }
        }
      } catch (err) {
        console.error('Error fetching project:', err);
      }
      setLoading(false);
    };
    fetchProject();
  }, [projectId, currentUser]);

  // Leads are SELECTED after an interview, not claimed first-come. Clicking
  // through takes the member to the cohort application form where she ranks
  // up to 3 projects. (The old behaviour auto-confirmed whoever clicked
  // first, which in a cohort means one flaky lead can sink a whole team's
  // eight weeks, with no way to choose between two good candidates.)
  // A woman who has already applied should not be invited to apply again -
  // she cannot tell whether her first application went through, and applying
  // twice is blocked at the data layer anyway, so the button would only ever
  // produce an error.
  const [myLeadApp, setMyLeadApp] = useState(null);

  useEffect(() => {
    if (!currentUser || !project) return;
    let dead = false;
    // Lead applications are rolling: look for this member's application that
    // is still waiting for a decision.
    getDocs(query(collection(db, 'lead_applications'), where('applicantUid', '==', currentUser.uid)))
      .then((snap) => {
        if (dead || snap.empty) return;
        const live = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .find((a) => ['submitted', 'interview_scheduled'].includes(a.status));
        setMyLeadApp(live || null);
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [currentUser, project]);

  const handleApplyToLead = async (agreement = null) => {
    if (!currentUser) {
      navigate('/login');
      return;
    }

    // Company accounts cannot lead collaborative projects - they hire teams
    // by posting paid projects instead.
    if (memberProfile?.isCompany) {
      toast.error(
        "Company accounts can't lead projects. Post a job to hire instead."
      );
      return;
    }

    // Everyone joining a project has told us their age group (checked by the database too).
    if (!memberProfile?.ageGroup) {
      toast.error('Please tell us your age group first. Refresh the page to answer the quick question.');
      return;
    }

    // Leading a paid project is paid work: 18 and older only.
    if (project.isPaid && memberProfile?.isMinor) {
      toast.error('Paid projects are for members 18 and older. Free projects are open to you.');
      return;
    }
    if (project.isPaid && !memberProfile?.adultConfirmedAt && !agreement) {
      setAgreementFor('lead');
      setAgreementOpen(true);
      return;
    }
    if (agreement) {
      const { dob: leadDob, ...leadPayout } = agreement;
      await updateDoc(doc(db, 'users', currentUser.uid), {
        adultConfirmedAt: serverTimestamp(),
        payout: { ...leadPayout, updatedAt: new Date().toISOString() },
        ...(leadDob && !memberProfile?.dateOfBirth ? dobFields(leadDob) : {}),
      }).catch(() => {});
      setMemberProfile((p) => ({ ...(p || {}), adultConfirmedAt: new Date(), payout: agreement }));
    }

    // A complete profile is required, but there is NO badge gate to lead -
    // leading is itself a skill-building path open to anyone.
    const profileStatus = checkProfileComplete(memberProfile);
    if (!profileStatus.complete) {
      toast.error('Please complete your profile before applying to lead.');
      navigate('/settings?tab=profile');
      return;
    }

    recordLeadIntent(projectId, currentUser, memberProfile?.displayName);
    navigate(`/apply-to-lead?project=${projectId}`);
  };

  // The cohort's creator (She Model Tech staff) takes the lead directly.
  const leadItMyself = async () => {
    if (!window.confirm('Lead this project yourself? You will become its lead and can set up the team.')) return;
    setSubmittingApp(true);
    try {
      const ref = await addDoc(collection(db, 'lead_applications'), {
        cohortId: 'rolling',
        applicantUid: currentUser.uid,
        applicantName: currentUser.displayName || currentUser.email,
        applicantEmail: currentUser.email,
        applicantPhoto: currentUser.photoURL || null,
        rankedProjectIds: [projectId],
        pitch: 'Created this cohort and is leading this project directly.',
        experience: null,
        availabilityHours: null,
        status: 'submitted',
        interviewScheduledAt: null,
        meetLink: null,
        reviewerNotes: null,
        decidedBy: null,
        decidedAt: null,
        assignedProjectId: null,
        createdAt: serverTimestamp(),
      });
      await assignAsLead({
        appId: ref.id,
        projectId,
        applicant: { id: ref.id, applicantUid: currentUser.uid, applicantName: currentUser.displayName || currentUser.email, applicantEmail: currentUser.email },
        reviewer: currentUser,
      });
      toast.success('You’re now leading this project. Set up your team next.');
      navigate(`/projects/${projectId}/setup`);
    } catch (e) {
      toast.error(e.message || 'Could not make you the lead.');
    }
    setSubmittingApp(false);
  };

  const handleApply = async (agreement = null) => {
    if (!currentUser) {
      navigate('/login');
      return;
    }

    // Company accounts cannot apply to any project (free or paid) and never
    // earn badges - they hire teams by posting paid projects instead.
    if (memberProfile?.isCompany) {
      toast.error(
        "Company accounts can't apply to projects. Post a job to hire instead."
      );
      return;
    }

    // Paid work from companies: members need at least one earned badge (and to be 18+).
    if (project.isCompanyPost) {
      const gate = await canApplyToCompanyCohort(currentUser.uid, { email: currentUser.email });
      if (!gate.allowed) {
        toast.error(gate.reason || 'Paid company projects are open to members with at least one earned badge.');
        return;
      }
    }

    // Require a complete profile before joining a project
    const profileStatus = checkProfileComplete(memberProfile);
    if (!profileStatus.complete) {
      toast.error('Please complete your profile before applying to a project.');
      navigate('/settings?tab=profile');
      return;
    }

    if (!applyForm.role) {
      toast.error('Please select a role');
      return;
    }
    if (!applyForm.badgeTrack) {
      toast.error(project.isPaid ? 'Choose the badge track that fits you for this role.' : 'Choose the badge track this project counts toward.');
      return;
    }
    if (!applyForm.skills.trim()) {
      toast.error('Please list your relevant skills');
      return;
    }

    // Every role is open to every level (the level is a guide). This records the
    // role's track and the member's current level in it.
    const selectedRole = (project.teamRoles || []).find((r) => r.role === applyForm.role);
    const eligibility = checkRoleEligibility(memberProfile, selectedRole);

    // Everyone joining a project has told us their age group (checked by the database too).
    if (!memberProfile?.ageGroup) {
      toast.error('Please tell us your age group first. Refresh the page to answer the quick question.');
      return;
    }

    // Paid projects are for members 18 and older: confirm age and payment details first.
    if (project.isPaid) {
      if (memberProfile?.isMinor) {
        toast.error('Paid projects are for members 18 and older. Free projects are open to you.');
        return;
      }
      if (!agreement) {
        setAgreementFor('role');
        setAgreementOpen(true);
        return;
      }
    }

    setSubmittingApp(true);
    try {
      if (agreement) {
        // Save the date of birth once (age is worked out from it each time).
        const { dob, ...payoutDetails } = agreement;
        await updateDoc(doc(db, 'users', currentUser.uid), {
          adultConfirmedAt: serverTimestamp(),
          payout: { ...payoutDetails, updatedAt: new Date().toISOString() },
          ...(dob && !memberProfile?.dateOfBirth ? dobFields(dob) : {}),
        });
      }
      await addDoc(collection(db, 'project_applications'), {
        projectId,
        projectTitle: project.projectTitle,
        applicantUid: currentUser.uid,
        applicantEmail: currentUser.email,
        applicantName: currentUser.displayName || currentUser.email,
        applicantPhoto: currentUser.photoURL || null,
        role: applyForm.role,
        badgeTrack: applyForm.badgeTrack,
        roleExperienceLevel: selectedRole?.experienceLevel || 'any-level',
        applicantBadgeLevel: eligibility.current || 'None',
        badgeCategory: eligibility.category,
        // Paid projects: the pay for this role is locked onto the application
        // at apply time - this is the source of truth for the member's
        // pending/earned amounts on their Account page.
        isPaid: !!project.isPaid,
        payAmount: project.isPaid ? Number(selectedRole?.payAmount) || 0 : 0,
        payCurrency: project.payCurrency || 'USD',
        skills: applyForm.skills.trim(),
        message: applyForm.message.trim() || null,
        portfolioUrl: applyForm.portfolioUrl.trim() || null,
        linkedinUrl: applyForm.linkedinUrl.trim() || null,
        status: 'submitted',
        ...(agreement ? { paymentAgreement: { method: agreement.method, email: agreement.email, country: agreement.country, version: AGREEMENT_VERSION, acceptedAt: new Date().toISOString() } } : {}),
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'projects', projectId), { applicationCount: increment(1) });
      setHasApplied(true);
      setShowApplyForm(false);
      toast.success('Application submitted!');

      // Notify project owner about new application
      try {
        // In-app notification
        if (project.submitterId) {
          await addDoc(collection(db, 'notifications'), {
            userId: project.submitterId,
            type: 'project_application',
            message: `${currentUser.displayName || currentUser.email} applied to "${project.projectTitle}" as ${applyForm.role}`,
            projectId,
            projectTitle: project.projectTitle,
            mentionedByName: currentUser.displayName || currentUser.email,
            mentionedByPhoto: currentUser.photoURL || null,
            isRead: false,
            createdAt: serverTimestamp(),
          });
          // Push to owner (non-blocking)
          sendPush({
            recipientUid: project.submitterId,
            title: 'New project application',
            body: `${currentUser.displayName || currentUser.email} applied to "${project.projectTitle}" as ${applyForm.role}`,
            link: '/projects/owner-dashboard',
          });
        }
        // Email notification
        await notifyNewApplicationToOwner({
          projectId, // the server finds the lead and your application from this
          projectOwnerEmail: project.submitterEmail || project.contactEmail,
          projectOwnerName: project.contactName || project.submitterName,
          applicantName: currentUser.displayName || currentUser.email,
          applicantEmail: currentUser.email,
          projectTitle: project.projectTitle,
          role: applyForm.role,
          skills: applyForm.skills.trim(),
          message: applyForm.message.trim() || '',
        });
      } catch (emailErr) {
        console.error('Notification failed (non-blocking):', emailErr);
      }
    } catch (err) {
      console.error('Error applying:', err);
      toast.error(writeErrorMessage(err, 'Failed to submit application'));
    }
    setSubmittingApp(false);
  };

  const inputClass =
    'w-full bg-gray-100 border border-gray-200 rounded-xl px-4 py-3 min-h-[44px] text-gray-900 placeholder-gray-400 focus:border-pink-500 focus:outline-none text-sm transition-all';

  if (loading) {
    return (
      <>
        <div
          className="min-h-screen flex items-center justify-center"
          style={{ backgroundColor: '#ffffff' }}
        >
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-pink-500"></div>
        </div>
      </>
    );
  }

  // Unpublished: only She Model Tech staff can open it. Wait for the role
  // before deciding, so staff don't see a flash of "not available".
  const staffViewer = ['admin', 'editor'].includes(memberProfile?.role);
  if (project && isUnpublished(project) && currentUser && memberProfile === null) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#ffffff' }}>
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-pink-500"></div>
      </div>
    );
  }
  if (project && isUnpublished(project) && !staffViewer) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4" style={{ backgroundColor: '#ffffff' }}>
        <div className="text-center max-w-md">
          <p className="text-gray-900 text-lg font-bold mb-2">This project is no longer available</p>
          <p className="text-gray-500 text-sm mb-4">
            She Model Tech has taken it down for now. If you were on the team or applied, your place is kept and we'll let you know if it comes back.
          </p>
          <Link to="/projects" className="text-pink-600 hover:text-pink-500 font-semibold text-sm">
            Browse other projects
          </Link>
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <>
        <div
          className="min-h-screen flex items-center justify-center"
          style={{ backgroundColor: '#ffffff' }}
        >
          <div className="text-center">
            <p className="text-gray-900 text-lg font-bold mb-4">Project not found</p>
            <Link
              to="/projects"
              className="text-pink-600 hover:text-pink-500 font-semibold text-sm"
            >
              Back to Projects
            </Link>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {joinChoice && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setJoinChoice(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="join-h" onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-white rounded-2xl p-5 shadow-xl">
            <h2 id="join-h" className="text-lg font-bold text-gray-900">How would you like to join?</h2>
            <p className="text-sm text-gray-500 mt-1">{project?.projectTitle}</p>
            <div className="mt-4 space-y-2">
              <button type="button" onClick={() => { setJoinChoice(false); handleApplyToLead(); }}
                className="w-full text-left rounded-xl border border-gray-200 hover:border-pink-400 hover:bg-pink-50 p-4">
                <span className="block font-semibold text-gray-900">Lead this project</span>
                <span className="block text-xs text-gray-500 mt-0.5">Apply to lead. She Model Tech reviews lead applications and may invite you to a short chat.</span>
              </button>
              <button type="button" onClick={joinTeam} disabled={interested}
                className="w-full text-left rounded-xl border border-gray-200 hover:border-pink-400 hover:bg-pink-50 p-4 disabled:opacity-60">
                <span className="block font-semibold text-gray-900">{interested ? '✓ On the list to join the team' : 'Join the team'}</span>
                <span className="block text-xs text-gray-500 mt-0.5">Be a collaborator. We'll notify you when the lead opens roles, so you can apply first.</span>
              </button>
            </div>
            <button type="button" onClick={() => setJoinChoice(false)} className="mt-4 w-full text-sm font-semibold text-gray-600 py-2">Cancel</button>
          </div>
        </div>
      )}
      <PaymentAgreement
        open={agreementOpen}
        projectTitle={project?.projectTitle}
        roleTitle={agreementFor === 'lead' ? 'Project Lead' : applyForm.role}
        pay={(project?.teamRoles || []).find((r) => r.role === applyForm.role)?.payAmount}
        defaults={{ ...(memberProfile?.payout || {}), dateOfBirth: memberProfile?.dateOfBirth || '' }}
        onCancel={() => setAgreementOpen(false)}
        onConfirm={(details) => { setAgreementOpen(false); if (agreementFor === 'lead') handleApplyToLead(details); else handleApply(details); }}
      />
      <div className="min-h-screen overflow-x-hidden " style={{ backgroundColor: '#ffffff' }}>
        <main className="pb-16 sm:pb-20">
          <div className="max-w-6xl mx-auto">
            {/* Back */}
            <Link
              to="/projects"
              className="inline-flex items-center text-gray-400 hover:text-gray-900 text-sm font-semibold mb-6 transition-colors"
            >
              ← Back to Projects
            </Link>

            {/* Header */}
            <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 sm:p-8 mb-6">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-4">
                <h1 className="text-xl sm:text-2xl md:text-3xl font-black text-gray-900">
                  {project.projectTitle}
                </h1>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {!project.isCompanyPost && ['active', 'lead_recruitment', 'setup'].includes(project.status) && (
                    <ShareDialogButton
                      url={shareUrl('p', projectId)}
                      text={`Join a team building "${project.projectTitle}" on She Model Tech.`}
                      title={project.projectTitle || 'Project'}
                    />
                  )}
                  <ProjectPayBadge isPaid={!!project.isPaid} size="md" />
                  <span
                    className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-bold border ${project.status === 'lead_recruitment' ? 'bg-gray-100 text-gray-800 border-gray-300' : 'bg-pink-600/20 text-pink-500 border-pink-600/30'}`}
                  >
                    {project.status === 'lead_recruitment'
                      ? 'Looking for a Lead'
                      : project.isPaid
                        ? 'Paid Project'
                        : 'Collaborative Project'}
                  </span>
                </div>
              </div>

              {project.isPaid && <TeamStrength projectId={projectId} />}
              {project.isPaid && getPayRangeLabel(project.teamRoles) && (
                <div className="bg-gray-50 border border-gray-300 rounded-xl p-3 mb-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-gray-900 text-sm font-bold">
                      {getPayRangeLabel(project.teamRoles)}
                    </p>
                    <p className="text-gray-500 text-xs">
                      Pay is per person, set per role, and paid by She Model Tech after the work is done
                      and reviewed. <strong>We pay by PayPal</strong>, or Wise as an alternative, so you’ll need a PayPal (or Wise) account in your
                      own name (add its email in Settings → Account → Payout details). Members 18 and
                      older only. No badges are awarded on paid projects.
                    </p>
                  </div>
                </div>
              )}

              {project.problemStatement && (
                <div className="mb-4">
                  <h3 className="text-pink-600 font-semibold text-sm mb-1">The problem</h3>
                  <p className="text-gray-700 text-sm sm:text-base leading-relaxed">{project.problemStatement}</p>
                </div>
              )}
              {project.problemStatement && <h3 className="text-pink-600 font-semibold text-sm mb-1">What the team builds</h3>}
              <p className="text-gray-600 text-sm sm:text-base leading-relaxed mb-6">
                {project.projectDescription}
              </p>
              {['admin', 'editor'].includes(memberProfile?.role) && (
                <button onClick={() => navigate(`/projects/${projectId}/setup`)} className="mb-4 text-xs font-semibold border border-gray-300 px-3 py-1.5 rounded-lg hover:bg-gray-50">
                  Edit project (She Model Tech)
                </button>
              )}
              {['admin', 'editor'].includes(memberProfile?.role) && (
                <StaffProjectControls
                  project={project}
                  currentUser={currentUser}
                  onChanged={async () => {
                    const snap = await getDoc(doc(db, 'projects', projectId));
                    if (snap.exists()) setProject({ id: snap.id, ...snap.data() });
                  }}
                />
              )}
              {project.leadDetails && (
                <div className="mb-6 rounded-xl border border-pink-100 bg-pink-50/40 p-4">
                  <p className="text-sm font-bold text-gray-900">More from the project lead</p>
                  <p className="text-gray-700 text-sm leading-relaxed mt-1 whitespace-pre-wrap">{project.leadDetails}</p>
                </div>
              )}

              {/* Info Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                {[
                  ['Industry', getIndustryLabel(project.industryTrack)],
                  [
                    'Timeline',
                    formatTimeline(project.timeline),
                  ],
                  [
                    'Team Size',
                    // maxTeamSize is only set once a lead refines the brief and
                    // opens the real roles. Before that it is 0, which read as
                    // "nobody needed" rather than "not decided yet". Fall back
                    // to the suggested roles so the page always says something
                    // useful.
                    project.maxTeamSize
                      ? `${project.maxTeamSize} people`
                      : project.proposedRoles?.length
                        ? `${project.proposedRoles.reduce((n, r) => n + (parseInt(r.count, 10) || 1), 0) + 1} suggested (with the lead)`
                        : 'Set by the lead',
                  ],
                  [
                    'Level',
                    project.experienceLevel === 'any-level'
                      ? 'Any Level'
                      : project.experienceLevel || 'Any',
                  ],
                ].map(([label, val]) => (
                  <div key={label} className="bg-gray-50 rounded-xl p-3 border border-gray-200">
                    <p className="text-gray-500 text-[10px] uppercase tracking-wider font-semibold">
                      {label}
                    </p>
                    <p className="text-gray-900 text-sm font-medium mt-0.5">{val}</p>
                  </div>
                ))}
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-3 mb-6">
                <div className="bg-gray-50 rounded-xl p-3 border border-gray-200">
                  <p className="text-gray-500 text-[10px] uppercase tracking-wider font-semibold">
                    Start Date
                  </p>
                  <p className="text-gray-900 text-sm font-medium mt-0.5">
                    {project.startDate ? new Date(project.startDate).toLocaleDateString() : 'TBD'}
                  </p>
                </div>
                <div className="bg-gray-50 rounded-xl p-3 border border-gray-200">
                  <p className="text-gray-500 text-[10px] uppercase tracking-wider font-semibold">
                    End Date
                  </p>
                  <p className="text-gray-900 text-sm font-medium mt-0.5">
                    {project.endDate ? new Date(project.endDate).toLocaleDateString() : 'TBD'}
                  </p>
                </div>
              </div>

              {/* Goals */}
              {project.projectGoals && (
                <div className="mb-6">
                  <h3 className="text-pink-600 font-semibold text-sm mb-2">{project.weeklyPlan?.length ? 'Expected outcome' : 'Project Goals'}</h3>
                  <p className="text-gray-600 text-sm leading-relaxed">{project.projectGoals}</p>
                </div>
              )}

              {/* Weekly plan (library projects) */}
              {Array.isArray(project.weeklyPlan) && project.weeklyPlan.length > 0 && (
                <div className="mb-6">
                  <h3 className="text-pink-600 font-semibold text-sm mb-2">{project.weeklyPlan.length}-week plan</h3>
                  <ol className="space-y-1.5">
                    {project.weeklyPlan.map((w, i) => (
                      <li key={i} className="flex gap-3 text-sm text-gray-700">
                        <span className="flex-shrink-0 font-semibold text-gray-900 w-16">Week {i + 1}</span>
                        <span className="leading-relaxed">{w}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* Posted by */}
              <div className="flex items-center gap-3 pt-4 border-t border-gray-200">
                {project.submitterPhoto && (
                  <img
                    src={project.submitterPhoto}
                    alt=""
                    className="w-8 h-8 rounded-full object-cover"
                  />
                )}
                <div>
                  <p className="text-gray-900 text-sm font-semibold">
                    {project.contactName || 'Project Owner'}
                  </p>
                  <p className="text-gray-500 text-xs">
                    {project.companyName || project.submitterEmail}
                  </p>
                </div>
              </div>
            </div>

            {/* Planned roles: before the lead opens the team */}
            {!(project.teamRoles && project.teamRoles.length > 0) && (project.proposedRoles || []).some((r) => r.fromBrief) && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 sm:p-8 mb-6">
                <h2 className="text-lg font-bold text-gray-900">Planned roles</h2>
                <p className="text-gray-500 text-xs mt-1 mb-4">These open for applications once the lead is confirmed. Anyone can apply to any role.</p>
                <div className="space-y-3">
                  {project.proposedRoles.map((role, i) => (
                    <div key={i} className="bg-white border border-gray-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-gray-900 font-semibold text-sm">{role.role}{Number(role.count) > 1 ? ` · ${role.count} people` : ''}</p>
                        <p className="text-gray-400 text-xs mt-0.5">Skills: {role.skills}</p>
                        {role.deliverable && <p className="text-gray-600 text-xs mt-0.5">Delivers: {role.deliverable}</p>}
                        <span className="inline-block mt-1.5 text-[11px] font-semibold bg-pink-50 text-pink-700 border border-pink-100 px-2 py-0.5 rounded-full">{trackByKey(roleTrack(role))?.name}</span>
                      </div>
                      <span className={`self-start flex-shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${isStretch(role.experienceLevel) ? 'bg-gray-900 text-white border-gray-900' : 'bg-pink-50 text-pink-700 border-pink-100'}`}>
                        {levelGuide(role.experienceLevel)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Team Roles */}
            {project.teamRoles && project.teamRoles.length > 0 && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 sm:p-8 mb-6">
                <h2 className="text-lg font-bold text-gray-900 mb-4">Team Roles Needed</h2>
                <div className="space-y-3">
                  {project.teamRoles.map((role, i) => (
                    <div
                      key={i}
                      className="bg-gray-50 border border-gray-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                    >
                      <div>
                        <p className="text-gray-900 font-semibold text-sm">{role.role}</p>
                        <p className="text-gray-400 text-xs mt-0.5">Skills: {role.skills}</p>
                        {role.deliverable && <p className="text-gray-600 text-xs mt-0.5">Delivers: {role.deliverable}</p>}
                        {/* Badge tracks: wanted tracks on paid projects; the suggested track on free ones. */}
                        {(() => {
                          const wanted = project.isPaid
                            ? (project.roleTracks?.[role.role]?.length ? project.roleTracks[role.role] : role.wantedTracks || [])
                            : [roleTrack(role)];
                          let names = wanted.map((k) => trackByKey(k)?.name).filter(Boolean);
                          if (!names.length) names = ['Any track']; // the lead hasn't chosen yet
                          return (
                            <div className="flex flex-wrap items-center gap-1 mt-1.5">
                              <span className="text-[11px] text-gray-500">{project.isPaid ? 'Badge tracks wanted:' : 'Suggested track:'}</span>
                              {names.map((n) => (
                                <span key={n} className="text-[11px] font-semibold bg-pink-50 text-pink-700 border border-pink-100 px-2 py-0.5 rounded-full">{n}</span>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0">
                        {project.isPaid && (Number(role.payAmount) || 0) > 0 && (
                          <span className="text-white text-xs font-black bg-gray-900 border border-gray-900 px-2 py-0.5 rounded-full">
                            {formatMoney(role.payAmount)} / person
                          </span>
                        )}
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${isStretch(role.experienceLevel) ? 'bg-gray-900 text-white border-gray-900' : 'bg-pink-50 text-pink-700 border-pink-100'}`}>
                          {levelGuide(role.experienceLevel)}
                        </span>
                        {(() => {
                          const filled = roleFill[role.role] || 0;
                          const cap = parseInt(role.count, 10) || 0;
                          const isFull = cap > 0 && filled >= cap;
                          return (
                            <span
                              className={`text-xs font-bold ${isFull ? 'text-pink-600' : 'text-gray-400'}`}
                            >
                              {filled} of {cap} filled{isFull ? ' · Full' : ''}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Lead Recruitment - only the lead opening is available */}
            {project.status === 'lead_recruitment' && (
              <div className="bg-gray-50 border border-gray-300 rounded-2xl p-5 sm:p-8">
                <h2 className="text-lg font-bold text-gray-900 mb-1">This project needs a lead</h2>
                <p className="text-gray-600 text-sm mb-3">
                  No one is leading this project yet. Apply to lead it. As the lead, you guide the
                  team through the plan, add any extra roles you need, then open it up for others
                  to join. Leading earns a TechPO badge on completion. No badge is required to apply.
                </p>
                <p className="text-gray-500 text-xs mb-4">
                  New to how roles work?{' '}
                  <a href="/support" className="text-pink-600 underline">
                    See how it works
                  </a>
                  .
                </p>
                {!currentUser ? (
                  <button
                    onClick={() => navigate('/login')}
                    className="bg-pink-600 hover:bg-pink-700 text-white font-semibold text-sm px-6 py-2.5 rounded-lg transition-all"
                  >
                    Sign in to lead this project
                  </button>
                ) : memberProfile?.isCompany ? (
                  <p className="text-gray-500 text-xs">
                    Company accounts can follow projects and view the team, but can't lead or join them.
                  </p>
                ) : memberProfile && !checkProfileComplete(memberProfile).complete ? (
                  <div>
                    <p className="text-gray-800 text-xs mb-2">
                      Complete your profile first:{' '}
                      {checkProfileComplete(memberProfile).missing.join(', ')}.
                    </p>
                    <button
                      onClick={() => navigate('/settings?tab=profile')}
                      className="bg-pink-600 hover:bg-pink-700 text-white font-semibold text-sm px-5 py-2 rounded-lg transition-all"
                    >
                      Complete Profile
                    </button>
                  </div>
                ) : myLeadApp ? (
                  <div className="bg-white border border-pink-200 rounded-xl p-4">
                    <p className="text-gray-900 text-sm font-semibold mb-1">
                      {myLeadApp.rankedProjectIds?.includes(projectId)
                        ? 'You already applied to lead this project'
                        : 'You already have a lead application waiting for a decision'}
                    </p>
                    <p className="text-gray-600 text-xs mb-3">
                      {myLeadApp.status === 'interview_scheduled'
                        ? 'Your interview is scheduled. Check your email for the link.'
                        : myLeadApp.status === 'assigned'
                          ? 'You have been assigned a project to lead.'
                          : 'We review applications and arrange a short chat before assigning leads. You will hear from us by email.'}
                    </p>
                    <button
                      onClick={() => navigate('/apply-to-lead')}
                      className="text-pink-600 text-sm font-semibold hover:underline"
                    >
                      View your application
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {/* One short button; members choose to lead it or join the team. */}
                    <button
                      onClick={() => setJoinChoice(true)}
                      disabled={submittingApp}
                      className="bg-pink-600 hover:bg-pink-700 text-white font-semibold text-sm px-8 py-2.5 rounded-lg transition-all disabled:opacity-50"
                    >
                      Join
                    </button>
                    {interested && <p className="w-full text-pink-700 text-xs font-semibold">✓ You're on the list to join the team. We'll notify you when roles open.</p>}
                    {/* The person who created this cohort can lead it directly. */}
                    {currentUser && project.createdByUid === currentUser.uid && !project.leadConfirmed && (
                      <button
                        onClick={leadItMyself}
                        disabled={submittingApp}
                        className="bg-gray-900 hover:bg-gray-800 text-white font-semibold text-sm px-6 py-2.5 rounded-lg transition-all disabled:opacity-50"
                      >
                        Lead the project myself
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Setup in progress - lead is configuring the team */}
            {project.status === 'setup' && !isOwner && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 sm:p-8 text-center">
                <p className="text-gray-900 font-semibold text-sm mb-1">
                  A lead is setting up this project
                </p>
                <p className="text-gray-500 text-xs">
                  Roles will open for applications shortly.
                </p>
                {currentUser && !memberProfile?.isCompany && (
                  interested ? (
                    <p className="text-pink-700 text-sm font-semibold mt-3">✓ We'll notify you when roles open.</p>
                  ) : (
                    <button
                      onClick={joinTeam}
                      className="mt-3 bg-pink-600 hover:bg-pink-700 text-white text-sm font-semibold px-8 py-2 rounded-lg"
                    >
                      Join
                    </button>
                  )
                )}
              </div>
            )}

            {/* Apply Section - only once the lead has opened the project */}
            {project.status === 'active' && !isOwner && currentUser && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 sm:p-8">
                {memberProfile?.isCompany ? (
                  <div className="text-center py-4">
                    <p className="text-gray-900 font-semibold text-sm mb-1">
                      You're viewing this project as a company
                    </p>
                    <p className="text-gray-500 text-xs mb-3 max-w-md mx-auto">
                      Companies can read about She Model Tech projects and view the people on them, but
                      can't join. Found someone great? View their profile or send them a message.
                    </p>
                    <button
                      onClick={() => navigate('/talent-board')}
                      className="bg-pink-600 hover:bg-pink-700 text-white text-sm font-medium px-5 py-2 rounded-lg transition-all"
                    >
                      Browse the Talent Board
                    </button>
                  </div>
                ) : memberProfile && !checkProfileComplete(memberProfile).complete ? (
                  <div className="text-center py-4">
                    <p className="text-gray-800 font-semibold text-sm mb-1">
                      Complete your profile to apply
                    </p>
                    <p className="text-gray-500 text-xs mb-3">
                      Please fill in: {checkProfileComplete(memberProfile).missing.join(', ')}. A
                      complete profile is how recruiters and project owners find you.
                    </p>
                    <button
                      onClick={() => navigate('/settings?tab=profile')}
                      className="bg-pink-600 hover:bg-pink-700 text-white text-sm font-medium px-5 py-2 rounded-lg transition-all"
                    >
                      Complete Profile
                    </button>
                  </div>
                ) : isMember ? (
                  <div className="text-center py-4">
                    <p className="text-pink-600 font-bold text-base mb-1">
                      You have been approved!
                    </p>
                    <p className="text-gray-500 text-xs mb-3">
                      You can click "Open Workspace" below to join your project team.
                    </p>
                    <button
                      onClick={() => navigate(`/projects/${projectId}/workspace`)}
                      className="bg-pink-600 hover:bg-pink-700 text-white font-medium text-sm px-5 py-2 rounded-lg transition-all"
                    >
                      Open Workspace
                    </button>
                    {myApp && !project.isPaid && project.status !== 'completed' && (
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-gray-700">
                        <label htmlFor="my-track" className="font-semibold">Your badge track:</label>
                        <select id="my-track" value={myApp.badgeTrack || roleTrack({ role: myApp.role, track: (project.teamRoles || []).find((x) => x.role === myApp.role)?.track })}
                          onChange={async (e) => {
                            const v = e.target.value;
                            try {
                              await updateDoc(doc(db, 'project_applications', myApp.id), { badgeTrack: v });
                              setMyApp((a) => ({ ...a, badgeTrack: v }));
                              toast.success(`This project now counts toward ${trackByKey(v)?.name}.`);
                            } catch (err) { toast.error('Could not change your track.'); }
                          }}
                          className="border border-gray-300 rounded-lg px-2 py-1 text-xs">
                          {BADGE_TRACKS.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                        </select>
                      </div>
                    )}
                  </div>
                ) : hasApplied ? (
                  <div className="text-center py-4">
                    <p className="text-pink-600 font-bold text-sm">
                      You have already applied to this project
                    </p>
                    <p className="text-gray-500 text-xs mt-1">
                      The project owner will review your application
                    </p>
                    {myApp && !project.isPaid && project.status !== 'completed' && (
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-gray-700">
                        <label htmlFor="my-track" className="font-semibold">Your badge track:</label>
                        <select id="my-track" value={myApp.badgeTrack || roleTrack({ role: myApp.role, track: (project.teamRoles || []).find((x) => x.role === myApp.role)?.track })}
                          onChange={async (e) => {
                            const v = e.target.value;
                            try {
                              await updateDoc(doc(db, 'project_applications', myApp.id), { badgeTrack: v });
                              setMyApp((a) => ({ ...a, badgeTrack: v }));
                              toast.success(`This project now counts toward ${trackByKey(v)?.name}.`);
                            } catch (err) { toast.error('Could not change your track.'); }
                          }}
                          className="border border-gray-300 rounded-lg px-2 py-1 text-xs">
                          {BADGE_TRACKS.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                        </select>
                      </div>
                    )}
                  </div>
                ) : wasRejected && project.applicationsOpen === false ? (
                  <div className="text-center py-4">
                    <p className="text-gray-700 font-bold text-sm mb-1">
                      You were not approved to join this project
                    </p>
                    <p className="text-gray-500 text-xs">
                      Applications are now closed. You can apply to other projects on the{' '}
                      <button
                        onClick={() => navigate('/projects')}
                        className="text-pink-600 font-semibold hover:underline"
                      >
                        projects page
                      </button>
                      , or visit your{' '}
                      <button
                        onClick={() => navigate('/my-workspaces')}
                        className="text-pink-600 font-semibold hover:underline"
                      >
                        workspace
                      </button>
                      .
                    </p>
                  </div>
                ) : project.applicationsOpen === false ? (
                  <div className="text-center py-4">
                    <p className="text-gray-600 font-semibold text-sm mb-1">
                      Applications are closed
                    </p>
                    <p className="text-gray-400 text-xs">
                      The project owner has closed applications for this project.
                    </p>
                  </div>
                ) : !showApplyForm ? (
                  <div className="text-center">
                    {wasRejected && (
                      <p className="text-gray-500 text-xs mb-3">
                        Your previous application wasn't approved. You're welcome to apply again
                        while applications are open.
                      </p>
                    )}
                    <button
                      onClick={() => setShowApplyForm(true)}
                      className="px-8 py-3 min-h-[48px] bg-pink-600 hover:bg-pink-700 text-white font-bold rounded-xl text-sm transition-all shadow-lg"
                    >
                      {wasRejected ? 'Apply Again' : 'Apply to This Project'}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <h3 className="text-gray-900 font-bold text-base">Apply to this project</h3>
                    <div>
                      <label className="block text-pink-600 font-semibold mb-2 text-sm">
                        Role you are applying for *
                      </label>
                      <select
                        value={applyForm.role}
                        onChange={(e) => {
                          const role = e.target.value;
                          const r = (project.teamRoles || []).find((x) => x.role === role);
                          const leadPick = project.roleTracks?.[role];
                          const wanted = leadPick?.length ? leadPick : r?.wantedTracks?.length ? r.wantedTracks : null;
                          const suggested = roleTrack(r || { role });
                          setApplyForm((p) => ({ ...p, role, badgeTrack: project.isPaid ? (wanted ? (wanted.includes(suggested) ? suggested : wanted[0]) : suggested) : suggested }));
                        }}
                        className={inputClass + ' appearance-none'}
                      >
                        <option value="">Select a role</option>
                        {(project.teamRoles || []).map((r, i) => {
                          const lvl = isStretch(r.experienceLevel) ? 'Stretch role' : 'Good for beginners';
                          const filled = roleFill[r.role] || 0;
                          const cap = parseInt(r.count, 10) || 0;
                          const full = cap > 0 && filled >= cap;
                          const payLabel =
                            project.isPaid && (Number(r.payAmount) || 0) > 0
                              ? ` · ${formatMoney(r.payAmount)}`
                              : '';
                          return (
                            <option key={i} value={r.role}>
                              {r.role}
                              {payLabel} · {lvl} ({filled}/{cap} filled{full ? ', full' : ''})
                            </option>
                          );
                        })}
                      </select>
                      {applyForm.role &&
                        (() => {
                          const sel = (project.teamRoles || []).find(
                            (r) => r.role === applyForm.role
                          );
                          if (!sel || !isStretch(sel.experienceLevel)) return null;
                          return (
                            <p className="text-gray-600 text-xs mt-2 leading-relaxed">
                              Stretch role, best with some experience. Anyone can apply: tell the lead how you plan to take it on.
                            </p>
                          );
                        })()}
                      {project.isPaid &&
                        applyForm.role &&
                        (() => {
                          const sel = (project.teamRoles || []).find(
                            (r) => r.role === applyForm.role
                          );
                          const pay = Number(sel?.payAmount) || 0;
                          if (pay <= 0) return null;
                          return (
                            <p className="text-gray-800 text-xs mt-2 font-semibold bg-gray-50 border border-gray-300 rounded-lg p-2">
                              You'll be paid {formatMoney(pay)} for this role on verified
                              completion. No badge is awarded on paid projects - you're compensated
                              instead. Leaving mid-project forfeits your pay.
                            </p>
                          );
                        })()}
                    </div>
                    {/* Badge track: ONE per project. Free: any track (badge counts there,
                        confirmed by the lead). Paid: the role's wanted tracks (no badge;
                        shows the team's strength). */}
                    {applyForm.role && (() => {
                      const sel = (project.teamRoles || []).find((r) => r.role === applyForm.role);
                      const wantedFor = project.roleTracks?.[applyForm.role]?.length ? project.roleTracks[applyForm.role] : sel?.wantedTracks;
                      const options = project.isPaid && wantedFor?.length ? BADGE_TRACKS.filter((t) => wantedFor.includes(t.key)) : BADGE_TRACKS;
                      return project.isPaid ? (
                        <div>
                          <label className="block text-pink-600 font-semibold mb-2 text-sm" htmlFor="apply-track">Your badge track for this role *</label>
                          <select id="apply-track" value={applyForm.badgeTrack} onChange={(e) => setApplyForm((p) => ({ ...p, badgeTrack: e.target.value }))} className={inputClass + ' appearance-none'}>
                            <option value="">Choose a track</option>
                            {options.map((t) => <option key={t.key} value={t.key}>{t.name} · {trackStanding(memberProfile, t.key)}</option>)}
                          </select>
                          <p className="text-gray-500 text-xs mt-1">Shows the team’s strength. No badge is awarded on paid projects.</p>
                        </div>
                      ) : (
                        <fieldset>
                          <legend className="block text-pink-600 font-semibold mb-2 text-sm">Which badge track should this project count toward? *</legend>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {options.map((t) => {
                              const on = applyForm.badgeTrack === t.key;
                              return (
                                <button key={t.key} type="button" aria-pressed={on} onClick={() => setApplyForm((p) => ({ ...p, badgeTrack: t.key }))}
                                  className={`text-left rounded-xl border p-2.5 flex items-center gap-2 ${on ? 'border-pink-500 bg-pink-50 ring-1 ring-pink-500' : 'border-gray-200 bg-white hover:border-pink-300'}`}>
                                  <img src={t.img} alt="" className="w-8 h-8 object-contain shrink-0" />
                                  <span className="min-w-0">
                                    <span className="block text-xs font-bold text-gray-900">{t.name}</span>
                                    <span className="block text-[11px] text-gray-500 leading-tight">{t.desc}</span>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-gray-500 text-xs mt-1">
                            One track per project. Your level counts within the track you choose; your lead confirms it matches your work. You can change it until the project is completed.
                          </p>
                        </fieldset>
                      );
                    })()}
                    <div>
                      <label className="block text-pink-600 font-semibold mb-2 text-sm">
                        Your Relevant Skills *
                      </label>
                      <input
                        type="text"
                        value={applyForm.skills}
                        onChange={(e) => setApplyForm((p) => ({ ...p, skills: e.target.value }))}
                        className={inputClass}
                        placeholder="e.g., React, Python, UI/UX Design"
                      />
                    </div>
                    <div>
                      <label className="block text-pink-600 font-semibold mb-2 text-sm">
                        Message to Project Owner
                      </label>
                      <textarea
                        value={applyForm.message}
                        onChange={(e) => setApplyForm((p) => ({ ...p, message: e.target.value }))}
                        className={inputClass + ' resize-none'}
                        rows="3"
                        placeholder="Why are you interested in this project?"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-pink-600 font-semibold mb-2 text-sm">
                          Portfolio / Resume URL
                        </label>
                        <input
                          type="url"
                          value={applyForm.portfolioUrl}
                          onChange={(e) =>
                            setApplyForm((p) => ({ ...p, portfolioUrl: e.target.value }))
                          }
                          className={inputClass}
                          placeholder="https://your-portfolio.com or resume link"
                        />
                      </div>
                      <div>
                        <label className="block text-pink-600 font-semibold mb-2 text-sm">
                          LinkedIn URL
                        </label>
                        <input
                          type="url"
                          value={applyForm.linkedinUrl}
                          onChange={(e) =>
                            setApplyForm((p) => ({ ...p, linkedinUrl: e.target.value }))
                          }
                          className={inputClass}
                          placeholder="https://linkedin.com/in/..."
                        />
                      </div>
                    </div>
                    <div className="flex gap-3">
                      <button
                        onClick={() => setShowApplyForm(false)}
                        className="px-5 py-2.5 min-h-[44px] bg-gray-100 hover:bg-gray-100 text-gray-900 font-semibold rounded-xl text-sm transition-all"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => handleApply()}
                        disabled={submittingApp}
                        className="px-8 py-2.5 min-h-[44px] bg-pink-600 hover:bg-pink-700 text-white font-bold rounded-xl text-sm transition-all shadow-lg disabled:opacity-50"
                      >
                        {submittingApp ? 'Submitting...' : 'Submit Application'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Lead setup in progress (owner) */}
            {isOwner && project.status === 'setup' && (
              <div className="bg-gray-50 border border-gray-300 rounded-xl p-5">
                <p className="text-gray-900 font-semibold text-sm mb-1">
                  Finish setting up your project
                </p>
                <p className="text-gray-600 text-xs mb-3">
                  You're the lead. Refine the details and open the team roles so others can apply.
                </p>
                <button
                  onClick={() => navigate(`/projects/${projectId}/setup`)}
                  className="bg-pink-600 hover:bg-pink-700 text-white font-medium text-sm px-4 py-2 rounded-lg transition-all"
                >
                  Continue Setup
                </button>
              </div>
            )}

            {/* Owner notice */}
            {isOwner && project.status !== 'setup' && (
              <div className="bg-pink-50 border border-pink-200 rounded-xl p-5">
                <p className="text-pink-700 font-semibold text-sm mb-1">
                  You are the owner of this project
                </p>
                <p className="text-gray-500 text-xs mb-3">
                  Manage applications, project completion, and badge assignment from your dashboard.
                </p>
                <div className="flex gap-2 flex-wrap">
                  <button
                    onClick={() => navigate(`/projects/${projectId}/workspace`)}
                    className="bg-pink-600 hover:bg-pink-700 text-white font-medium text-sm px-4 py-2 rounded-lg transition-all"
                  >
                    Open Workspace
                  </button>
                  {project.status === 'active' && project.reviewStatus !== 'rejected' && (
                    <button
                      onClick={() => navigate(`/projects/${projectId}/setup`)}
                      className="bg-white border border-gray-300 text-gray-700 font-medium text-sm px-4 py-2 rounded-lg hover:bg-gray-50 transition-all"
                    >
                      Edit Project
                    </button>
                  )}
                  <button
                    onClick={() => navigate('/projects/owner-dashboard')}
                    className="bg-white border border-gray-300 text-gray-700 font-medium text-sm px-4 py-2 rounded-lg hover:bg-gray-50 transition-all"
                  >
                    Manage Project
                  </button>
                </div>
              </div>
            )}

            {/* Member workspace access - only when the apply card above isn't already showing the approved state */}
            {isMember && !isOwner && project.status !== 'active' && (
              <div className="bg-pink-50 border border-pink-200 rounded-xl p-5">
                <p className="text-pink-700 font-semibold text-sm mb-1">You have been approved!</p>
                <p className="text-gray-500 text-xs mb-3">
                  You can click "Open Workspace" below to join your project team.
                </p>
                <button
                  onClick={() => navigate(`/projects/${projectId}/workspace`)}
                  className="bg-pink-600 hover:bg-pink-700 text-white font-medium text-sm px-4 py-2 rounded-lg transition-all"
                >
                  Open Workspace
                </button>
              </div>
            )}

            {/* Not logged in */}
            {!currentUser && project.status === 'active' && (
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 text-center">
                <p className="text-gray-600 text-sm mb-3">Sign in to apply for this project</p>
                <Link
                  to="/login"
                  className="inline-flex px-6 py-2.5 min-h-[44px] bg-pink-600 hover:bg-pink-700 text-white font-bold rounded-lg text-sm transition-all items-center"
                >
                  Sign In
                </Link>
              </div>
            )}
          </div>
        </main>
        <style jsx>{`
          select option {
            background-color: white;
            color: #111;
          }
        `}</style>
      </div>
    </>
  );
};

export default ProjectDetail;
