// src/App.jsx - UPDATED

import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate, useParams, useLocation } from 'react-router-dom';
import { ToastContainer } from 'react-toastify';
import AppUpdateNotice from './components/AppUpdateNotice';
import { RouteMeta } from './utils/pageMeta';
import 'react-toastify/dist/ReactToastify.css';

import { AuthProvider, useAuth } from './context/AuthContext';
import PresenceTracker from './components/PresenceTracker';
import { getUserDocCached } from './utils/firestoreHelpers';
import AppShell from './components/AppShell';
import ProjectTabs from './components/ProjectTabs';
import Footer from './components/Footer';
import Navbar from './components/Navbar';
import ErrorBoundary from './components/ErrorBoundary';
import { COMPANY_COHORTS_ENABLED } from './config/companyAccess';

// Critical path - keep eager: only the landing page and the app shell.
import LandingPage from './Pages/LandingPage';

// Auth flow pages load on demand (Onboarding alone is ~1000 lines).
const Login = lazy(() => import('./Pages/auth/Login'));
const ResetPassword = lazy(() => import('./Pages/auth/ResetPassword'));
const AuthAction = lazy(() => import('./Pages/auth/AuthAction'));
const Logout = lazy(() => import('./Pages/auth/Logout'));
const AccountTypeSelection = lazy(() => import('./Pages/auth/AccountTypeSelection'));
const Onboarding = lazy(() => import('./Pages/Onboarding'));

// Lazy-load secondary pages
const UserDashboard = lazy(() => import('./Pages/user/dashboard'));
const UserProfile = lazy(() => import('./Pages/user/UserProfile'));
const SearchPage = lazy(() => import('./Pages/SearchPage'));
const NotificationsPage = lazy(() => import('./Pages/Notifications'));
const Foundations = lazy(() => import('./Pages/Foundations'));
const LearningHome = lazy(() => import('./Pages/learning/LearningHome'));
const LearningCourse = lazy(() => import('./Pages/learning/LearningCourse'));
const TeacherHome = lazy(() => import('./Pages/teacher/Teacher').then((m) => ({ default: m.TeacherHome })));
const TeacherEdit = lazy(() => import('./Pages/teacher/Teacher').then((m) => ({ default: m.TeacherEdit })));
const TeacherView = lazy(() => import('./Pages/teacher/Teacher').then((m) => ({ default: m.TeacherView })));
const LearningCertificate = lazy(() => import('./Pages/learning/LearningCertificate'));
const JobsBoard = lazy(() => import('./Pages/jobs/Jobs').then((m) => ({ default: m.JobsBoard })));
const JobDetail = lazy(() => import('./Pages/jobs/Jobs').then((m) => ({ default: m.JobDetail })));
const JobForm = lazy(() => import('./Pages/jobs/Jobs').then((m) => ({ default: m.JobForm })));
const MyJobs = lazy(() => import('./Pages/jobs/Jobs').then((m) => ({ default: m.MyJobs })));
const Premium = lazy(() => import('./Pages/Premium'));
const Events = lazy(() => import('./Pages/Events'));
const EventDetail = lazy(() => import('./Pages/Events').then((m) => ({ default: m.EventDetail })));
const CohortManager = lazy(() => import('./Pages/admin/CohortManager'));
const BadgesInfo = lazy(() => import('./Pages/Badges'));
const EditCourse = lazy(() => import('./Pages/learning/ManageCourses'));
const LearningManage = lazy(() => import('./Pages/learning/LearningManage'));
const EventsManage = lazy(() => import('./Pages/EventsManage'));
const HostEvent = lazy(() => import('./Pages/HostEvent'));
const SupportMission = lazy(() => import('./Pages/SupportMission'));
const Contact = lazy(() => import('./Pages/Contact'));
const TeachApply = lazy(() => import('./Pages/teacher/TeachApply'));
const TeacherFull = lazy(() => import('./Pages/teacher/Teacher').then((m) => ({ default: m.TeacherFull })));
const Messages = lazy(() => import('./Pages/Messages'));
const ApplyToLead = lazy(() => import('./Pages/cohort/ApplyToLead'));
const CompanyCohortDetail = lazy(() => import('./Pages/company/CompanyCohortDetail'));
const VerifyCertificate = lazy(() => import('./Pages/VerifyCertificate'));
const SinglePost = lazy(() => import('./Pages/community/SinglePost'));
const About = lazy(() => import('./Pages/About'));
const Team = lazy(() => import('./Pages/Team'));
const Support = lazy(() => import('./Pages/Support'));
const TermsOfService = lazy(() => import('./Pages/TermsOfService'));
const PrivacyPolicy = lazy(() => import('./Pages/PrivacyPolicy'));
const ProjectsListing = lazy(() => import('./Pages/projects/ProjectsListing'));
const PublicProjects = lazy(() => import('./Pages/projects/PublicProjects'));
const ProjectDetail = lazy(() => import('./Pages/projects/ProjectDetail'));
const ProjectSetup = lazy(() => import('./Pages/projects/ProjectSetup'));
const GenerateProject = lazy(() => import('./Pages/admin/GenerateProject'));
const AdminPanel = lazy(() => import('./Pages/admin/AdminPanel'));
const ProjectOwnerDashboard = lazy(() => import('./Pages/projects/ProjectOwnerDashboard'));
const DisputePage = lazy(() => import('./Pages/projects/DisputePage'));
const ProjectCompletion = lazy(() => import('./Pages/projects/ProjectCompletion'));
const MyProjects = lazy(() => import('./Pages/projects/MyProjects'));
const ProjectWorkspace = lazy(() => import('./Pages/projects/ProjectWorkspace'));
const MyWorkspaces = lazy(() => import('./Pages/projects/MyWorkspaces'));
const TalentBoard = lazy(() => import('./Pages/TalentBoard'));
const Founders = lazy(() => import('./Pages/Founders'));
const Conference = lazy(() => import('./Pages/Conference'));
const FounderGroup = lazy(() => import('./Pages/FounderGroup'));
const ProofWall = lazy(() => import('./Pages/ProofWall'));
const ProjectVault = lazy(() => import('./Pages/ProjectVault'));
const ProjectFeedback = lazy(() => import('./Pages/projects/ProjectFeedback'));
const Settings = lazy(() => import('./Pages/Settings'));
const Account = lazy(() => import('./Pages/Account'));

// Resets the page-level error screen when the member navigates elsewhere,
// so one crashing page doesn't lock the whole app until a refresh.
const RouteErrorBoundary = ({ children }) => {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>;
};

const PageLoader = () => (
  <div className="fixed inset-0 bg-white z-50 flex items-center justify-center">
    <div className="text-center px-4">
      <div className="w-16 h-16 sm:w-20 sm:h-20 mx-auto mb-4 sm:mb-6">
        <div className="w-full h-full rounded-xl shadow-2xl bg-pink-50 flex items-center justify-center border-2 border-pink-600">
          <div className="w-8 h-8 sm:w-10 sm:h-10 border-4 border-pink-600 border-t-transparent rounded-full animate-spin"></div>
        </div>
      </div>
      <div className="flex items-center justify-center space-x-2 mb-4 sm:mb-6">
        <div
          className="w-2 h-2 sm:w-3 sm:h-3 bg-pink-600 rounded-full animate-bounce"
          style={{ animationDelay: '0ms' }}
        ></div>
        <div
          className="w-2 h-2 sm:w-3 sm:h-3 bg-pink-600 rounded-full animate-bounce"
          style={{ animationDelay: '150ms' }}
        ></div>
        <div
          className="w-2 h-2 sm:w-3 sm:h-3 bg-pink-600 rounded-full animate-bounce"
          style={{ animationDelay: '300ms' }}
        ></div>
      </div>
      <p className="text-gray-900 font-bold text-lg sm:text-xl mb-2">Loading...</p>
      <p className="text-gray-600 text-xs sm:text-sm">Just a moment</p>
    </div>
  </div>
);

const BasicProtectedRoute = ({ children, skipOnboardingCheck = false }) => {
  const { currentUser, loading } = useAuth();
  const navigate = useNavigate();
  const [checkingOnboarding, setCheckingOnboarding] = useState(true);

  useEffect(() => {
    let cancelled = false;
    if (!loading && !currentUser) {
      navigate('/login');
      return;
    }
    if (!loading && currentUser && !skipOnboardingCheck) {
      const uid = currentUser.uid;
      // Shared cached read (the sidebar and age check need the same doc).
      // Only redirect on a FRESH read, so a just-finished onboarding is never
      // bounced back by a cached copy.
      getUserDocCached(uid)
        .then((userData) =>
          userData && (!userData.accountType || !userData.onboardingComplete)
            ? getUserDocCached(uid, 0)
            : userData
        )
        .then((userData) => {
          if (cancelled) return;
          if (userData && !userData.accountType) {
            navigate('/account-type', { replace: true });
          } else if (userData && !userData.onboardingComplete) {
            navigate('/onboarding', { replace: true });
          } else {
            setCheckingOnboarding(false);
          }
        })
        .catch(() => { if (!cancelled) setCheckingOnboarding(false); });
    } else if (!loading) {
      setCheckingOnboarding(false);
    }
    return () => { cancelled = true; };
  }, [loading, currentUser, navigate, skipOnboardingCheck]);

  if (loading || checkingOnboarding) return <PageLoader />;
  if (!currentUser) return null;
  return children;
};

// Wrap a page in AppShell (sidebar layout) + auth protection
// Projects: visitors see a read-only board and sign in to open a project;
// members get the full board inside the app.
const ProjectsRoute = () => {
  const { currentUser, loading } = useAuth();
  if (loading) return null;
  if (!currentUser) return <PublicProjects />;
  // A shared project link (/projects?p=…): members go straight to the project.
  const shared = new URLSearchParams(window.location.search).get('p');
  if (shared) return <Navigate to={`/projects/${shared}`} replace />;
  return (
    <SidebarRoute>
      <ProjectTabs />
      <ProjectsListing />
    </SidebarRoute>
  );
};

// Public pages that signed-in members also use (Events): members see them
// inside the app frame like every other member page; visitors get the
// public look.
const MemberFrame = ({ children }) => {
  const { currentUser, loading } = useAuth();
  if (loading) return null;
  return currentUser ? <AppShell flush>{children}</AppShell> : children;
};

const SidebarRoute = ({ children }) => (
  <BasicProtectedRoute>
    <AppShell>{children}</AppShell>
  </BasicProtectedRoute>
);

// Staff-only pages (admin tools). Members and company accounts are sent to
// their dashboard quietly, with no "admins only" message, and never see the page.
const StaffOnly = ({ children, adminOnly = false }) => {
  const { currentUser } = useAuth();
  const [ok, setOk] = React.useState(null);
  React.useEffect(() => {
    if (!currentUser) return;
    getUserDocCached(currentUser.uid)
      .then((data) => {
        const role = data ? data.role : null;
        setOk(adminOnly ? role === 'admin' : role === 'admin' || role === 'editor');
      })
      .catch(() => setOk(false));
  }, [currentUser, adminOnly]);
  if (ok === false) return <Navigate to="/dashboard" replace />;
  if (ok === null) return null;
  return children;
};
const StaffRoute = ({ children, adminOnly = false }) => (
  <SidebarRoute>
    <StaffOnly adminOnly={adminOnly}>{children}</StaffOnly>
  </SidebarRoute>
);

// /company-cohorts/:id -> /paid-projects/:id
const OldPaidProjectRedirect = () => {
  const { cohortId } = useParams();
  return <Navigate to={`/paid-projects/${cohortId}`} replace />;
};

// Home: logged-out visitors see the landing page; logged-in members go to their dashboard.
const HomeRoute = () => {
  const { currentUser, loading } = useAuth();
  if (loading) return <PageLoader />;
  if (currentUser) return <Navigate to="/dashboard" replace />;
  return <LandingPage />;
};

function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <PresenceTracker />
        <Router>
          <AppUpdateNotice />
          <RouteMeta />
          <div className="w-full min-h-screen overflow-x-clip">
            <RouteErrorBoundary>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                {/* Public - no sidebar */}
                <Route path="/" element={<HomeRoute />} />
                <Route path="/login" element={<Login />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/auth/action" element={<AuthAction />} />
                <Route path="/logout" element={<Logout />} />
                <Route path="/about" element={<About />} />
                <Route path="/team" element={<Team />} />
                {/* She Model Tech doesn't offer training programs: these pages are retired. */}
                <Route path="/organizations" element={<Navigate to="/" replace />} />
                <Route path="/events" element={<MemberFrame><Events /></MemberFrame>} />
                <Route path="/events/host" element={<BasicProtectedRoute><AppShell flush><HostEvent /></AppShell></BasicProtectedRoute>} />
                <Route path="/events/manage" element={<BasicProtectedRoute><AppShell flush><EventsManage /></AppShell></BasicProtectedRoute>} />
                <Route path="/events/:id" element={<MemberFrame><EventDetail /></MemberFrame>} />
                <Route path="/summit" element={<Navigate to="/conference" replace />} />
                <Route path="/support-our-mission" element={<SupportMission />} />
                <Route path="/contact" element={<MemberFrame><Contact /></MemberFrame>} />
                <Route path="/conference" element={<MemberFrame><Conference /></MemberFrame>} />
                {/* Project proposals are closed: projects come from She Model Tech cohorts. */}
                <Route path="/projects/propose" element={<Navigate to="/projects" replace />} />
                <Route path="/badges" element={<SidebarRoute><BadgesInfo /></SidebarRoute>} />
                {/* Retired: companies no longer sponsor cohorts (see /support-our-mission). */}
                <Route path="/projects/sponsor-cohort" element={<Navigate to="/support-our-mission" replace />} />
                <Route path="/admin/cohorts" element={<StaffRoute><ProjectTabs /><CohortManager /></StaffRoute>} />
                <Route path="/admin/reviews" element={<Navigate to="/admin/projects" replace />} />
                <Route path="/admin/projects" element={<StaffRoute><ProjectTabs /><AdminPanel key="admin-projects" only="projects" /></StaffRoute>} />
                <Route path="/join/:code" element={<Navigate to="/" replace />} />
                <Route path="/org/*" element={<Navigate to="/" replace />} />

                {/* She Model Tech Learning: public catalog, its own layout (no app sidebar) */}
                <Route path="/teach" element={<TeachApply />} />
                <Route path="/become-a-mentor" element={<Navigate to="/teach" replace />} />
                <Route path="/mentor" element={<Navigate to="/teacher" replace />} />
                <Route path="/learning" element={<LearningHome />} />
                <Route path="/learning/my" element={<LearningHome mine />} />
                {/* Learning → Manage (staff): courses, learners, mentors, course feedback. */}
                <Route path="/learning/manage" element={<BasicProtectedRoute><LearningManage section="courses" /></BasicProtectedRoute>} />
                <Route path="/learning/manage/learners" element={<BasicProtectedRoute><LearningManage section="learners" /></BasicProtectedRoute>} />
                <Route path="/learning/manage/mentors" element={<BasicProtectedRoute><LearningManage section="mentors" /></BasicProtectedRoute>} />
                <Route path="/learning/manage/feedback" element={<BasicProtectedRoute><LearningManage section="feedback" /></BasicProtectedRoute>} />
                <Route path="/learning/manage/:track/:slug" element={<StaffRoute><EditCourse /></StaffRoute>} />
                <Route path="/learning/certificate/:id" element={<LearningCertificate />} />
                <Route path="/learning/:track/:slug" element={<LearningCourse />} />
                <Route path="/learning/:track/:slug/learn" element={<LearningCourse reading />} />
                <Route
                  path="/terms"
                  element={
                    <div className="min-h-screen bg-white flex flex-col">
                      <Navbar />
                      <div className="flex-1 container mx-auto px-4 sm:px-6 py-12 sm:py-16">
                        <TermsOfService />
                      </div>
                      <Footer />
                    </div>
                  }
                />
                <Route
                  path="/privacy"
                  element={
                    <div className="min-h-screen bg-white flex flex-col">
                      <Navbar />
                      <div className="flex-1 container mx-auto px-4 sm:px-6 py-12 sm:py-16">
                        <PrivacyPolicy />
                      </div>
                      <Footer />
                    </div>
                  }
                />

                {/* Auth flow - no sidebar */}
                <Route
                  path="/account-type"
                  element={
                    <BasicProtectedRoute skipOnboardingCheck={true}>
                      <AccountTypeSelection />
                    </BasicProtectedRoute>
                  }
                />
                <Route
                  path="/onboarding"
                  element={
                    <BasicProtectedRoute skipOnboardingCheck={true}>
                      <Onboarding />
                    </BasicProtectedRoute>
                  }
                />

                {/* App pages - all wrapped in sidebar layout */}
                <Route
                  path="/dashboard"
                  element={
                    <SidebarRoute>
                      <UserDashboard />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/admin"
                  element={
                    <StaffRoute>
                      <AdminPanel key="admin-dashboard" />
                    </StaffRoute>
                  }
                />

                <Route path="/community" element={<Navigate to="/proof-wall" replace />} />
                <Route
                  path="/search"
                  element={
                    <SidebarRoute>
                      <SearchPage />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/proof-wall"
                  element={
                    // flush: the Proof Wall paints its own LinkedIn-style gray page.
                    <BasicProtectedRoute>
                      <AppShell flush>
                        <ProofWall />
                      </AppShell>
                    </BasicProtectedRoute>
                  }
                />
                <Route path="/community/submit" element={<Navigate to="/proof-wall" replace />} />
                <Route
                  path="/community/post/:postId"
                  element={<Navigate to="/proof-wall" replace />}
                />
                <Route
                  path="/post/:postId"
                  element={
                    <SidebarRoute>
                      <SinglePost />
                    </SidebarRoute>
                  }
                />

                <Route
                  path="/projects"
                  element={<ProjectsRoute />}
                />
                <Route
                  path="/projects/generate"
                  element={
                    <StaffRoute adminOnly>
                      <GenerateProject />
                    </StaffRoute>
                  }
                />
                {/* Members no longer create their own projects. Everything
                    flows through cohorts, so the interview gate always applies:
                    a lead is chosen after a conversation, because a whole team
                    depends on whoever takes it on. Self-created projects
                    bypassed that entirely and produced untagged projects that
                    sat outside cohort stats, reminders and the grace period.
                    Companies post their own paid projects at /projects/new-paid. */}
                <Route path="/projects/submit" element={<Navigate to="/projects" replace />} />
                <Route
                  path="/projects/:projectId/setup"
                  element={
                    <SidebarRoute>
                      <ProjectSetup />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/projects/owner-dashboard"
                  element={
                    <SidebarRoute>
                      <ProjectTabs />
                      <ProjectOwnerDashboard />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/projects/my-projects"
                  element={
                    <SidebarRoute>
                      <MyProjects />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/projects/:projectId/complete"
                  element={
                    <SidebarRoute>
                      <ProjectCompletion />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/projects/:projectId/workspace"
                  element={
                    <SidebarRoute>
                      <ProjectWorkspace />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/projects/:projectId"
                  element={
                    <SidebarRoute>
                      <ProjectDetail />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/my-workspaces"
                  element={
                    <SidebarRoute>
                      <ProjectTabs />
                      <MyWorkspaces />
                    </SidebarRoute>
                  }
                />

                <Route
                  path="/talent-board"
                  element={
                    <SidebarRoute>
                      <TalentBoard />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/founders"
                  element={
                    <SidebarRoute>
                      <Founders />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/founders/group/:gid"
                  element={
                    <SidebarRoute>
                      <FounderGroup />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/project-vault"
                  element={
                    <SidebarRoute>
                      <ProjectTabs />
                      <ProjectVault />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/feedback/:projectId"
                  element={
                    <SidebarRoute>
                      <ProjectFeedback />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/disputes"
                  element={
                    <SidebarRoute>
                      <ProjectTabs />
                      <DisputePage />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/disputes/:projectId"
                  element={
                    <SidebarRoute>
                      <ProjectTabs />
                      <DisputePage />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/settings"
                  element={
                    <SidebarRoute>
                      <Settings />
                    </SidebarRoute>
                  }
                />
                {/* Legacy paid-membership URL - everything is free now. */}
                <Route path="/premium-success" element={<Navigate to="/dashboard" replace />} />
                {/* /cohort was linked from several places but never existed, so
                    a successful application landed on a 404. Redirect rather
                    than remove: notifications sent before this fix still use it. */}
                <Route path="/cohort" element={<Navigate to="/projects" replace />} />
                {/* Old addresses from when projects were grouped into cohorts */}
                <Route path="/cohort/apply-to-lead" element={<Navigate to="/apply-to-lead" replace />} />
                {/* Company-hosted cohorts are switched off (COMPANY_COHORTS_ENABLED in
                    config/companyAccess.js): send companies to their dashboard. */}
                <Route path="/company/host-cohort" element={<Navigate to={COMPANY_COHORTS_ENABLED ? '/projects/new-paid' : '/dashboard'} replace />} />
                <Route path="/company-cohorts" element={<Navigate to="/paid-projects" replace />} />
                <Route path="/company-cohorts/:cohortId" element={<OldPaidProjectRedirect />} />
                {/* Cohort: apply to lead (ranked choices, reviewed by admin/editor) */}
                <Route
                  path="/apply-to-lead"
                  element={
                    <SidebarRoute>
                      <ApplyToLead />
                    </SidebarRoute>
                  }
                />
                {/* Reviewer queue for lead applications (admin + editor) */}
                <Route
                  path="/admin/lead-applications"
                  element={<Navigate to="/admin/projects?view=applications" replace />}
                />
                {/* Company-hosted cohorts: company owns brief, team, timeline and pays members */}
                {/* Projects are created in cohorts (Create a cohort). */}
                <Route path="/projects/new-paid" element={<Navigate to="/admin/cohorts" replace />} />
                {/* All paid work now lives on the Projects board (one system). */}
                <Route path="/paid-projects" element={<Navigate to="/projects" replace />} />
                <Route
                  path="/paid-projects/:cohortId"
                  element={
                    <SidebarRoute>
                      <CompanyCohortDetail />
                    </SidebarRoute>
                  }
                />
                {/* Company membership (Talent Access) is retired: companies use Premium. */}
                <Route path="/partner" element={<Navigate to="/premium" replace />} />
                <Route path="/sponsor/dashboard" element={<Navigate to="/dashboard" replace />} />
                <Route path="/partner/activate" element={<Navigate to="/premium" replace />} />
                <Route path="/admin/activations" element={<Navigate to="/admin" replace />} />
                {/* PUBLIC, no login. A recruiter must be able to check a
 certificate in one click or verification is pointless. */}
                <Route path="/verify" element={<VerifyCertificate />} />
                <Route path="/verify/:certificateId" element={<VerifyCertificate />} />
                <Route path="/sponsor" element={<Navigate to="/support-our-mission" replace />} />
                <Route path="/my-connections" element={<Navigate to="/proof-wall" replace />} />
                <Route
                  path="/account"
                  element={
                    <SidebarRoute>
                      <Account />
                    </SidebarRoute>
                  }
                />

                <Route
                  path="/messages"
                  element={
                    <SidebarRoute>
                      <Messages />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/notifications"
                  element={
                    <SidebarRoute>
                      <NotificationsPage />
                    </SidebarRoute>
                  }
                />
                <Route path="/foundations" element={<Foundations />} />
                {/* Teacher: part of Learning, for staff and approved teachers (checked on the page and in Firestore rules) */}
                <Route path="/teacher" element={<BasicProtectedRoute><TeacherHome /></BasicProtectedRoute>} />
                <Route path="/teacher/new" element={<BasicProtectedRoute><TeacherEdit /></BasicProtectedRoute>} />
                <Route path="/teacher/:id" element={<BasicProtectedRoute><TeacherView /></BasicProtectedRoute>} />
                <Route path="/teacher/:id/edit" element={<BasicProtectedRoute><TeacherEdit /></BasicProtectedRoute>} />
                {/* Full screen: no app sidebar or header, like a student's interactive course */}
                <Route path="/teacher/:id/full" element={<BasicProtectedRoute><TeacherFull /></BasicProtectedRoute>} />
                <Route
                  path="/support"
                  element={
                    <SidebarRoute>
                      <Support />
                    </SidebarRoute>
                  }
                />

                <Route path="/members" element={<Navigate to="/talent-board" replace />} />
                <Route path="/directory" element={<Navigate to="/talent-board" replace />} />
                <Route
                  path="/members-directory"
                  element={<Navigate to="/talent-board" replace />}
                />

                <Route
                  path="/profile/:userEmail"
                  element={
                    <SidebarRoute>
                      <UserProfile />
                    </SidebarRoute>
                  }
                />
                <Route
                  path="/profile/:userEmail/followers"
                  element={<Navigate to="/proof-wall" replace />}
                />
                <Route
                  path="/profile/:userEmail/following"
                  element={<Navigate to="/proof-wall" replace />}
                />

                {/* Legacy redirects */}
                <Route path="/user/dashboard" element={<Navigate to="/dashboard" replace />} />
                <Route path="/payment" element={<Navigate to="/dashboard" replace />} />
                {/* Job board removed: a free board on a platform with no
                    traffic teaches companies we are a worse LinkedIn. */}
                <Route path="/jobs" element={<SidebarRoute><JobsBoard /></SidebarRoute>} />
                <Route path="/jobs/post" element={<Navigate to="/jobs/new" replace />} />
                <Route path="/jobs/new" element={<SidebarRoute><JobForm /></SidebarRoute>} />
                <Route path="/jobs/mine" element={<SidebarRoute><MyJobs /></SidebarRoute>} />
                <Route path="/jobs/:id" element={<SidebarRoute><JobDetail /></SidebarRoute>} />
                <Route path="/jobs/:id/edit" element={<SidebarRoute><JobForm /></SidebarRoute>} />
                <Route path="/premium" element={<SidebarRoute><Premium /></SidebarRoute>} />
                <Route path="/housing" element={<Navigate to="/dashboard" replace />} />
                <Route path="/finance" element={<Navigate to="/dashboard" replace />} />
                <Route path="/banking" element={<Navigate to="/dashboard" replace />} />
                <Route path="/hub" element={<Navigate to="/projects" replace />} />

                {/* 404 */}
                <Route
                  path="*"
                  element={
                    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
                      <div className="max-w-md w-full text-center bg-white rounded-2xl p-8 shadow-md">
                        <div className="w-20 h-20 mx-auto mb-6 bg-gradient-to-r from-red-500 to-red-600 rounded-2xl flex items-center justify-center">
                          <span className="text-4xl font-bold text-white">404</span>
                        </div>
                        <h1 className="text-2xl font-bold text-gray-900 mb-3">Page Not Found</h1>
                        <p className="text-gray-600 mb-8">
                          The page you are looking for does not exist.
                        </p>
                        <div className="space-y-3">
                          <button
                            onClick={() => (window.location.href = '/dashboard')}
                            className="w-full py-3 px-6 bg-pink-600 hover:bg-pink-700 text-white font-bold rounded-xl transition-all"
                          >
                            Go to Dashboard
                          </button>
                          <button
                            onClick={() => window.history.back()}
                            className="w-full py-3 px-6 bg-gray-100 hover:bg-gray-200 text-gray-900 font-bold rounded-xl border border-gray-300 transition-all"
                          >
                            Go Back
                          </button>
                        </div>
                      </div>
                    </div>
                  }
                />
              </Routes>
            </Suspense>
            </RouteErrorBoundary>
          </div>

          <ToastContainer
            position="top-right"
            autoClose={5000}
            hideProgressBar={false}
            newestOnTop={false}
            closeOnClick
            rtl={false}
            pauseOnFocusLoss
            draggable
            pauseOnHover
            theme="light"
            className="mt-4"
            toastClassName="text-xs sm:text-sm"
            toastStyle={{
              backgroundColor: 'white',
              border: '1px solid #E5E5E5',
              borderRadius: '0.6rem',
              color: '#111111',
              margin: '0.5rem',
              minHeight: '48px',
              padding: '0.5rem 0.75rem',
              maxWidth: '340px',
              boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)',
            }}
          />
        </Router>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
