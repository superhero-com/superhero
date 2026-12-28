const panels = {
  trends: 'trends', post: 'signal', shorts: 'tips', articles: 'city', votes: 'concert',
};

export type TourStep = keyof typeof panels;

const TourArt = ({ step }: { step: TourStep }) => (
  <div className="ink-panel" aria-hidden="true">
    <img key={step} src={`/manifesto/${panels[step]}.webp`} alt="" />
  </div>
);

export default TourArt;
