/** The session ended and takes a click to renew (see canRenewUnprompted). */
export class SessionExpiredError extends Error {
  constructor() {
    super('Notification session expired');
    this.name = 'SessionExpiredError';
  }
}
