// Keep the text signed by the wallet aligned with the API's Markdown excerpt.
const IMAGE = /!\[[^[\]]*\]\([^)[\]]*\)/g;
const LINK = /\[([^[\]]*)\]\([^)[\]]*\)/g;
const TAG = /<[^<>]*>/g;
const WORDS_PER_MINUTE = 200;

/** Minutes to read a Markdown body, at least 1. */
export function readingMinutes(markdown: string): number {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(IMAGE, ' ')
    .replace(LINK, '$1')
    .replace(/[#>*_`~-]/g, ' ');
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** First paragraph of a Markdown body as plain text, for cards without an excerpt. */
export function excerptFromMarkdown(markdown: string, max = 280): string {
  const paragraph = markdown
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .find((block) => block && !/^(#|!\[|```|>|[-*] |\d+\. |<)/.test(block)) || '';
  const plain = paragraph
    .replace(TAG, '')
    .replace(LINK, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}
