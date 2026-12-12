// src/Pages/ProofWall.jsx
// The Proof Wall - a feed of verified achievements (not social posts).
// Reads system-generated events + limited work updates from the `activity` collection.
// Members can share a work-focused project update; everything else is auto-generated proof.

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { sendPush } from '../utils/pushNotifications';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  getActivity,
  logActivity,
  ACTIVITY_TYPES,
  toggleCelebrate,
  editUpdate,
  deleteActivityItem,
  withoutDeletedProjects,
} from '../utils/activityFeed';
import { doc, getDoc, getDocs, addDoc, collection, serverTimestamp, query, where, documentId, orderBy } from 'firebase/firestore';
import { db } from '../firebase/config';
import { toast } from 'react-toastify';
import { uploadImageToBlob, validateImageFile } from '../utils/blobStorage';
import { MentionTextarea } from '../components/MentionTextarea';
import UpdateActions from '../components/UpdateActions';
import FeaturedMentor from '../components/FeaturedMentor';
import EmojiPicker from '../components/EmojiPicker';
import ReportButton from '../components/ReportButton';
import WallActions, { useWallView } from '../components/WallActions';
import { loadStats, recordClick, statKey } from '../utils/wallStats';
import { isConfirmEmailError, writeErrorMessage } from '../utils/emailVerification';
import { formatTimeline, industryLabel, levelLabel, roleNames, skillTrackLabel } from '../utils/projectLabels';

const fmtAgo = (ts) => {
  try {
    const d = ts?.toDate ? ts.toDate() : ts ? new Date(ts) : null;
    if (!d) return '';
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
    return d.toLocaleDateString();
  } catch {
    return '';
  }
};

// Icon + color treatment per activity type (badge-forward "trophy wall" feel).
const typeStyle = {
  badge: {
    bg: 'bg-pink-100',
    fg: 'text-pink-600',
    shape: 'rounded-xl',
    icon: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z',
  },
  ship: {
    bg: 'bg-gray-100',
    fg: 'text-gray-900',
    shape: 'rounded-xl',
    icon: 'M13 10V3L4 14h7v7l9-11h-7z',
  },
  lead: {
    bg: 'bg-pink-100',
    fg: 'text-pink-600',
    shape: 'rounded-xl',
    icon: 'M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 2H21l-3 6 3 6h-8.5l-1-2H5a2 2 0 00-2 2zm9-13.5V9',
  },
  milestone: {
    bg: 'bg-pink-100',
    fg: 'text-pink-600',
    shape: 'rounded-xl',
    icon: 'M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z',
  },
  update: {
    bg: 'bg-gray-100',
    fg: 'text-gray-600',
    shape: 'rounded-full',
    icon: 'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z',
  },
};

// Render the headline sentence for each event type.
// Headlines are clickable: the person opens her profile, the project opens its
// page, and a badge explains how badges work.
// LinkedIn-style card: white, hairline border, small radius. Edge to edge on
// phones (no side borders or corners), rounded from small tablets up.
const CARD = 'bg-white border-y sm:border border-gray-200 sm:rounded-lg shadow-[0_1px_2px_rgba(0,0,0,0.04)]';
const SKILL_TRACKS = {
  TechDev: 'Development', TechQA: 'Quality Assurance', TechPO: 'Product / Project Owner', TechMO: 'Product / Project Owner',
  TechArchs: 'Architecture', TechLeads: 'Leadership', TechGuard: 'Cybersecurity',
};
const linkCls = 'font-semibold text-gray-900 hover:text-pink-700 hover:underline';
const renderHeadline = (a, go = {}) => {
  const name = go.profile ? (
    <button type="button" onClick={() => go.profile(a)} className={linkCls}>{a.actorName || 'A member'}</button>
  ) : <span className="font-semibold">{a.actorName || 'A member'}</span>;
  const proj = a.projectTitle ? (
    a.projectId && go.project ? (
      <button type="button" onClick={() => go.project(a)} className={linkCls}>{a.projectTitle}</button>
    ) : <span className="font-semibold">{a.projectTitle}</span>
  ) : null;
  switch (a.type) {
    case 'badge':
      return (
        <>
          {/* The badge name is plain text: the name already links to her profile. */}
          {name} earned the <span className="font-semibold">{a.badgeName}</span> badge
        </>
      );
    case 'ship':
      return (
        <>
          {name} shipped {proj}
        </>
      );
    case 'lead':
      return a.actorId ? (
        <>
          {name} stepped up to lead {proj}
        </>
      ) : (
        <>{proj} is looking for a lead</>
      );
    case 'milestone':
      return (
        <>
          {name} {a.meta ? a.meta.replace(/^Completed /, 'completed ') : 'reached a milestone'}
        </>
      );
    case 'update':
      return (
        <>
          {name} posted an update on {proj}
        </>
      );
    default:
      return <>{name}</>;
  }
};

// The same headline as plain text (for reposts and sharing).
const headlineText = (a) => {
  const who = a.actorName || 'A member';
  const proj = a.projectTitle || 'a project';
  switch (a.type) {
    case 'badge': return `${who} earned the ${a.badgeName || ''} badge`.replace(/\s+/g, ' ');
    case 'ship': return `${who} shipped ${proj}`;
    case 'lead': return a.actorId ? `${who} stepped up to lead ${proj}` : `${proj} is looking for a lead`;
    case 'milestone': return `${who} ${a.meta ? a.meta.replace(/^Completed /, 'completed ') : 'reached a milestone'}`;
    default: return `${who} on She Model Tech`;
  }
};

const FILTERS = [
  { id: 'all', label: 'All Activity' },
  { id: 'ship', label: 'Completed' },
  { id: 'badge', label: 'Badges' },
  { id: 'update', label: 'Updates' },
  { id: 'lead', label: 'Needs a lead' },
  { id: 'open', label: 'Open projects' },
];

// Companies see everything members see, plus a Top Talent tab.
const filtersFor = (isCompany) => (isCompany ? [...FILTERS, { id: 'talent', label: 'Top Talent' }] : FILTERS);

// Filter ids that map directly to an activity `type` in the feed. Everything else
// ('all', 'open', 'talent') loads the unfiltered feed and/or its own data source.
const ACTIVITY_TYPE_FILTERS = ['update', 'lead', 'badge', 'ship', 'milestone'];

// Fetch user docs in batches of 30 (one query per chunk instead of one read per user).
const fetchUsersByIds = async (ids) => {
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id))];
  const byId = {};
  for (let i = 0; i < unique.length; i += 30) {
    try {
      const snap = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', unique.slice(i, i + 30))));
      snap.docs.forEach((d) => { byId[d.id] = d.data(); });
    } catch (_) {}
  }
  return byId;
};

// A card that counts a view once it's at least half on screen.
const ViewBox = ({ statKey: k, me, ownerUid, onView, ready, children, ...rest }) => {
  const ref = useWallView(k, me, ownerUid, onView, ready);
  return <div ref={ref} {...rest}>{children}</div>;
};

// A short summary of a project: what it is, and what it needs.
const projectBriefText = (p) => String(p?.problemStatement || p?.projectDescription || p?.description || p?.summary || '').trim();
// One quiet line of project facts, for the preview strip under a post.
const projectFacts = (p, { showLead = false } = {}) => {
  if (!p) return '';
  const roles = roleNames(p);
  return [
    p.isPaid ? 'Paid' : null,
    roles.length ? `Roles: ${roles.slice(0, 3).join(', ')}${roles.length > 3 ? ` +${roles.length - 3}` : ''}` : null,
    industryLabel(p.industryTrack),
    formatTimeline(p.timeline),
    showLead && p.submitterName ? `Led by ${p.submitterName}` : null,
  ].filter(Boolean).join(' · ');
};

// Post text clamped to a few lines with a "…more" toggle, like a social feed.
const MoreText = ({ text, lines = 3, className = '' }) => {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);
  if (!text) return null;
  const clamp = { 3: 'line-clamp-3', 2: 'line-clamp-2' }[lines] || 'line-clamp-3';
  return (
    <div className={className}>
      <p ref={ref} className={`text-sm text-gray-900 leading-relaxed whitespace-pre-line break-words ${open ? '' : clamp}`}>{text}</p>
      {long && !open && (
        <button type="button" onClick={() => setOpen(true)} className="text-sm text-gray-500 hover:text-gray-900 hover:underline">
          …more
        </button>
      )}
    </div>
  );
};

// LinkedIn-style link preview: a full-width gray strip at the bottom of a
// post with a bold title and a muted line. Clicking it opens the page; an
// optional small outline button sits on the right (e.g. "Apply").
const PreviewStrip = ({ title, sub, onClick, href, action, onAction }) => {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-gray-900 truncate">{title}</span>
        {sub && <span className="block text-xs text-gray-500 truncate mt-0.5">{sub}</span>}
      </span>
      {action && (
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => { e.stopPropagation(); e.preventDefault(); (onAction || onClick)?.(); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); (onAction || onClick)?.(); } }}
          className="flex-shrink-0 rounded-full border border-pink-600 text-pink-700 hover:bg-pink-50 px-3.5 py-1 text-sm font-semibold"
        >
          {action}
        </span>
      )}
    </>
  );
  const cls = '-mx-4 mt-3 flex items-center gap-3 bg-gray-100 hover:bg-gray-200/70 px-4 py-2.5 text-left transition-colors w-[calc(100%+2rem)]';
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClick} className={cls}>{body}</a>
  ) : (
    <button type="button" onClick={onClick} className={cls}>{body}</button>
  );
};

const MENU_ITEM = 'w-full px-4 py-2 text-left text-sm font-semibold text-gray-700 hover:bg-gray-50';
// The "⋯" menu at the top right of a post (Edit / Delete / Report).
const PostMenu = ({ open, onToggle, children }) => (
  <div className="relative flex-shrink-0 -mr-2 -mt-1">
    <button type="button" onClick={onToggle} aria-label="More options" aria-expanded={open}
      className="w-8 h-8 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 hover:text-gray-900">
      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
    </button>
    {open && (
      <div className="absolute right-0 top-full mt-1 z-20 min-w-[140px] bg-white border border-gray-200 rounded-lg shadow-lg py-1 flex flex-col items-stretch">
        {children}
      </div>
    )}
  </div>
);

const ProofWall = () => {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  // Opened from a shared link (?post=ID): scroll to that update once it loads.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('post');
    if (!id || !items.length) return;
    const el = document.getElementById(`post-${id}`);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('ring-2', 'ring-pink-400'); }
  }, [items]);
  const [posterInfo, setPosterInfo] = useState({}); // actorId -> { photoURL, email, name }
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState(null); // full-size image URL when an image is tapped
  const [filter, setFilter] = useState('all');
  const [myData, setMyData] = useState(null);
  const isAdminRef = useRef(false);
  isAdminRef.current = myData?.role === 'admin';

  // Share-update composer
  const [showCompose, setShowCompose] = useState(false);
  // LinkedIn-style "start a post": the quick buttons open the composer and jump
  // straight to the image picker or the link field.
  const imageInputRef = useRef(null);
  const linkInputRef = useRef(null);
  const [showLinkField, setShowLinkField] = useState(false);
  const openCompose = (focus) => {
    setShowCompose(true);
    if (focus === 'link') setShowLinkField(true);
    setTimeout(() => {
      if (focus === 'photo') imageInputRef.current?.click();
      else if (focus === 'link') linkInputRef.current?.focus();
      else composeTextareaRef.current?.focus();
    }, 50);
  };
  const [updateText, setUpdateText] = useState('');
  const [updateProject, setUpdateProject] = useState('');
  const [updateLink, setUpdateLink] = useState('');
  const [updateImage, setUpdateImage] = useState(null); // {file, preview}
  const [updateMentions, setUpdateMentions] = useState([]); // [{uid, name}]
  const [uploadingImg, setUploadingImg] = useState(false);
  const [posting, setPosting] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState(null);
  const [menuId, setMenuId] = useState(null); // which post's ⋯ menu is open
  const [editText, setEditText] = useState('');
  const [editProject, setEditProject] = useState('');
  // Emoji buttons: the composer's MentionTextarea keeps its own ref, so find its textarea.
  const composeWrapRef = useRef(null);
  const composeTextareaRef = { get current() { return composeWrapRef.current?.querySelector('textarea') || null; } };
  const editTextareaRef = useRef(null);

  const uid = currentUser?.uid;
  const me = useMemo(
    () => (uid ? { uid, name: myData?.displayName || currentUser?.displayName || 'A member', photoURL: myData?.photoURL || currentUser?.photoURL || null } : null),
    [uid, myData?.displayName, myData?.photoURL, currentUser?.displayName, currentUser?.photoURL]
  );

  // Views, clicks and reactions for every card (wall_stats).
  const [stats, setStats] = useState({});
  const [statsReady, setStatsReady] = useState(() => new Set()); // cards whose numbers have loaded
  const setStat = useCallback((key, next) => setStats((s) => ({ ...s, [key]: next })), []);
  const addOne = useCallback((key, field) => setStats((s) => ({ ...s, [key]: { ...(s[key] || {}), [field]: ((s[key] || {})[field] || 0) + 1 } })), []);
  // Count a click on a card, then go where it points.
  const clickThen = (key, ownerUid, fn) => () => {
    if (me && recordClick(key, me, ownerUid)) addOne(key, 'clicks');
    if (fn) fn();
  };

  // Optimistic celebrate toggle
  const handleCelebrate = async (a) => {
    if (!uid) return;
    const celebrated = (a.celebratedBy || []).includes(uid);
    const myName = myData?.displayName || currentUser?.displayName || 'You';
    const myPhoto = myData?.photoURL || currentUser?.photoURL || '';
    setItems((prev) =>
      prev.map((x) => {
        if (x.id !== a.id) return x;
        const names = { ...(x.celebratedByNames || {}) };
        const photos = { ...(x.celebratedByPhotos || {}) };
        if (celebrated) {
          delete names[uid];
          delete photos[uid];
        } else {
          names[uid] = myName;
          photos[uid] = myPhoto;
        }
        return {
          ...x,
          celebratedBy: celebrated
            ? (x.celebratedBy || []).filter((u) => u !== uid)
            : [...(x.celebratedBy || []), uid],
          celebrateCount: Math.max(0, (x.celebrateCount || 0) + (celebrated ? -1 : 1)),
          celebratedByNames: names,
          celebratedByPhotos: photos,
        };
      })
    );
    try {
      await toggleCelebrate(a.id, uid, celebrated, myName, myPhoto);
    } catch (e) {
      console.error(e);
      toast.error('Could not update reaction.');
      load(filter);
    }
  };

  const startEdit = (a) => {
    setEditingId(a.id);
    setEditText(a.text || '');
    setEditProject(a.projectTitle || '');
  };

  const saveEdit = async (a) => {
    if (!editText.trim()) {
      toast.error("Update can't be empty.");
      return;
    }
    try {
      await editUpdate(a.id, editText.trim(), editProject.trim());
      setItems((prev) =>
        prev.map((x) =>
          x.id === a.id ? { ...x, text: editText.trim(), projectTitle: editProject.trim() } : x
        )
      );
      setEditingId(null);
      toast.success('Update edited.');
    } catch (e) {
      console.error(e);
      toast.error('Could not save edit.');
    }
  };

  const handleDelete = async (a) => {
    if (!window.confirm(a.type === 'update' ? 'Delete this update? This cannot be undone.' : 'Remove this from the Proof Wall? This cannot be undone.')) return;
    try {
      await deleteActivityItem(a.id);
      setItems((prev) => prev.filter((x) => x.id !== a.id));
      toast.success(a.type === 'update' ? 'Update deleted.' : 'Removed from the Proof Wall.');
    } catch (e) {
      console.error(e);
      toast.error('Could not delete.');
    }
  };

  const load = useCallback(async (f) => {
    setLoading(true);
    try {
      // 'all' (and non-type tabs like 'open'/'talent') load the unfiltered feed.
      const typeFilter = ACTIVITY_TYPE_FILTERS.includes(f) ? f : null;
      // Hide entries for projects that were deleted (admins also clear them out).
      let rows = await withoutDeletedProjects(await getActivity(50, typeFilter), { cleanUp: isAdminRef.current });
      // "Needs a lead" is only the calls for a lead, not "X stepped up to lead".
      if (f === 'lead') rows = rows.filter((r) => !r.actorId);
      setItems(rows);
    } catch (e) {
      console.error('load proof wall failed', e);
      toast.error('Could not load the Proof Wall. Please refresh.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Open projects: have a lead (status 'active') and are still accepting collaborator
  // applications (applicationsOpen !== false). Queried live so closed ones drop off.
  const [openProjects, setOpenProjects] = useState([]);
  const [loadingOpen, setLoadingOpen] = useState(false);

  useEffect(() => {
    if (filter !== 'open' && filter !== 'all') return;
    let active = true;
    (async () => {
      setLoadingOpen(true);
      try {
        const { collection: col, getDocs, query: q, where, limit: lim } = await import('firebase/firestore');
        // Avoid composite-index needs: filter by status only, then refine in JS.
        // Capped so the feed never downloads an unbounded project list. The
        // "all" feed only shows two open projects, so it fetches just a few.
        const snap = await getDocs(q(col(db, 'projects'), where('status', '==', 'active'), lim(filter === 'all' ? 6 : 200)));
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((p) => p.applicationsOpen !== false && p.unpublished !== true);
        if (active) setOpenProjects(list);
      } catch (e) {
        console.error('load open projects failed', e);
        if (active) setOpenProjects([]);
      } finally {
        if (active) setLoadingOpen(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [filter]);

  // Top Talent (companies): members who recently earned badges or are highly rated
  // Each links to their profile.
  const [talent, setTalent] = useState([]);
  const [loadingTalent, setLoadingTalent] = useState(false);
  // "Recommended for you": members who recently earned badges (not you).
  // The order changes once a day so the same three don't sit there forever.
  const [recMore, setRecMore] = useState(false);
  const recommended = useMemo(() => {
    const others = talent.filter((m) => m.uid && m.uid !== currentUser?.uid);
    if (!others.length) return [];
    const start = Math.floor(Date.now() / 86400000) % others.length;
    return [...others.slice(start), ...others.slice(0, start)];
  }, [talent, currentUser?.uid]);

  useEffect(() => {
    // Everyone gets "Recommended for you" on All Activity; the Top Talent tab is for companies.
    if (!myData || (filter !== 'talent' && filter !== 'all') || (filter === 'talent' && !myData.isCompany)) return;
    let active = true;
    (async () => {
      setLoadingTalent(true);
      try {
        const { collection: col, getDocs, query: q, limit: lim } = await import('firebase/firestore');

        // Recent badges, newest first, one card per member: the badge, and the
        // project it was earned on. Members under 18 are never listed.
        let badgeSnap;
        try {
          badgeSnap = await getDocs(q(col(db, 'member_badges'), orderBy('awardedAt', 'desc'), lim(120)));
        } catch (_) {
          badgeSnap = await getDocs(q(col(db, 'member_badges'), lim(120)));
        }
        const badgeRows = badgeSnap.docs.map((d) => d.data())
          .sort((x, y) => (y.awardedAt?.seconds || 0) - (x.awardedAt?.seconds || 0));
        const byUser = new Map();
        badgeRows.forEach((b) => {
          if (!b.memberUid) return;
          const cur = byUser.get(b.memberUid);
          if (!cur) byUser.set(b.memberUid, { latest: b, count: 1 });
          else cur.count += 1;
        });
        const uids = [...byUser.keys()];
        const usersById = await fetchUsersByIds(uids);
        const cards = uids
          .map((id) => {
            const u = usersById[id];
            if (!u || u.isMinor || u.isCompany) return null;
            const { latest } = byUser.get(id);
            return {
              uid: id,
              email: u.email || null,
              name: u.displayName || latest.memberName || 'Member',
              photoURL: u.photoURL || null,
              specialization: u.specialization || '',
              track: skillTrackLabel(u.primarySkillTrack),
              level: levelLabel(u.experienceLevel),
              badgeCount: Array.isArray(u.badges) ? u.badges.length : byUser.get(id).count,
              badgeName: [latest.badgeName, latest.badgeLevel].filter(Boolean).join(' · '),
              badgeProjectId: latest.projectId || null,
              badgeProjectTitle: latest.projectTitle || '',
              badgeAt: latest.awardedAt || null,
            };
          })
          .filter(Boolean);
        if (active) setTalent(cards.slice(0, 30));
      } catch (e) {
        console.error('load talent failed', e);
        if (active) setTalent([]);
      } finally {
        if (active) setLoadingTalent(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [filter, myData]);

  // Companies see the proof (badges earned, projects shipped, updates) that
  // helps them find talent; they don't see calls for leads, which are for members.
  // She Model Tech staff (admins and editors) always see everything.
  const isStaffViewer = ['admin', 'editor'].includes(myData?.role);
  const companyHiddenTypes = []; // companies see everything members see
  const visibleItems = myData?.isCompany && !isStaffViewer
    ? items.filter((a) => !companyHiddenTypes.includes(a.type))
    : items;

  // "Needs a lead" posts show a short summary of the project, so people know
  // what they'd lead before they click.
  const [leadProjects, setLeadProjects] = useState({});
  const leadIdsKey = [...new Set(items.filter((a) => a.type === 'lead' && a.projectId).map((a) => a.projectId))].sort().join(',');
  useEffect(() => {
    const ids = leadIdsKey ? leadIdsKey.split(',') : [];
    if (!ids.length) return undefined;
    let alive = true;
    (async () => {
      const found = {};
      for (let i = 0; i < ids.length; i += 30) {
        try {
          // eslint-disable-next-line no-await-in-loop
          const snap = await getDocs(query(collection(db, 'projects'), where(documentId(), 'in', ids.slice(i, i + 30))));
          snap.docs.forEach((d) => { found[d.id] = { id: d.id, ...d.data() }; });
        } catch (_) { /* no summary for these */ }
      }
      if (alive) setLeadProjects((prev) => ({ ...prev, ...found }));
    })();
    return () => { alive = false; };
  }, [leadIdsKey]);

  // Views, clicks and reactions for the cards on screen.
  const statKeysKey = [
    ...items.map((a) => statKey('a', a.id)),
    ...(filter === 'all' ? openProjects.slice(0, 2) : openProjects).map((p) => statKey('p', p.id)),
    ...talent.map((m) => statKey('t', m.uid)),
  ].filter(Boolean).sort().join(',');
  useEffect(() => {
    const keys = statKeysKey ? statKeysKey.split(',') : [];
    if (!uid || !keys.length) return undefined;
    let alive = true;
    loadStats(keys).then((found) => {
      if (!alive) return;
      setStats((prev) => ({ ...prev, ...found }));
      setStatsReady((prev) => { const next = new Set(prev); keys.forEach((x) => next.add(x)); return next; });
    });
    return () => { alive = false; };
  }, [statKeysKey, uid]);

  useEffect(() => {
    load(filter);
  }, [filter, load]);

  // Resolve the poster's avatar + email (for the profile link) once per user.
  useEffect(() => {
    const ids = [...new Set(items.map((a) => a.actorId).filter(Boolean))].filter(
      (id) => !posterInfo[id]
    );
    if (ids.length === 0) return;
    let cancelled = false;
    (async () => {
      const usersById = await fetchUsersByIds(ids);
      const entries = ids.map((uid) => {
        const u = usersById[uid];
        return u
          ? [uid, { photoURL: u.photoURL || null, email: u.email || null, name: u.displayName || null }]
          : [uid, { photoURL: null, email: null, name: null }];
      });
      if (!cancelled)
        setPosterInfo((prev) => {
          const next = { ...prev };
          entries.forEach(([k, v]) => {
            next[k] = v;
          });
          return next;
        });
    })();
    return () => {
      cancelled = true;
    };
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!currentUser) return;
    getDoc(doc(db, 'users', currentUser.uid))
      .then((s) => {
        if (s.exists()) setMyData({ uid: currentUser.uid, ...s.data() });
      })
      .catch(() => {});
  }, [currentUser?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Release the composer's image preview URL when it's replaced or the page unmounts.
  useEffect(() => {
    const url = updateImage?.preview;
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [updateImage]);

  const handlePostUpdate = async () => {
    if (!updateText.trim() || !updateProject.trim()) {
      toast.error('Add a project name and your update.');
      return;
    }
    setPosting(true);
    try {
      // Upload image if one was attached (same Vercel Blob flow as the workspace).
      let imageUrl = null;
      if (updateImage) {
        setUploadingImg(true);
        const result = await uploadImageToBlob(updateImage.file, 'proof-update');
        imageUrl = result?.url || result || null;
        setUploadingImg(false);
      }

      // Keep only people whose "@First Last" is still in the text.
      const kept = updateMentions.filter((m) => updateText.includes(`@${m.name}`));
      const newPostId = await logActivity({
        type: 'update',
        actorId: currentUser.uid,
        actorName: myData?.displayName || 'A member',
        projectTitle: updateProject.trim(),
        text: updateText.trim(),
        link: updateLink.trim() || null,
        imageUrl,
        mentions: kept,
      }, { throwErrors: true });

      // Notification to the author so it shows under "My Posts".
      try {
        await addDoc(collection(db, 'notifications'), {
          userId: currentUser.uid,
          type: 'my_post',
          message: `You shared an update on "${updateProject.trim()}".`,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      } catch (_) {}

      // Notification to each mentioned teammate so it shows under "Mentions".
      for (const m of kept) {
        if (!m.uid || m.uid === currentUser.uid) continue;
        try {
          await addDoc(collection(db, 'notifications'), {
            userId: m.uid,
            type: 'mention',
            link: newPostId ? `/proof-wall?post=${newPostId}` : '/proof-wall',
            message: `${myData?.displayName || 'A member'} mentioned you in an update on "${updateProject.trim()}".`,
            mentionedByName: myData?.displayName || 'A member',
            mentionedByPhoto: myData?.photoURL || null,
            isRead: false,
            createdAt: serverTimestamp(),
          });
        } catch (_) {}
      }
      const tagged = kept.filter((m) => m.uid && m.uid !== currentUser.uid).map((m) => m.uid);
      if (tagged.length) {
        sendPush({
          recipientUids: tagged,
          title: 'You were mentioned',
          body: `${myData?.displayName || 'A member'} mentioned you in an update on "${updateProject.trim()}".`,
          link: newPostId ? `/proof-wall?post=${newPostId}` : '/proof-wall',
          level: 'social',
        });
      }

      toast.success('Update shared.');
      setUpdateText('');
      setUpdateProject('');
      setUpdateLink('');
      setUpdateImage(null);
      setUpdateMentions([]);
      setShowCompose(false);
      setShowLinkField(false);
      // Land on All Activity so the author sees her post in the feed, instead
      // of staying on a tab (e.g. Top Talent) where it will never appear.
      if (filter !== 'all') setFilter('all');
      else load('all');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      console.error(e);
      // Show the real reason. A generic message here cost real debugging time
      // when the actual cause (image storage not configured) was known.
      toast.error(isConfirmEmailError(e)
        ? writeErrorMessage(e)
        : e?.message ? `Could not share your update: ${e.message}` : 'Could not share your update.');
      setUploadingImg(false);
    }
    setPosting(false);
  };

  const handleUpdateImageSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const v = validateImageFile(file);
    if (v && v.valid === false) {
      toast.error(v.error || 'Invalid image.');
      return;
    }
    setUpdateImage({ file, preview: URL.createObjectURL(file) });
  };

  // Left-column profile card details (LinkedIn-style "me" card).
  const myName = myData?.displayName || currentUser?.displayName || 'Member';
  const myPhoto = myData?.photoURL || currentUser?.photoURL || null;
  const myHeadline = myData?.isCompany
    ? (myData?.companyName || 'Company account')
    : [SKILL_TRACKS[myData?.primarySkillTrack] || myData?.primarySkillTrack, myData?.specialization].filter(Boolean).join(' · ');
  const myPlace = [myData?.city, myData?.country].filter(Boolean).join(', ');
  const myBadges = Math.max(
    Array.isArray(myData?.badges) ? myData.badges.length : 0,
    Number(myData?.totalBadges) || 0,
  );
  const avatar = (size) => (myPhoto ? (
    <img src={myPhoto} alt="" className={`${size} rounded-full object-cover flex-shrink-0`} />
  ) : (
    <span className={`${size} rounded-full bg-pink-600 text-white font-bold flex items-center justify-center flex-shrink-0`} aria-hidden="true">
      {(myName || currentUser?.email || '?')[0].toUpperCase()}
    </span>
  ));

  // "Recommended for you" card, shown inside the All Activity feed.
  // Follow isn't part of She Model Tech, so each person gets a "View" button.
  const recShown = recommended.slice(0, recMore ? 8 : 3);
  const recCard = filter === 'all' && recShown.length > 0 ? (
    <div className={`${CARD} pt-3 overflow-hidden`}>
      <p className="px-4 text-sm font-semibold text-gray-900">Recommended for you</p>
      <ul className="mt-1">
        {recShown.map((m, i) => {
          const go = clickThen(statKey('t', m.uid), m.uid, () => navigate(`/profile/${m.uid}`));
          const headline = [...new Set([m.specialization, m.track, m.level].filter(Boolean))].slice(0, 2).join(' · ') || 'She Model Tech member';
          const sub = m.badgeName
            ? `Earned ${m.badgeName}${m.badgeProjectTitle ? ` on ${m.badgeProjectTitle}` : ''}`
            : (m.level || '');
          return (
            <li key={m.uid} className={`flex items-center gap-3 px-4 py-3 ${i > 0 ? 'border-t border-gray-100' : ''}`}>
              <button type="button" onClick={go} className="flex-shrink-0 rounded-full" aria-label={`View ${m.name}'s profile`}>
                {m.photoURL ? (
                  <img src={m.photoURL} alt="" loading="lazy" className="w-14 h-14 rounded-full object-cover" />
                ) : (
                  <span className="w-14 h-14 rounded-full bg-pink-600 text-white flex items-center justify-center text-lg font-bold">
                    {(m.name || 'M').charAt(0).toUpperCase()}
                  </span>
                )}
              </button>
              <button type="button" onClick={go} className="min-w-0 flex-1 text-left group">
                <span className="block text-sm font-semibold text-gray-900 truncate group-hover:underline">{m.name}</span>
                <span className="block text-xs text-gray-700 leading-snug line-clamp-2">{headline}</span>
                {sub && <span className="block text-xs text-gray-500 truncate mt-0.5">{sub}</span>}
              </button>
              <button type="button" onClick={go}
                className="flex-shrink-0 inline-flex items-center gap-1 rounded-full border border-pink-600 text-pink-700 hover:bg-pink-50 hover:ring-1 hover:ring-pink-600 px-4 py-1.5 text-sm font-semibold transition-colors">
                View
              </button>
            </li>
          );
        })}
      </ul>
      {recommended.length > 3 && (
        <button type="button" onClick={() => setRecMore((x) => !x)}
          className="w-full border-t border-gray-100 py-3 text-sm font-semibold text-gray-600 hover:bg-gray-50 hover:text-gray-900 inline-flex items-center justify-center gap-1.5">
          {recMore ? 'Show less' : 'Show more'}
          <svg className={`w-4 h-4 ${recMore ? '-rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" /></svg>
        </button>
      )}
    </div>
  ) : null;

  return (
    // LinkedIn-style feed: soft gray page, white cards, three centred columns on
    // wide screens (profile | feed | info), two on laptops, one on phones.
    <div className="bg-[#f4f2ee] min-h-[calc(100vh-4rem)] sm:min-h-[calc(100vh-72px)] py-2 sm:py-6 sm:px-4 lg:px-6">
    <h1 className="sr-only">Proof Wall</h1>
    <div className="w-full max-w-[576px] xl:max-w-[880px] 2xl:max-w-[1128px] mx-auto xl:grid xl:grid-cols-[minmax(0,1fr)_300px] 2xl:grid-cols-[225px_minmax(0,1fr)_300px] xl:gap-6 xl:items-start">

    {/* Left: your profile card + shortcuts (wide screens) */}
    <aside className="hidden 2xl:block sticky top-24 space-y-2">
      <div className={`${CARD} overflow-hidden`}>
        <div className="h-14 bg-gradient-to-r from-pink-600 via-fuchsia-600 to-purple-700" />
        <div className="px-4 pb-4 -mt-9">
          <button type="button" onClick={() => uid && navigate(`/profile/${uid}`)} className="rounded-full ring-4 ring-white block" aria-label="View your profile">
            {avatar('w-[72px] h-[72px] text-2xl')}
          </button>
          <button type="button" onClick={() => uid && navigate(`/profile/${uid}`)} className="block mt-2 text-left text-lg font-bold text-gray-900 leading-tight hover:underline">
            {myName}
          </button>
          {myHeadline && <p className="text-xs text-gray-700 mt-1 leading-snug">{myHeadline}</p>}
          {myPlace && <p className="text-xs text-gray-500 mt-0.5">{myPlace}</p>}
        </div>
      </div>
      <div className={`${CARD} py-2`}>
        <button type="button" onClick={() => navigate('/badges')} className="w-full flex items-center justify-between px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50">
          <span>Badges earned</span>
          <span className="text-pink-700 text-sm font-bold">{myBadges}</span>
        </button>
        {uid && (
          <button type="button" onClick={() => navigate(`/profile/${uid}`)} className="w-full flex items-center justify-between px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50">
            <span>View my profile</span>
            <span aria-hidden="true" className="text-gray-400">›</span>
          </button>
        )}
      </div>
      <div className={`${CARD} py-3`}>
        <p className="px-4 pb-1 text-xs font-semibold text-gray-900">Shortcuts</p>
        {[
          ['/projects', 'Projects'],
          ['/my-workspaces', 'My workspaces'],
          ['/learning', 'Learning'],
          ['/events', 'Events'],
        ].filter(([path]) => !(myData?.isCompany && (path === '/my-workspaces' || path === '/learning'))).map(([path, label]) => (
          <button key={path} type="button" onClick={() => navigate(path)} className="w-full text-left px-4 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 hover:text-pink-700">
            {label}
          </button>
        ))}
      </div>
    </aside>

    {/* Centre: the feed */}
    <div className="w-full min-w-0">
      {/* Start a post (shown by default, like LinkedIn) */}
      {!showCompose && (
        <div className={`${CARD} px-4 pt-3 pb-1 mb-2`}>
          <div className="flex items-center gap-2">
            {avatar('w-12 h-12')}
            <button
              onClick={() => openCompose()}
              className="flex-1 text-left rounded-full border border-gray-400 hover:bg-gray-100 px-4 h-12 text-sm font-semibold text-gray-600 transition-colors"
            >
              {myData?.isCompany ? 'Share a company update' : 'Share a project update'}
            </button>
          </div>
          <div className="flex justify-around mt-1">
            {[
              ['photo', 'Photo', 'text-pink-600', 'M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z'],
              ['link', 'Link', 'text-gray-900', 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1'],
              ['write', myData?.isCompany ? 'Update' : 'Progress', 'text-pink-600', 'M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z'],
            ].map(([k, label, color, d]) => (
              <button
                key={k}
                onClick={() => openCompose(k)}
                className="flex items-center justify-center gap-2 px-3 sm:px-4 py-3 rounded-md hover:bg-gray-100 text-sm font-semibold text-gray-600"
              >
                <svg className={`w-6 h-6 ${color}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={d} />
                </svg>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Composer: one box, like a social "create post" window. Your name on
          top, a light title line, a big borderless text area, image and link
          previews inside the box, and a toolbar of icons at the bottom. */}
      {showCompose && (
        <div className={`${CARD} mb-2`}>
          <div className="flex items-center gap-3 px-4 pt-4">
            {avatar('w-12 h-12')}
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-gray-900 truncate">{myData?.displayName || currentUser?.displayName || 'You'}</p>
              <p className="text-xs text-gray-500">Posting to the Proof Wall</p>
            </div>
            <button
              type="button"
              onClick={() => { setShowCompose(false); setUpdateImage(null); setUpdateMentions([]); setUpdateLink(''); setShowLinkField(false); }}
              aria-label="Close"
              className="w-9 h-9 -mr-2 rounded-full flex items-center justify-center text-gray-500 hover:bg-gray-100 hover:text-gray-900"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>

          <div className="px-4 pt-3">
            {/* Title: a quiet first line inside the same box */}
            <input
              value={updateProject}
              onChange={(e) => setUpdateProject(e.target.value)}
              placeholder={myData?.isCompany ? 'What is this update about?' : 'Which project is this about?'}
              aria-label={myData?.isCompany ? 'What is this update about?' : 'Which project is this about?'}
              className="w-full border-0 p-0 text-base font-semibold text-gray-900 placeholder-gray-400 focus:ring-0 focus:outline-none"
            />
            <div ref={composeWrapRef} className="mt-2">
              <MentionTextarea
                plainNames
                value={updateText}
                onChange={setUpdateText}
                onMentionSelect={(user) => {
                  const uid = user.uid || user.id;
                  const name = ((user.firstName && user.lastName) ? `${user.firstName} ${user.lastName}` : (user.displayName || user.name || user.email)).trim();
                  setUpdateMentions((prev) =>
                    prev.some((m) => m.uid === uid) ? prev : [...prev, { uid, name }]
                  );
                }}
                placeholder={
                  myData?.isCompany
                    ? 'Share your thoughts… Type @ to mention someone.'
                    : 'Share your progress… Type @ to mention a team member.'
                }
                rows={5}
                className="w-full border-0 p-0 text-base text-gray-900 placeholder-gray-500 leading-relaxed focus:ring-0 focus:outline-none resize-none min-h-[120px]"
              />
            </div>

            {updateMentions.length > 0 && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600 mt-1">
                <span>With</span>
                {updateMentions.map((m) => (
                  <span key={m.uid} className="inline-flex items-center gap-1 font-semibold text-gray-900">
                    {m.name}
                    <button
                      type="button"
                      onClick={() => setUpdateMentions((prev) => prev.filter((x) => x.uid !== m.uid))}
                      aria-label={`Remove ${m.name}`}
                      className="text-gray-400 hover:text-gray-700"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </p>
            )}

            {/* Link: shown inside the box once the link icon is pressed */}
            {(showLinkField || updateLink) && (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-gray-100 px-3 py-2">
                <svg className="w-4 h-4 text-gray-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" /></svg>
                <input
                  ref={linkInputRef}
                  value={updateLink}
                  onChange={(e) => setUpdateLink(e.target.value)}
                  placeholder={myData?.isCompany ? 'Paste a link' : 'Paste a link to your live site, demo or published work'}
                  aria-label="Link"
                  className="flex-1 min-w-0 bg-transparent border-0 p-0 text-sm text-gray-900 placeholder-gray-500 focus:ring-0 focus:outline-none"
                />
                <button type="button" onClick={() => { setUpdateLink(''); setShowLinkField(false); }} aria-label="Remove link" className="text-gray-400 hover:text-gray-700 text-lg leading-none">×</button>
              </div>
            )}

            {/* Image preview inside the box */}
            {updateImage && (
              <div className="relative mt-3 rounded-lg overflow-hidden bg-gray-100">
                <img src={updateImage.preview} alt="Attached to your post" className="block w-full max-h-80 object-contain" />
                <button
                  type="button"
                  onClick={() => setUpdateImage(null)}
                  aria-label="Remove image"
                  className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/60 hover:bg-black/75 text-white flex items-center justify-center"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
            )}
          </div>

          {/* Toolbar: emoji, image, link, then Post on the right */}
          <div className="flex items-center gap-1 px-3 py-3 mt-3 border-t border-gray-100">
            <EmojiPicker targetRef={composeTextareaRef} value={updateText} onChange={setUpdateText} up />
            <label className="w-9 h-9 rounded-full flex items-center justify-center text-gray-600 hover:bg-gray-100 hover:text-gray-900 cursor-pointer" title="Add an image" aria-label="Add an image">
              <input ref={imageInputRef} type="file" accept="image/*" onChange={handleUpdateImageSelect} className="hidden" />
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
            </label>
            <button
              type="button"
              onClick={() => { setShowLinkField(true); setTimeout(() => linkInputRef.current?.focus(), 30); }}
              title="Add a link"
              aria-label="Add a link"
              className={`w-9 h-9 rounded-full flex items-center justify-center hover:bg-gray-100 ${showLinkField || updateLink ? 'text-pink-700' : 'text-gray-600 hover:text-gray-900'}`}
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" /></svg>
            </button>
            <button
              type="button"
              onClick={handlePostUpdate}
              disabled={posting || uploadingImg || !updateText.trim()}
              className="ml-auto bg-pink-600 hover:bg-pink-700 text-white text-sm font-semibold px-5 py-1.5 rounded-full disabled:bg-gray-200 disabled:text-gray-500"
            >
              {uploadingImg ? 'Uploading…' : posting ? 'Posting…' : 'Post'}
            </button>
          </div>
        </div>
      )}

      {/* "Sort by"-style filter: a thin divider with a compact dropdown */}
      <div className="flex items-center gap-2 px-3 sm:px-0 mb-2">
        <hr className="flex-1 border-gray-300" />
        <label className="flex items-center gap-1 text-xs text-gray-600">
          <span>Show:</span>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter the Proof Wall"
            className="bg-transparent border-0 p-0 pr-5 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-0 cursor-pointer"
          >
            {filtersFor(myData?.isCompany).map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>
        </label>
      </div>

      {/* Wall */}
      {filter === 'talent' && myData?.isCompany ? (
        loadingTalent ? (
          <div className="flex justify-center py-16">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pink-600"></div>
          </div>
        ) : talent.length === 0 ? (
          <div className="text-center py-16">
            <div className="w-14 h-14 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3">
              <svg
                className="w-7 h-7 text-gray-400"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-1.13a4 4 0 10-4-4 4 4 0 004 4z"
                />
              </svg>
            </div>
            <p className="text-gray-900 font-semibold">No talent to show yet</p>
            <p className="text-gray-500 text-sm mt-1">Members who earn badges will appear here.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {talent.map((m) => {
              const k = statKey('t', m.uid);
              const profile = m.uid ? `/profile/${m.uid}` : null;
              const facts = [m.track, m.level].filter(Boolean);
              return (
                <ViewBox key={m.uid} statKey={k} me={me} ownerUid={m.uid} onView={() => addOne(k, 'views')} ready={statsReady.has(k)}
                  className={`${CARD} pt-3 px-4 pb-1 overflow-hidden`}>
                  <div className="flex items-start gap-2.5">
                    <button type="button" onClick={profile ? clickThen(k, m.uid, () => navigate(profile)) : undefined} className="flex-shrink-0 rounded-full" aria-label={`View ${m.name}'s profile`}>
                      {m.photoURL ? (
                        <img src={m.photoURL} alt={m.name} loading="lazy" className="w-12 h-12 rounded-full object-cover" />
                      ) : (
                        <span className="w-12 h-12 rounded-full bg-pink-600 text-white flex items-center justify-center font-bold">
                          {(m.name || 'M').charAt(0).toUpperCase()}
                        </span>
                      )}
                    </button>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <h3 className="text-sm font-semibold text-gray-900 truncate">
                        {profile ? <button type="button" onClick={clickThen(k, m.uid, () => navigate(profile))} className="hover:underline">{m.name}</button> : m.name}
                      </h3>
                      <p className="text-xs text-gray-500 truncate">{[m.specialization, ...facts].filter(Boolean).join(' · ') || 'Member'}</p>
                      {m.badgeAt && <p className="text-xs text-gray-500">{fmtAgo(m.badgeAt)}</p>}
                    </div>
                  </div>
                  <p className="text-sm text-gray-900 mt-2">
                    {m.badgeName ? <>Earned the <span className="font-semibold">{m.badgeName}</span> badge</> : 'Earned a She Model Tech badge'}
                    {m.badgeCount > 1 ? ` (${m.badgeCount} badges in total)` : ''}.
                  </p>
                  {m.badgeProjectTitle && (
                    <PreviewStrip
                      title={m.badgeProjectTitle}
                      action={m.badgeProjectId ? 'View project' : null}
                      onClick={m.badgeProjectId ? clickThen(k, m.uid, () => navigate(`/projects/${m.badgeProjectId}`)) : undefined}
                    />
                  )}
                  {me && (
                    <WallActions
                      card={{ key: k, kind: 'talent', headline: `${m.name}${m.badgeName ? ` · ${m.badgeName}` : ''}`, text: [m.specialization, m.badgeProjectTitle && `Earned on ${m.badgeProjectTitle}`].filter(Boolean).join(' · '), link: profile || '/proof-wall', ownerUid: m.uid, what: 'your Top Talent card', actorId: m.uid, actorName: m.name }}
                      stats={stats[k]}
                      onStats={(next) => setStat(k, next)}
                      me={me}
                    />
                  )}
                </ViewBox>
              );
            })}
          </div>
        )
      ) : filter === 'open' ? (
        loadingOpen ? (
          <div className="flex justify-center py-16">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pink-600"></div>
          </div>
        ) : openProjects.length === 0 ? (
          <div className="text-center py-16">
            <div className="w-14 h-14 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3">
              <svg
                className="w-7 h-7 text-gray-400"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </div>
            <p className="text-gray-900 font-semibold">No open projects right now</p>
            <p className="text-gray-500 text-sm mt-1">
              When a project has a lead and is accepting collaborators, it shows up here to apply.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {openProjects.map((p) => {
              const k = statKey('p', p.id);
              const title = p.projectTitle || p.title || 'Untitled project';
              const go = clickThen(k, p.submitterId, () => navigate(`/projects/${p.id}`));
              return (
                <ViewBox key={p.id} statKey={k} me={me} ownerUid={p.submitterId} onView={() => addOne(k, 'views')} ready={statsReady.has(k)}
                  className={`${CARD} pt-3 px-4 pb-1 overflow-hidden`}>
                  <div className="flex items-start gap-2.5">
                    <span className={`w-12 h-12 ${typeStyle.lead.shape} ${typeStyle.lead.bg} flex items-center justify-center flex-shrink-0`}>
                      <svg className={`w-5 h-5 ${typeStyle.lead.fg}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={typeStyle.lead.icon} />
                      </svg>
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <h3 className="text-sm font-semibold text-gray-900">
                        <button type="button" onClick={go} className="text-left hover:underline">{title}</button>
                      </h3>
                      <p className="text-xs text-gray-500">Accepting collaborators{p.submitterName ? ` · Led by ${p.submitterName}` : ''}</p>
                    </div>
                  </div>
                  <MoreText text={projectBriefText(p)} className="mt-2" />
                  <PreviewStrip title={title} sub={projectFacts(p) || 'Open project'} onClick={go} action="Join" />
                  {me && (
                    <WallActions
                      card={{ key: k, kind: 'project', headline: `${title} is looking for collaborators`, text: projectBriefText(p).slice(0, 300), link: `/projects/${p.id}`, ownerUid: p.submitterId, what: `your project ${title}`, projectTitle: title }}
                      stats={stats[k]}
                      onStats={(next) => setStat(k, next)}
                      me={me}
                    />
                  )}
                </ViewBox>
              );
            })}
          </div>
        )
      ) : (
        <>
          {loading ? (
            <div className="flex justify-center py-16">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pink-600"></div>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="text-center py-16">
              <div className="w-14 h-14 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3">
                <svg
                  className="w-7 h-7 text-gray-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </div>
              <p className="text-gray-900 font-semibold">Nothing here yet</p>
              <p className="text-gray-500 text-sm mt-1">
                {filter === 'ship'
                  ? 'Finished projects show up here.'
                  : filter === 'badge'
                    ? 'Badges show up here as members earn them.'
                    : filter === 'lead'
                      ? 'Projects looking for a lead show up here.'
                      : 'New badges, finished projects, and updates show up here.'}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {visibleItems.map((a, idx) => {
                const st = typeStyle[a.type] || typeStyle.update;
                const celebrated = uid && (a.celebratedBy || []).includes(uid);
                const count = a.celebrateCount || 0;
                const isMine = uid && a.actorId === uid && a.type === 'update';
                const isEditing = editingId === a.id;
                const k = statKey('a', a.id);
                const owner = a.actorId || null;
                const lp = a.type === 'lead' && a.projectId ? leadProjects[a.projectId] : null;
                const ck = (fn) => clickThen(k, owner, fn);
                return (
                  <React.Fragment key={a.id}>
                  {idx === 2 && recCard}
                  <ViewBox id={`post-${a.id}`} statKey={k} me={me} ownerUid={owner} onView={() => addOne(k, 'views')} ready={statsReady.has(k)}
                    className={`${CARD} pt-3 px-4 pb-1 overflow-hidden scroll-mt-20`}>
                    {/* Header: icon + headline, side by side */}
                    <div className="flex items-start gap-2.5">
                      {a.actorId ? (
                        (() => {
                          const p = posterInfo[a.actorId] || {};
                          const initial = (a.actorName || 'M').trim().charAt(0).toUpperCase();
                          return (
                            <button
                              type="button"
                              onClick={() => a.actorId && ck(() => navigate(`/profile/${a.actorId}`))()}
                              className={`w-12 h-12 rounded-full flex-shrink-0 overflow-hidden ${a.actorId ? 'cursor-pointer hover:ring-2 hover:ring-pink-200 transition-all' : 'cursor-default'}`}
                              aria-label={
                                p.email ? `View ${a.actorName || 'member'}'s profile` : undefined
                              }
                            >
                              {p.photoURL ? (
                                <img
                                  src={p.photoURL}
                                  alt={a.actorName || 'member'}
                                  loading="lazy"
                                  className="w-12 h-12 rounded-full object-cover border border-gray-200"
                                />
                              ) : (
                                <div className="w-12 h-12 rounded-full bg-pink-600 text-white flex items-center justify-center text-sm font-bold">
                                  {initial}
                                </div>
                              )}
                            </button>
                          );
                        })()
                      ) : (
                        <div
                          className={`w-12 h-12 ${st.shape} ${st.bg} flex items-center justify-center flex-shrink-0`}
                        >
                          <svg
                            className={`w-5 h-5 ${st.fg}`}
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d={st.icon}
                            />
                          </svg>
                        </div>
                      )}
                      <div className="min-w-0 flex-1 text-sm text-gray-900 leading-snug pt-0.5">
                        {renderHeadline(a, {
                          profile: a.actorId ? ck(() => navigate(`/profile/${a.actorId}`)) : undefined,
                          project: a.projectId ? ck(() => navigate(`/projects/${a.projectId}`)) : undefined,
                          badges: ck(() => navigate('/badges')),
                        })}
                        {/* Type and time sit under the name, like a social feed */}
                        <div className="text-xs text-gray-500 mt-0.5 font-normal">
                          {a.type === 'update'
                            ? 'Project update'
                            : a.type === 'lead' && a.actorId ? 'New lead' : ACTIVITY_TYPES[a.type]?.label || 'Activity'}
                          {a.meta && a.type !== 'milestone' && a.type !== 'lead' ? <> · {a.meta}</> : null}
                          {a.createdAt ? <> · {fmtAgo(a.createdAt)}</> : null}
                        </div>
                      </div>
                      {/* ⋯ menu: Edit / Delete on your own update, Report on others' */}
                      {a.type === 'update' && uid && !isEditing && (isMine || a.actorId !== uid) && (
                        <PostMenu open={menuId === a.id} onToggle={() => setMenuId((x) => (x === a.id ? null : a.id))}>
                          {isMine ? (
                            <>
                              <button type="button" onClick={() => { setMenuId(null); startEdit(a); }} className={MENU_ITEM}>Edit</button>
                              <button type="button" onClick={() => { setMenuId(null); handleDelete(a); }} className={`${MENU_ITEM} hover:text-red-600`}>Delete</button>
                            </>
                          ) : (
                            <ReportButton
                              className={MENU_ITEM}
                              label="Report post"
                              onSent={() => setMenuId(null)}
                              me={{ uid, name: myData?.displayName || currentUser?.displayName || 'A member' }}
                              target={{
                                area: 'proofwall',
                                kind: 'post',
                                path: `activity/${a.id}`,
                                link: `/proof-wall?post=${a.id}`,
                                excerpt: a.text || a.repostOf?.text || '',
                                authorUid: a.actorId || null,
                                authorName: a.actorName || '',
                              }}
                            />
                          )}
                        </PostMenu>
                      )}
                    </div>
                    {/* Body: full card width, below the header */}
                    <div className="mt-2">
                      {/* Inline edit mode (own updates only) */}
                      {isEditing ? (
                        <div className="mt-2 space-y-2">
                          <input
                            value={editProject}
                            onChange={(e) => setEditProject(e.target.value)}
                            placeholder="Project name"
                            className="w-full bg-white border border-gray-300 rounded-lg px-3 py-1.5 text-sm text-gray-900 placeholder-gray-400 focus:border-pink-500 focus:outline-none"
                          />
                          <textarea
                            ref={editTextareaRef}
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            rows={2}
                            className="w-full bg-white border border-gray-300 rounded-lg px-3 py-1.5 text-sm text-gray-900 placeholder-gray-400 focus:border-pink-500 focus:outline-none resize-none"
                          />
                          <div className="flex items-center gap-2">
                            <EmojiPicker targetRef={editTextareaRef} value={editText} onChange={setEditText} up={false} />
                            <button
                              onClick={() => saveEdit(a)}
                              className="bg-pink-600 hover:bg-pink-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg"
                            >
                              Save
                            </button>
                            <button
                              onClick={() => setEditingId(null)}
                              className="text-gray-500 text-xs font-semibold px-3 py-1.5"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        a.type === 'update' && (
                          <div className="mt-1.5">
                            <MoreText text={a.text} />

                            {/* @mentions: one quiet line, like tagged people */}
                            {Array.isArray(a.mentions) && a.mentions.length > 0 && (
                              <p className="text-xs text-gray-500 mt-1.5">
                                With {a.mentions.map((m) => m.name).filter(Boolean).join(', ')}
                              </p>
                            )}

                            {/* image - shown in full (letterboxed) at a glance; click to open full size */}
                            {a.imageUrl && (
                              <img
                                src={a.imageUrl}
                                alt="update"
                                onClick={ck(() => setLightbox(a.imageUrl))}
                                className="block -mx-4 mt-3 w-[calc(100%+2rem)] max-w-none h-auto max-h-[80vh] object-contain bg-gray-100 cursor-zoom-in hover:opacity-95 transition-opacity"
                                loading="lazy"
                              />
                            )}

                            {/* A repost shows the original update inside it. */}
                            {a.repostOf && (
                              <div className="mt-3 border border-gray-200 rounded-xl overflow-hidden">
                                <div className="p-3">
                                  <p className="text-xs font-semibold text-gray-900">{a.repostOf.actorName}</p>
                                  {a.repostOf.text && <MoreText text={a.repostOf.text} className="mt-1" />}
                                  {a.repostOf.link && (
                                    String(a.repostOf.link).startsWith('/') ? (
                                      <button type="button" onClick={ck(() => navigate(a.repostOf.link))} className="mt-1.5 text-xs font-semibold text-gray-600 hover:text-gray-900 hover:underline">
                                        {a.repostOf.kind === 'talent' ? 'View profile' : a.repostOf.kind === 'project' || a.repostOf.kind === 'lead' ? 'View project' : 'Open'}
                                      </button>
                                    ) : (
                                      <a href={a.repostOf.link} target="_blank" rel="noopener noreferrer" onClick={ck()} className="block mt-1.5 text-xs text-gray-500 hover:text-gray-900 hover:underline truncate">{a.repostOf.link}</a>
                                    )
                                  )}
                                </div>
                                {a.repostOf.imageUrl && (
                                  <img src={a.repostOf.imageUrl} alt="update" onClick={ck(() => setLightbox(a.repostOf.imageUrl))} className="block w-full h-auto max-h-[60vh] object-cover bg-gray-100 cursor-zoom-in" loading="lazy" />
                                )}
                              </div>
                            )}

                            {/* link: a preview strip, like a shared article */}
                            {a.link && (() => {
                              let host = a.link;
                              try { host = new URL(a.link).hostname.replace(/^www\./, ''); } catch (_) { /* keep as typed */ }
                              return <PreviewStrip href={a.link} onClick={ck()} title={host} sub={a.link} action="Visit" />;
                            })()}
                          </div>
                        )
                      )}

                      {/* Needs a lead: what the project is about. */}
                      {a.type === 'lead' && lp && <MoreText text={projectBriefText(lp)} />}

                      {/* One preview strip links to the project (or the member, for badges). */}
                      {a.type === 'lead' && (
                        <PreviewStrip
                          title={a.projectTitle || lp?.projectTitle || lp?.title || 'Project'}
                          sub={projectFacts(lp, { showLead: !!a.actorId }) || null}
                          onClick={ck(() => navigate(a.projectId ? `/projects/${a.projectId}` : '/projects'))}
                          action={!a.actorId && !myData?.isCompany ? 'Apply to lead' : 'View project'}
                        />
                      )}
                      {/* Badge posts get no strip: the name and photo at the top open the profile. */}
                      {a.type !== 'lead' && a.type !== 'update' && a.type !== 'badge' && (a.projectId || a.actorId) && (
                        <PreviewStrip
                          title={a.type === 'badge' || !a.projectId ? (a.actorName || 'Member profile') : (a.projectTitle || 'Project')}
                          sub={a.type === 'milestone' && a.meta ? a.meta : null}
                          action={a.type === 'badge' || !a.projectId ? 'View profile' : 'View project'}
                          onClick={ck(() => ((a.type === 'badge' || !a.projectId)
                            ? navigate(`/profile/${a.actorId}`)
                            : navigate(`/projects/${a.projectId}`)))}
                        />
                      )}


                      {/* Everything except updates: React, Repost, Send (no comments). */}
                      {!isEditing && a.type !== 'update' && me && (
                        <WallActions
                          card={{
                            key: k,
                            kind: a.type,
                            headline: headlineText(a),
                            text: a.type === 'lead' && lp ? projectBriefText(lp).slice(0, 300) : (a.meta || ''),
                            link: a.type === 'lead' && a.projectId ? `/projects/${a.projectId}` : `/proof-wall?post=${a.id}`,
                            ownerUid: owner,
                            what: { badge: 'your badge', ship: 'your shipped project', milestone: 'your milestone', lead: 'your post' }[a.type] || 'your post',
                            actorId: owner,
                            actorName: a.actorName,
                            projectTitle: a.projectTitle,
                          }}
                          stats={stats[k]}
                          onStats={(next) => setStat(k, next)}
                          me={me}
                          onReposted={() => load(filter)}
                        />
                      )}

                      {/* Updates only: React, Comment, Repost, Send (plus Edit/Delete on your own). */}
                      {!isEditing && a.type === 'update' && (
                        <div className="mt-2">
                          {uid && (
                            <UpdateActions
                              a={a}
                              me={{ uid, name: myData?.displayName || currentUser?.displayName || 'A member', photoURL: myData?.photoURL || currentUser?.photoURL || null, isAdmin: myData?.role === 'admin' }}
                              onChange={(next, reposted) => {
                                setItems((xs) => xs.map((x) => (x.id === next.id ? next : x)));
                                if (reposted) load(filter);
                              }}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </ViewBox>
                  </React.Fragment>
                );
              })}
              {visibleItems.length < 3 && recCard}
            </div>
          )}
        </>
      )}

      {/* Image lightbox - tap an image to view it full size */}
      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <img
            src={lightbox}
            alt="update"
            className="max-w-full max-h-full rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
          />
          <button
            onClick={() => setLightbox(null)}
            className="absolute top-4 right-4 text-white/80 hover:text-white bg-black/40 rounded-full w-10 h-10 flex items-center justify-center"
            aria-label="Close"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>
      )}
    </div>

    {/* Side panel (wide screens) */}
    <aside className="hidden xl:block sticky top-24 space-y-2">
      {/* Open projects: a plain list, like LinkedIn News */}
      {!myData?.isCompany && openProjects.length > 0 && (
        <div className={`${CARD} pt-3 pb-2`}>
          <p className="px-4 font-bold text-gray-900">Open projects</p>
          <ul className="mt-1">
            {openProjects.slice(0, 4).map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={clickThen(statKey('p', p.id), p.submitterId, () => navigate(`/projects/${p.id}`))}
                  className="w-full text-left px-4 py-1.5 hover:bg-gray-50 group"
                >
                  <span className="block text-sm font-semibold text-gray-900 leading-snug line-clamp-2 group-hover:underline">
                    {p.projectTitle || p.title || 'Untitled project'}
                  </span>
                  <span className="block text-xs text-gray-500 truncate mt-0.5">
                    {roleNames(p).length ? `Needs ${roleNames(p).slice(0, 2).join(', ')}` : 'Accepting collaborators'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setFilter('open')} className="mx-4 mt-1 text-sm font-semibold text-gray-600 hover:text-gray-900 hover:underline">
            Show all
          </button>
        </div>
      )}
      <div className={`${CARD} p-4`}>
        <p className="font-bold text-gray-900">About the Proof Wall</p>
        <p className="text-sm text-gray-600 mt-2 leading-relaxed">
          Real updates from real work. Share progress on your projects, celebrate your team, and show what you can
          build.
        </p>
      </div>
      <div className={`${CARD} p-4`}>
        <p className="font-bold text-gray-900 mb-3">Keep building</p>
        <div className="space-y-2">
          <a href="/projects" className="block text-sm font-semibold text-gray-700 hover:text-gray-900 hover:underline">Find a project to join</a>
          <a href="/learning" className="block text-sm font-semibold text-gray-700 hover:text-gray-900 hover:underline">Take a free course</a>
          <a href="/talent-board" className="block text-sm font-semibold text-gray-700 hover:text-gray-900 hover:underline">See the Talent Board</a>
        </div>
      </div>
      <FeaturedMentor />
    </aside>
    </div>
    </div>
  );
};

export default ProofWall;
