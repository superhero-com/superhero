import { Link } from 'react-router-dom';
import type { Short } from './types';
import { guidelinesStatus, publicationStatus } from './shorts-guidelines';
import { publicationProgress } from './shorts-publication-session';

type Props = { video: Short; busy: boolean; publish: () => void };
export const ShortsJourney = ({ video, busy, publish }: Props) => {
  const status = publicationStatus(video);
  const live = status === 'published';
  const guidelines = guidelinesStatus(video);
  const eligible = guidelines === 'eligible';
  const progress = publicationProgress(video);
  const registered = progress === 'registered';
  const failed = progress === 'failed';
  const pending = !failed && (!!video.publicationRequest || video.publicationPending);
  const canPublish = status === 'draft' && guidelines !== 'ineligible' && video.moderation !== 'rejected' && !pending && !registered;
  let title = 'Ready to publish';
  let description = 'Your video is approved. Publish it when you’re ready. Superhero covers storage.';
  if (guidelines === 'analyzing' || guidelines === 'unavailable') {
    title = 'Checking your video'; description = 'Your upload is saved. Choose Publish to queue it while we check your video.';
  }
  if (guidelines === 'reviewing') {
    title = 'Awaiting review'; description = 'Your upload is saved and private. Choose Publish once, and it will go live automatically after approval.';
  }
  if (pending && !eligible) {
    title = 'Queued for publication'; description = 'Your Short will publish automatically after approval. It stays private during review. You can leave this page and follow its progress in Studio.';
  }
  if (pending && eligible) {
    title = 'Publishing your Short'; description = 'Your upload is saved. We’re confirming publication. You can leave this page and follow its progress in Studio.';
  }
  if (registered) {
    title = 'Publication confirmed'; description = 'Your Short was published successfully. We’re preparing its share link.';
  }
  if (failed && eligible && status === 'draft') {
    title = 'Publication needs attention'; description = 'Your draft is saved. Try publishing again.';
  }
  if (guidelines === 'ineligible') {
    title = 'Your Short needs attention'; description = 'Check the community guidelines below. You can request another review.';
  }
  if (live && eligible) { title = 'Your Short is live'; description = 'Share your story and see how it connects with your audience.'; }
  if (status === 'withdrawn') { title = 'This Short was withdrawn'; description = 'Create another Short to share a new moment.'; }
  return (
    <section className="ss-journey" aria-label="Your Short’s status">
      <div className="ss-journey-body">
        <div role="status" aria-atomic="true">
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <div className="ss-action-row">
          {live && eligible && <Link className="ss-button primary" to={`/shorts?short=${video.id}`}>Watch &amp; share</Link>}
          {canPublish && <button type="button" className="primary" disabled={busy} onClick={publish}>Publish</button>}
          {status === 'withdrawn' && <Link className="ss-button primary" to="/shorts/studio/upload">Create another Short</Link>}
        </div>
      </div>
    </section>
  );
};
