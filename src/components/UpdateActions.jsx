// src/components/UpdateActions.jsx
// LinkedIn-style actions under a member's update: React (emojis), Comment,
// Repost, and Share. Only for updates, not other Proof Wall items.
import React, { useState } from 'react';
import { toast } from 'react-toastify';
import { listComments, notifyReaction, postUrl, repostUpdate, setReaction } from '../utils/updateSocial';
import CommentThread from './CommentThread';
import { ShareDialogButton } from './ShareButtons';
import ReactionsModal from './ReactionsModal';
import { usePhotos } from '../hooks/usePhotos';
import FeedActionRow, { ROW_BTN, SEND_ICON } from './FeedActionRow';

const UpdateActions = ({ a, me, onChange }) => {
  const [picker, setPicker] = useState(false);
  const [comments, setComments] = useState(null);
  const [open, setOpen] = useState(false);
  const [reposting, setReposting] = useState(false);
  const [repostText, setRepostText] = useState('');
  const [whoOpen, setWhoOpen] = useState(false); // who reacted (hover or tap)
  const photoOf = usePhotos(Object.keys(a.reactions || {}), a.reactionPhotos);
  const mine = (a.reactions || {})[me.uid];

  const react = async (emoji) => {
    setPicker(false);
    const next = mine === emoji ? null : emoji;
    const reactionsNext = { ...(a.reactions || {}) };
    const namesNext = { ...(a.reactionNames || {}) };
    const photosNext = { ...(a.reactionPhotos || {}) };
    if (next) { reactionsNext[me.uid] = next; namesNext[me.uid] = me.name; photosNext[me.uid] = me.photoURL || ''; }
    else { delete reactionsNext[me.uid]; delete namesNext[me.uid]; delete photosNext[me.uid]; }
    onChange({ ...a, reactions: reactionsNext, reactionNames: namesNext, reactionPhotos: photosNext });
    try {
      await setReaction(a.id, me.uid, me.name, next, me.photoURL);
      // Tell the author once per person, only when a reaction is added.
      if (next && !mine) notifyReaction({ item: a, ownerUid: a.actorId, me, emoji: next, pathParts: ['activity', a.id], activityId: a.id });
    } catch (e) { onChange(a); toast.error('Could not react.'); }
  };
  const toggleComments = async () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen && comments === null) setComments(await listComments(a.id).catch(() => []));
  };

  return (
    <div className="mt-1">
      <FeedActionRow
        me={me}
        mine={mine}
        reactions={a.reactions}
        onReact={react}
        picker={picker}
        setPicker={setPicker}
        comments={a.commentCount || 0}
        onComment={toggleComments}
        reposts={a.repostCount || 0}
        onRepost={() => setReposting((r) => !r)}
        onWho={() => setWhoOpen(true)}
        send={(
          <ShareDialogButton
            url={postUrl(a.id)}
            text={`${a.actorName || 'A member'} on She Model Tech: ${String(a.text || '').replace(/\s+/g, ' ').slice(0, 120)}`}
            title={a.projectTitle ? `${a.projectTitle} on She Model Tech` : 'An update on She Model Tech'}
            label=""
            icon={SEND_ICON}
            className={ROW_BTN}
          />
        )}
      />
      {whoOpen && (
        <ReactionsModal reactions={a.reactions} names={a.reactionNames} photos={Object.fromEntries(Object.keys(a.reactions || {}).map((u) => [u, photoOf(u)]))} onClose={() => setWhoOpen(false)} />
      )}

      {reposting && (
        <div className="mt-2 rounded-lg border border-gray-200 p-3">
          <textarea rows={2} maxLength={1000} value={repostText} onChange={(e) => setRepostText(e.target.value)}
            placeholder="Add your thoughts (optional)" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          <div className="flex justify-end gap-2 mt-2">
            <button type="button" onClick={() => setReposting(false)} className="text-xs font-semibold text-gray-600 px-3 py-1.5">Cancel</button>
            <button type="button" onClick={async () => {
              try { await repostUpdate(a, me, repostText); setReposting(false); setRepostText(''); onChange({ ...a, repostCount: (a.repostCount || 0) + 1 }, true); toast.success('Reposted to the Proof Wall.'); }
              catch (e) { toast.error('Could not repost.'); }
            }} className="text-xs font-semibold bg-pink-600 text-white px-3 py-1.5 rounded-lg">Repost</button>
          </div>
        </div>
      )}

      {open && comments !== null && (
        <CommentThread
          activityId={a.id}
          ownerUid={a.actorId}
          me={me}
          comments={comments}
          setComments={setComments}
          onCountChange={(d) => onChange({ ...a, commentCount: Math.max(0, (a.commentCount || 0) + d) })}
        />
      )}
    </div>
  );
};

export default UpdateActions;
