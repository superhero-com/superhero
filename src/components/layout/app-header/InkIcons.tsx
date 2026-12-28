import type { SVGProps } from 'react';

// Solid ink, knocked-out details and angled edges stay legible at 18px.
type Props = SVGProps<SVGSVGElement> & { size?: number };
function ink(path: string) {
  const InkIcon = ({ size = 22, ...props }: Props) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path fillRule="evenodd" d={path} />
    </svg>
  );
  return InkIcon;
}

export const Coin = ink('M12 1a11 11 0 1 0 0 22 11 11 0 1 0 0-22ZM8 7a5 5 0 1 0 4 8l1-1.2-1.6-2.1L10 13.5a2.5 2.5 0 1 1 0-3l4 5a5 5 0 0 0 6-1l-2-1.7a2.5 2.5 0 0 1-3.6 0l-.1-.2h6.6C21 7 16 5.7 13 8.3L14.5 10q2.5-1.7 3.5.5h-5L12 9Q10.4 7 8 7Z');
export const Help = ink('M5 2h16l2 4-3 14-4 2H2L5 2Zm2 7h3q0-2 2-2t2 1.5q0 1-2 2t-2 4h3q0-1.5 2-2.5t2-4Q17 4 12 4T7 9Zm3 7-.5 3h3l.5-3Z');
export const House = ink('M1 11 12 2l11 9-2 2-1-1v9h-6v-7h-4v7H4v-9l-1 1Z');
export const Feed = ink('M11 1h9l-7 9h8L6 24l4-10H3Z');
export const Tag = ink('M8 2h3L10 7h5l1-5h3l-1 5h5l-.7 3H17l-.9 4H21l-.6 3h-5l-1 5h-3l1-5h-5l-1 5h-3l1-5H1l.6-3H5l.9-4H3l.6-3h3.1ZM9.4 10l-.9 4h4.7l.9-4Z');
export const Reel = ink('M8 2h14L17 22H2L6 6Zm2 5-2 10 9-5Z');
export const Paper = ink('M5 2h17l-2 17-3 3H2Zm3 4-.4 3h10L18 6Zm-.8 6-.3 2h10l.3-2Zm-.6 4-.3 2h7l.3-2Z');
export const Bubble = ink('M5 3h18l-3 14h-9l-8 5 1-5H1ZM6 9l-.4 2H8l.4-2Zm5 0-.4 2H13l.4-2Zm5 0-.4 2H18l.4-2Z');
export const Prize = ink('M12 5C6-4 1 5 6 7H2v5h9V7h2v5h9V7h-4C23 5 18-4 12 5ZM7.5 4q1.5-.8 3 2-4 .2-3-2Zm9 0q-1.5-.8-3 2 4 .2 3-2ZM4 14h7v8H4Zm9 0h7v8h-7Z');
export const Head = ink('M12 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10ZM2 22l2-6 5-3 3 3 3-3 5 3 2 6Z');
export const More = ink('M3 10h5L6 15H1Zm8 0h5l-2 5H9Zm8 0h5l-2 5h-5Z');
export const Search = ink('M10 1a9 9 0 1 0 4.7 16.7L20 23l3-3-5.4-5.4A9 9 0 0 0 10 1Zm0 3.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Z');
export const Star = ink('M12 0l2.2 7.2L21 3l-4.2 6.8L24 12l-7.2 2.2L21 21l-6.8-4.2L12 24l-2.2-7.2L3 21l4.2-6.8L0 12l7.2-2.2L3 3l6.8 4.2Z');
export const Chart = ink('M1 21l2-8h5l-2 8Zm7 0 3-13h5l-3 13Zm7 0 4-18h5l-4 18Z');
export const Trophy = ink('M5 2h14v2h4v5l-4 4h-3l-2.5 2v3H18l1 4H5l1-4h4.5v-3L8 13H5L1 9V4h4ZM3 6v2l3 3h1L5 6Zm18 0h-2l-2 5h1l3-3Z');

export const Calendar = ink('M6 1h3l-.4 3h6L15 1h3l-.4 3H23l-3 18H1L4 4h1.6ZM6 9 4.5 19h12.9L18.9 9Zm2 2h3l-.5 3h-3Zm5 0h3l-.5 3h-3Z');
export const Add = ink('M6 2h12l4 4v12l-4 4H6l-4-4V6Zm4 4v4H6v4h4v4h4v-4h4v-4h-4V6Z');
export const Swap = ink('M2 6h13V2l8 6-8 5V9H2Zm20 9H9v-4l-8 6 8 5v-4h13Z');
export const Bank = ink('M1 7 12 1l11 6v2H1Zm3 4h3v7H4Zm6.5 0h3v7h-3Zm6.5 0h3v7h-3ZM2 20h20v2H2Z');
export const Vote = ink('M2 14h6l3 3 3-3h8v8H2Zm2-7 3-3 4 5 8-8 3 3-11 11Z');
export const People = ink('M8 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm9 1a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM0 21l2-6 6-3 6 3 2 6Zm14-8 3-1 5 3 2 6h-6l-2-7Z');
export const Tune = ink('M1 6h4V3h4v9H5V9H1Zm10 0h12v3H11ZM1 15h12v3H1Zm14-3h4v3h4v3h-4v3h-4Z');
