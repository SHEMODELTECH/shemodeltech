// Global search - reachable from the search icon in the top bar (all screen
// sizes, including mobile/handheld). Members can search:
//   - MEMBERS by name or specialization (links to their profile - profiles
//     are viewable by everyone; this is a simple name lookup, NOT the curated
//     Talent Board with badge filtering and ranking)
//   - PROJECTS that are open now, by title, field or description (free and
//     paid; finished projects are in the Project Vault)
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { coursesForTrack, tracksWithCourses } from '../utils/foundationsCourses';
import { listPublished, toCatalogCourse } from '../utils/learningPublished';
import MentorBadge from '../components/MentorBadge';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { loadMemberDirectory } from '../utils/memberIndex';
import ProjectPayBadge from '../components/ProjectPayBadge';

// Search data kept in memory for 5 minutes while the app is open.
const SEARCH_CACHE = { at: 0, data: null };

const SearchPage = () => {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const inputRef = useRef(null);
  const [term, setTerm] = useState(searchParams.get('q') || '');
  const [members, setMembers] = useState([]);
  const [projects, setProjects] = useState([]);
  // Learning courses: built-in ones plus mentor courses published to Learning.
  const [published, setPublished] = useState([]);
  useEffect(() => {
    listPublished().then((l) => setPublished(l.map(toCatalogCourse))).catch(() => {});
  }, []);
  const allCourses = useMemo(
    () => [
      ...tracksWithCourses().flatMap((t) => coursesForTrack(t).map((c) => ({ ...c, track: t }))),
      ...published,
    ],
    [published]
  );
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!currentUser) { navigate('/login'); return; }
    inputRef.current?.focus();
  }, [currentUser, navigate]);

  // Keep the term in sync when a new search comes in from the top-bar search
  // bar while already on this page (the ?q= param changes without a remount).
  useEffect(() => {
    const q = searchParams.get('q') || '';
    setTerm(q);
  }, [searchParams]);

  // Load searchable data once. Matching happens client-side as you type.
  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    (async () => {
      try {
        // Reuse what we loaded in the last 5 minutes: every visit to Search used
        // to re-read up to 800 documents, which adds up in database costs.
        if (SEARCH_CACHE.data && Date.now() - SEARCH_CACHE.at < 5 * 60 * 1000) {
          setMembers(SEARCH_CACHE.data.members);
          setProjects(SEARCH_CACHE.data.projects);
          return;
        }
        // Members from the member directory (a few reads, everyone included);
        // open projects from the same list the public board uses (cached on
        // the server, so it costs no database reads here).
        const [members, projects] = await Promise.all([
          loadMemberDirectory().catch(() => []),
          fetch('/api/public-request')
            .then((r) => (r.ok ? r.json() : { projects: [] }))
            .then((j) => j.projects || [])
            .catch(() => []),
        ]);
        if (!active) return;
        SEARCH_CACHE.data = { members, projects };
        SEARCH_CACHE.at = Date.now();
        setMembers(members);
        setProjects(projects);
      } catch (e) {
        console.error('Search data load failed:', e);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [currentUser?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = term.trim().toLowerCase();

  const memberResults = useMemo(() => {
    if (!q) return [];
    return members
      .filter(u => {
        const name = (u.displayName || u.companyName || '').toLowerCase();
        const spec = (u.specialization || '').toLowerCase();
        return name.includes(q) || spec.includes(q);
      })
      .slice(0, 12);
  }, [q, members]);

  const projectResults = useMemo(() => {
    if (!q) return [];
    return projects
      .filter(p => {
        const title = (p.projectTitle || '').toLowerCase();
        const field = `${p.projectField || p.field || ''} ${p.industryTrack || ''} ${p.projectDescription || ''}`.toLowerCase();
        return title.includes(q) || field.includes(q);
      })
      .slice(0, 12);
  }, [q, projects]);

  const courseResults = useMemo(() => {
    if (!q) return [];
    return allCourses
      .filter((c) => `${c.title} ${c.summary || ''} ${c.authorName || ''}`.toLowerCase().includes(q))
      .slice(0, 12);
  }, [q, allCourses]);

  const total = memberResults.length + projectResults.length + courseResults.length;

  const SectionHeader = ({ children }) => (
    <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2 mt-6 first:mt-0">{children}</p>
  );

  return (
    <div className="max-w-6xl mx-auto">
      <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-1">Search</h1>
      <p className="text-gray-500 text-sm mb-5">Find members, projects, and courses.</p>

      {/* Search input */}
      <div className="relative mb-6">
        <svg className="w-5 h-5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input
          ref={inputRef}
          value={term}
          onChange={e => setTerm(e.target.value)}
          placeholder="Search members, projects, and courses…"
          className="w-full bg-white border border-gray-300 rounded-xl pl-11 pr-10 py-3 text-sm text-gray-900 placeholder-gray-400 focus:border-pink-500 focus:outline-none shadow-sm"
        />
        {term && (
          <button onClick={() => setTerm('')} className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-700" aria-label="Clear search">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pink-600"></div>
        </div>
      ) : !q ? (
        <div className="text-center py-14">
          <p className="text-gray-400 text-sm">Type to search across members, projects, and courses.</p>
        </div>
      ) : total === 0 ? (
        <div className="text-center py-14">
          <p className="text-gray-700 text-sm font-semibold mb-1">No results for "{term}"</p>
          <p className="text-gray-400 text-xs">Try a different name, project title, course, or track.</p>
        </div>
      ) : (
        <div>
          {memberResults.length > 0 && (
            <div>
              <SectionHeader>Members</SectionHeader>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {memberResults.map(u => (
                  <button
                    key={u.uid}
                    onClick={() => navigate(`/profile/${encodeURIComponent(u.uid)}`)}
                    className="w-full flex items-center gap-3 p-3 bg-white border border-gray-200 rounded-xl hover:border-pink-300 hover:bg-pink-50/40 transition-all text-left"
                  >
                    {u.photoURL ? (
                      <img src={u.photoURL} alt="" className="w-9 h-9 rounded-full object-cover flex-shrink-0" />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-pink-600 flex items-center justify-center text-white text-sm font-bold flex-shrink-0">
                        {(u.displayName || u.companyName || '?')[0]}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-gray-900 text-sm font-semibold truncate">{u.displayName || u.companyName}</p>
                      <p className="text-gray-400 text-xs truncate">{u.isCompany ? 'Company / Organisation' : (u.specialization || 'Member')}</p>
                    </div>
                    {u.isCompany && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500 flex-shrink-0">COMPANY</span>
                    )}
                    {!u.isCompany && <MentorBadge count={u.mentorApprovedCourses || 0} isMentor={!!u.isTeacher} size="sm" />}
                  </button>
                ))}
              </div>
            </div>
          )}

          {projectResults.length > 0 && (
            <div>
              <SectionHeader>Projects</SectionHeader>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {projectResults.map(p => (
                  <button
                    key={p.id}
                    onClick={() => navigate(`/projects/${p.id}`)}
                    className="w-full flex items-center gap-3 p-3 bg-white border border-gray-200 rounded-xl hover:border-pink-300 hover:bg-pink-50/40 transition-all text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-gray-900 text-sm font-semibold truncate">{p.projectTitle || 'Untitled project'}</p>
                      <p className="text-gray-400 text-xs truncate capitalize">
                        {(p.projectField || p.field || 'Project')}{p.status ? ` · ${({ active: 'open', lead_recruitment: 'looking for a lead', setup: 'getting set up' })[p.status] || p.status}` : ''}
                      </p>
                    </div>
                    <ProjectPayBadge isPaid={p.isPaid} size="sm" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {courseResults.length > 0 && (
            <div>
              <SectionHeader>Courses</SectionHeader>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {courseResults.map((c) => (
                  <button
                    key={c.track + c.slug}
                    onClick={() => navigate(`/learning/${c.track}/${c.slug}`)}
                    className="w-full flex items-center gap-3 p-3 bg-white border border-gray-200 rounded-xl hover:border-pink-300 hover:bg-pink-50/40 transition-all text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-gray-900 text-sm font-semibold truncate">{c.title}</p>
                      <p className="text-gray-400 text-xs truncate">
                        {[c.level, c.isMentorCourse ? `Mentor course${c.authorName ? ` by ${c.authorName}` : ''}` : 'Learning'].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SearchPage;
