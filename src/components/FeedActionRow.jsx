// src/components/FeedActionRow.jsx
// The compact, LinkedIn-style action row under every Proof Wall post:
//   ♡ 12   💬 3   🔁 1   ➤                      (😂❤️👍)
// Each icon carries its own count. The first button is a heart: a click loves
// the post, and hovering it (or holding it on a phone) opens the other
// reactions. The stacked reaction
// emojis on the right open the list of who reacted.
// Used by UpdateActions (member updates) and WallActions (every other card).
import React, { useRef } from 'react';
import { REACTIONS } from '../utils/updateSocial';
import { compact } from '../utils/wallStats';

const LOVE = '❤️';

// Simple outline icons in the style of a social feed (our own drawings).
const ICONS = {
  // heart (the default reaction is Love)
  like: 'M12 20.25s-7.5-4.6-7.5-10.1A4.15 4.15 0 018.65 6c1.4 0 2.6.7 3.35 1.8C12.75 6.7 13.95 6 15.35 6a4.15 4.15 0 014.15 4.15c0 5.5-7.5 10.1-7.5 10.1z',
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
 * onWho: open "who reacted"
 */
const FeedActionRow = ({ mine, reactions = {}, onReact, picker, setPicker, comments = null, onComment, reposts = 0, onRepost, send, onSend, onWho }) => {
  const all = Object.values(reactions);
  const top = [...new Set(all)].slice(0, 3);
  const pressTimer = useRef(null);
  const hoverTimer = useRef(null);
  const longPressed = useRef(false);
  const likeLabel = mine ? REACTIONS.find(([e]) => e === mine)?.[1] || 'Reacted' : 'Love';
  // Hover the heart (or hold it on a phone) to pick another reaction.
  const openSoon = () => { clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setPicker(true), 350); };
  const closeSoon = () => { clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setPicker(false), 300); };

  return (
    <div className="relative flex items-center gap-0.5 -mx-2 px-0.5 py-1">
      {/* Love button: click to love (or undo); hover or hold it to choose another reaction */}
      <div className="relative" onMouseEnter={openSoon} onMouseLeave={closeSoon}>
        {picker && (
          <div className="absolute bottom-full left-0 pb-2 z-10" role="menu" aria-label="Reactions">
            <div className="flex gap-1 bg-white border border-gray-200 shadow-lg rounded-full px-2 py-1">
              {REACTIONS.map(([e, l]) => (
                <button key={l} type="button" onClick={() => { clearTimeout(hoverTimer.current); onReact(e); }} title={l} aria-label={l}
                  className={`text-2xl hover:scale-125 transition-transform px-0.5 ${mine === e ? 'scale-110' : ''}`}>{e}</button>
              ))}
            </div>
          </div>
        )}
        <button
          type="button"
          aria-label={mine ? `Remove ${likeLabel}` : 'Love'}
          aria-haspopup="menu"
          title={likeLabel}
          onClick={() => { clearTimeout(hoverTimer.current); setPicker(false); onReact(mine || LOVE); }}
          onContextMenu={(e) => { e.preventDefault(); setPicker((p) => !p); }}
          onFocus={openSoon}
          onTouchStart={() => { longPressed.current = false; pressTimer.current = setTimeout(() => { longPressed.current = true; setPicker(true); }, 450); }}
          onTouchEnd={(e) => { clearTimeout(pressTimer.current); if (longPressed.current) e.preventDefault(); }}
          className={`${ROW_BTN} ${mine ? '!text-pink-700' : ''}`}
        >
          {mine ? <span className="text-lg leading-none" aria-hidden="true">{mine}</span> : <Icon d={ICONS.like} />}
          <Count n={all.length} />
        </button>
      </div>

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
