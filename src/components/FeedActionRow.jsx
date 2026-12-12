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

const ICONS = {
  like: 'M14 10h4.764a2 2 0 011.789 2.894l-3.5 7A2 2 0 0115.263 21h-4.017c-.163 0-.326-.02-.485-.06L7 20m7-10V5a2 2 0 00-2-2h-.095c-.5 0-.905.405-.905.905 0 .714-.211 1.412-.608 2.006L7 11v9m7-10h-2M7 20H5a2 2 0 01-2-2v-6a2 2 0 012-2h2.5',
  comment: 'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z',
  repost: 'M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15',
  send: 'M12 19l9 2-9-18-9 18 9-2zm0 0v-8',
};

const Icon = ({ d, className = 'w-5 h-5' }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d={d} />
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
  const likeLabel = mine ? REACTIONS.find(([e]) => e === mine)?.[1] || 'Liked' : 'Like';

  return (
    <div className="relative flex items-center border-t border-gray-100 -mx-2 px-0.5 py-0.5">
      {picker && (
        <div className="absolute bottom-full left-0 mb-1 flex gap-1 bg-white border border-gray-200 shadow-lg rounded-full px-2 py-1 z-10" role="menu">
          {REACTIONS.map(([e, l]) => (
            <button key={l} type="button" onClick={() => onReact(e)} title={l} aria-label={l} className="text-2xl hover:scale-125 transition-transform px-0.5">{e}</button>
          ))}
        </div>
      )}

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
      <button type="button" onClick={() => setPicker((p) => !p)} aria-label="Choose a reaction" aria-expanded={!!picker}
        className="-ml-1 px-1 py-2 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100">
        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" /></svg>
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
          <Icon d={ICONS.send} className="w-5 h-5 rotate-90" />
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

export const SEND_ICON = <Icon d={ICONS.send} className="w-5 h-5 rotate-90" />;

export default FeedActionRow;
