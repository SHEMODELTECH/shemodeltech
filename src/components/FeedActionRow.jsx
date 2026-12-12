// src/components/FeedActionRow.jsx
// The compact, LinkedIn-style action row under every Proof Wall post:
//   👍 12   💬 3   🔁 1   ➤                      (😂❤️👍)
// Each icon carries its own count, the reaction picker opens from the small
// arrow (or a long press / right click on Like), and the stacked reaction
// emojis on the right open the list of who reacted.
// Used by UpdateActions (member updates) and WallActions (every other card).
import React, { useRef } from 'react';
import { REACTIONS } from '../utils/updateSocial';
import { compact } from '../utils/wallStats';

// Simple outline icons in the style of a social feed (our own drawings).
const ICONS = {
  // thumbs up
  like: 'M7.5 10.5v9M7.5 10.5H4.75a.75.75 0 00-.75.75v7.5c0 .41.34.75.75.75H7.5m0-9l3.6-6.3a1.6 1.6 0 012.96 1.1L13.4 9h5.2a1.9 1.9 0 011.86 2.3l-1.4 6.5a2.6 2.6 0 01-2.54 2.2H7.5',
  // speech bubble
  comment: 'M20.25 11.6c0 4.2-3.69 7.4-8.25 7.4-1.2 0-2.34-.22-3.37-.62L4 19.75l1.35-3.6A7.04 7.04 0 013.75 11.6c0-4.2 3.69-7.6 8.25-7.6s8.25 3.4 8.25 7.6z',
  // two arrows in a loop
  repost: 'M17 3.75l3 3-3 3M20 6.75H8.25A3.25 3.25 0 005 10v1.25M7 20.25l-3-3 3-3M4 17.25h11.75A3.25 3.25 0 0019 14v-1.25',
  // paper plane
  send: 'M21 3L10.2 13.8M21 3l-6.6 18-4.2-7.2L3 9.6 21 3z',
};

const Icon = ({ d, className = 'w-5 h-5' }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d={d} />
  </svg>
);

export const ROW_BTN = 'inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-2 rounded-md text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors';

const Count = ({ n }) => (n > 0 ? <span>{compact(n)}</span> : null);

/**
 * mine: my reaction emoji (or undefined) · reactions: { uid: emoji }
 * onReact(emoji): set/clear my reaction · picker / setPicker: picker open state
 * comments: number, or null to hide the Comment button · onComment
 * reposts: number · onRepost · send: a custom node (e.g. the share dialog) or onSend
 * onWho: open "who reacted" · me: { name, photoURL } for the avatar on the left
 */
const FeedActionRow = ({ me, mine, reactions = {}, onReact, picker, setPicker, comments = null, onComment, reposts = 0, onRepost, send, onSend, onWho }) => {
  const all = Object.values(reactions);
  const top = [...new Set(all)].slice(0, 3);
  const pressTimer = useRef(null);
  const likeLabel = mine ? REACTIONS.find(([e]) => e === mine)?.[1] || 'Liked' : 'Like';

  return (
    <div className="relative flex items-center gap-0.5 -mx-2 px-0.5 py-1">
      {picker && (
        <div className="absolute bottom-full left-0 mb-1 flex gap-1 bg-white border border-gray-200 shadow-lg rounded-full px-2 py-1 z-10" role="menu">
          {REACTIONS.map(([e, l]) => (
            <button key={l} type="button" onClick={() => onReact(e)} title={l} aria-label={l} className="text-2xl hover:scale-125 transition-transform px-0.5">{e}</button>
          ))}
        </div>
      )}

      {/* Your avatar with a small caret: opens the reaction picker */}
      <button type="button" onClick={() => setPicker((p) => !p)} aria-label="Choose a reaction" aria-expanded={!!picker}
        className="inline-flex items-center gap-0.5 pl-1.5 pr-1 py-1.5 rounded-md text-gray-600 hover:bg-gray-100">
        {me?.photoURL ? (
          <img src={me.photoURL} alt="" className="w-6 h-6 rounded-full object-cover" />
        ) : (
          <span className="w-6 h-6 rounded-full bg-pink-600 text-white text-[11px] font-bold flex items-center justify-center" aria-hidden="true">
            {(me?.name || '?').charAt(0).toUpperCase()}
          </span>
        )}
        <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7l5 6 5-6H5z" /></svg>
      </button>

      {/* Like: tap to like (or undo), hold / right click or use the arrow to pick a reaction */}
      <button
        type="button"
        aria-label={mine ? `Remove ${likeLabel}` : 'Like'}
        title={likeLabel}
        onClick={() => onReact(mine || REACTIONS[0][0])}
        onContextMenu={(e) => { e.preventDefault(); setPicker((p) => !p); }}
        onTouchStart={() => { pressTimer.current = setTimeout(() => setPicker(true), 450); }}
        onTouchEnd={() => clearTimeout(pressTimer.current)}
        className={`${ROW_BTN} ${mine ? '!text-pink-700' : ''}`}
      >
        {mine ? <span className="text-lg leading-none" aria-hidden="true">{mine}</span> : <Icon d={ICONS.like} />}
        <Count n={all.length} />
      </button>

      {comments !== null && (
        <button type="button" onClick={onComment} aria-label="Comment" title="Comment" className={ROW_BTN}>
          <Icon d={ICONS.comment} /><Count n={comments} />
        </button>
      )}
      <button type="button" onClick={onRepost} aria-label="Repost" title="Repost" className={ROW_BTN}>
        <Icon d={ICONS.repost} /><Count n={reposts} />
      </button>
      {send || (
        <button type="button" onClick={onSend} aria-label="Send" title="Send" className={ROW_BTN}>
          <Icon d={ICONS.send} />
        </button>
      )}

      {/* Who reacted: the top reaction emojis, stacked, on the right */}
      {top.length > 0 && (
        <button type="button" onClick={onWho} aria-label={`See who reacted (${all.length})`} title="See who reacted"
          className="ml-auto mr-1 flex items-center -space-x-0.5 px-1 py-1 rounded-md hover:bg-gray-100">
          {top.map((e) => (
            <span key={e} className="w-5 h-5 rounded-full bg-white ring-2 ring-white flex items-center justify-center text-[13px] leading-none">{e}</span>
          ))}
        </button>
      )}
    </div>
  );
};

export const SEND_ICON = <Icon d={ICONS.send} />;

export default FeedActionRow;
