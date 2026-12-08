/** A failed write to the articles API, with its HTTP status. */
export class ArticleRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ArticleRequestError';
  }
}
