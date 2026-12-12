// src/components/admin/PeopleListModal.jsx
// The people behind a number, in a pop-up. Used by the admin stat tiles
// (cohort members, learners, enrolments, completions). People can be shown as
// one list or grouped (by project, by course). Closes with the ×, Escape, or
// a tap outside.
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import EmptyState from '../EmptyState';

// groups: [{ key, heading, sub, people: [{ key, name, email, photo, note }] }]
const PeopleListModal = ({ title, subtitle, groups = [], loading = false, error = '', onClose }) => {
  const [search, setSearch] = useState('');
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const q = search.trim().toLowerCase();
  const shown = groups
    .map((g) => ({
      ...g,
      people: (g.people || []).filter((p) => !q || `${p.name} ${p.email} ${p.note || ''} ${g.heading || ''}`.toLowerCase().includes(q)),
    }))
    .filter((g) => g.people.length);
  const total = shown.reduce((n, g) => n + g.people.length, 0);

  return createPortal(
    <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white rounded-2xl shadow-xl flex flex-col max-h-[85vh]">
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-gray-900">{title}</h2>
            {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 shrink-0 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-500 text-xl">×</button>
        </div>
        <div className="px-5 pb-2">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email" aria-label="Search"
            className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm focus:border-pink-500 focus:outline-none" />
          {!loading && !error && <p className="text-[11px] text-gray-500 mt-1">{total} {total === 1 ? 'entry' : 'entries'}</p>}
        </div>
        <div className="overflow-y-auto px-5 pb-4 border-t border-gray-100">
          {loading ? (
            <p className="text-sm text-gray-500 py-4">Loading…</p>
          ) : error ? (
            <p className="text-sm text-red-600 py-4">{error}</p>
          ) : !shown.length ? (
            <EmptyState compact title={q ? 'No one matches' : 'No one here yet'} />
          ) : (
            shown.map((g) => (
              <div key={g.key || g.heading || 'all'} className="pt-3">
                {g.heading && (
                  <p className="text-xs font-bold text-gray-700 uppercase tracking-wide">
                    {g.heading}
                    <span className="font-normal normal-case text-gray-500"> · {g.people.length}{g.sub ? ` · ${g.sub}` : ''}</span>
                  </p>
                )}
                <ul className="divide-y divide-gray-100">
                  {g.people.map((p) => {
                    const label = p.name || p.email || 'Member';
                    return (
                      <li key={p.key} className="flex items-center gap-3 py-2">
                        {p.photo
                          ? <img src={p.photo} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                          : <span className="w-9 h-9 rounded-full bg-pink-100 text-pink-700 font-bold flex items-center justify-center shrink-0">{label.charAt(0).toUpperCase()}</span>}
                        <div className="min-w-0 flex-1">
                          {p.email
                            ? <Link to={`/profile/${encodeURIComponent(p.email)}`} onClick={onClose} className="block text-sm font-semibold text-gray-900 hover:text-pink-700 truncate">{label}</Link>
                            : <span className="block text-sm font-semibold text-gray-900 truncate">{label}</span>}
                          {p.email && p.name && <p className="text-xs text-gray-500 truncate">{p.email}</p>}
                        </div>
                        {p.note && <span className="text-xs text-gray-600 text-right shrink-0 max-w-[45%]">{p.note}</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default PeopleListModal;
