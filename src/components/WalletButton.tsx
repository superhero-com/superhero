import type { ButtonHTMLAttributes } from 'react';
import Favicon from '../svg/favicon.svg?react';
import './WalletButton.css';

// Keep the visual treatment independent of the connection flow. Shorts and
// trading have their own continuation callbacks after the wallet connects.
export const WalletButton = ({
  children, className = '', ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" {...props} className={`sh-wallet ${className}`}>
    <Favicon aria-hidden="true" />
    <span>{children}</span>
  </button>
);
