// A narrow text warning for feed and article previews. It neither removes posts nor
// changes their rank. Images and other unlabelled media are outside this check.
export const mentionsSexualViolence = (text: string) => (
  /\b(?:rape|raped|raping|rapist|sexual (?:violence|assault|abuse))\b|изнасилован|сексуально[ем] насили|اغتصاب|عنف جنسي|强奸|性暴力|性侵/u.test(
    text.normalize('NFKC').toLowerCase(),
  )
);
