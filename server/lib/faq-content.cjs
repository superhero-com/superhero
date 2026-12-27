/* FAQ content for the /faq route's schema.org/FAQPage JSON-LD.
 *
 * The question/answer pairs mirror the visible /faq page, whose copy lives in the `faq`
 * namespace of src/locales/en.json (rendered by src/views/FAQ.tsx). The production Docker
 * image ships dist/ + server/ but not src/, so the page's English strings are snapshotted
 * here rather than read from the locale at runtime. Order follows public entries in faqTopics.json;
 * the three list-style questions (quick start, milestones, glossary) join their bullet items
 * into a single answer. Keep this in step with en.json's `faq` entries when that copy changes.
 *
 * Pure and side-effect-free (like server/lib/head.cjs) so it can be unit-tested in isolation
 * from the Express bootstrap. Answer text is user-agnostic static copy; the JSON-LD it feeds
 * is still serialized through head.cjs jsonLdSafe on the way out. */

const FAQ_ENTRIES = [
  {
    titleKey: 'qWhatIsSuperheroTitle',
    answerKeys: ['qWhatIsSuperheroAnswer'],
    question: 'What can I do here?',
    answer: 'Start with a song, a cause or an idea. Follow a hashtag to find people who care about it. Publish with your wallet, pay a creator directly or help a community decide what to fund.',
  },
  {
    titleKey: 'qQuickStartTitle',
    answerKeys: ['qQuickStartLi1', 'qQuickStartLi2', 'qQuickStartLi3', 'qQuickStartLi4'],
    question: 'Can I explore without a wallet?',
    answer: 'Yes. Open Feed, Articles or Shorts and start browsing. Search for #MUSIC to see a community, its posts and its treasury. Connect or create a wallet when you want to sign a post, vote or send a tip. Keep a little AE, the native coin of æternity, for network fees.',
  },
  {
    titleKey: 'qSocialTitle',
    answerKeys: ['qSocialAnswer'],
    question: 'Who controls my feed?',
    answer: 'You choose Popular or Latest. Under More → Settings you can change what appears across Feed, Articles and Shorts. Hiding something from your feed leaves the public record intact.',
  },
  {
    titleKey: 'qSignTitle',
    answerKeys: ['qSignAnswer'],
    question: 'Can anyone erase my post?',
    answer: 'Your wallet signs the post. Recording it on æternity makes it censorship-resistant. An app may hide it, but the public record can persist. Check the text and keep private information out before you sign.',
  },
  {
    titleKey: 'qNotifyTitle',
    answerKeys: ['qNotifyAnswer'],
    question: 'How do I keep up with replies?',
    answer: 'Connect your wallet and open the bell. Turn on notifications, then choose whether you also want browser alerts. Open an alert to jump back into the conversation.',
  },
  {
    titleKey: 'qGlossaryTitle',
    answerKeys: ['qGlossaryLi1', 'qGlossaryLi2', 'qGlossaryLi3', 'qGlossaryLi4'],
    question: 'What do AE, DAO and tx hash mean?',
    answer: 'AE is the coin used to pay network fees and send tips. A sale address identifies a particular hashtag’s token sale contract. A DAO is a group that makes decisions through voting rules in a contract. A transaction hash is a public reference you can look up to check an action.',
  },
  {
    titleKey: 'qDaoTitle',
    answerKeys: ['qDaoAnswer'],
    question: 'How could #MUSIC fund a concert?',
    answer: 'A holder can propose paying a band from the #MUSIC treasury. The proposal names a recipient and a budget. Holders vote. Check the voting deadline and result before counting on a payout.',
  },
  {
    titleKey: 'qGovernanceTitle',
    answerKeys: ['qGovernanceAnswer'],
    question: 'How are network polls different?',
    answer: 'Hashtag token holders vote on how to use the AE coins in their community treasury. Network polls cover æternity as a whole. Voting power depends on AE and can include delegation.',
  },
  {
    titleKey: 'qHoldersVsTxTitle',
    answerKeys: ['qHoldersVsTxAnswer'],
    question: 'Who holds a token and who traded it?',
    answer: 'Holders shows addresses with a balance now. Transactions shows past activity, including trades by people who may already have sold.',
  },
  {
    titleKey: 'qAccountsTitle',
    answerKeys: ['qAccountsAnswer'],
    question: 'What does the leaderboard measure?',
    answer: 'Compare how much the value of each wallet’s hashtag tokens changed, in USD or as a percentage. Choose a period, then open a profile to see the activity. All time compares token value and sales with what the wallet spent.',
  },
  {
    titleKey: 'qSponsoredNameClaimTitle',
    answerKeys: ['qSponsoredNameClaimAnswer'],
    question: 'How can I get a .chain name?',
    answer: 'We sponsor one free .chain name claim per address. The name must be longer than 12 characters (excluding the .chain suffix). This gives you a human‑readable identity on the æternity blockchain at no cost.',
  },
  {
    titleKey: 'qClaimMoreNamesTitle',
    answerKeys: ['qClaimMoreNamesAnswer'],
    question: 'Can I get a second name?',
    answer: 'We only sponsor one name claim per address. If you\'d like to claim additional names, you can do so directly in Superhero Wallet — available as a browser extension, native mobile app, or on the web at wallet.superhero.com.',
  },
  {
    titleKey: 'qTipTitle',
    answerKeys: ['qTipAnswer'],
    question: 'Does a tip go to the artist or the community?',
    answer: 'The artist gets 100% of your direct tip in AE coins. You pay the network fee separately. When you buy a hashtag token, part of the purchase goes to the community treasury.',
  },
  {
    titleKey: 'qBuySellTitle',
    answerKeys: ['qBuySellAnswer'],
    question: 'How do I buy or sell a hashtag token?',
    answer: 'Open a hashtag in Trends. Choose Buy or Sell, enter an amount and read the estimate, minimum and fees. A formula changes the price with supply. Review the final details in your wallet before signing.',
  },
  {
    titleKey: 'qFeesTitle',
    answerKeys: ['qFeesAnswer'],
    question: 'Where do my AE coins go when I buy a hashtag token?',
    answer: 'Part of each community sale purchase goes into that hashtag’s treasury. The rest follows the sale contract’s rules, including the amount backing the token and any other fees. Check the quote before you sign.',
  },
  {
    titleKey: 'qAnalyticsTitle',
    answerKeys: ['qAnalyticsAnswer'],
    question: 'Could I sell everything at the displayed price?',
    answer: 'A token price is a snapshot. Market cap multiplies that price by supply. A trade can move the price, so check the actual sell quote to see what you might receive.',
  },
  {
    titleKey: 'qRewardsProgramTitle',
    answerKeys: ['qRewardsProgramAnswer'],
    question: 'How do invitations earn rewards?',
    answer: 'Send someone an AE gift from Rewards. When an invited friend buys hashtag tokens, qualifying purchases can earn you AE. The gift and network fees come out of your wallet.',
  },
  {
    titleKey: 'qInvitesTitle',
    answerKeys: ['qInvitesAnswer'],
    question: 'Is it safe to post a gift link publicly?',
    answer: 'Anyone with the link could claim the gift. Send one link privately to each friend, keep a copy and revoke unused gifts in Rewards.',
  },
  {
    titleKey: 'qRewardsMilestonesTitle',
    answerKeys: ['qRewardsMilestonesLi1', 'qRewardsMilestonesLi2', 'qRewardsMilestonesLi3'],
    question: 'What counts toward a claim?',
    answer: 'Invite four different friends with private gift links. Each friend needs to reach 10 AE in cumulative qualifying purchases. Check Rewards for current progress and the amount you can claim.',
  },
  {
    titleKey: 'qRewardsClaimTitle',
    answerKeys: ['qRewardsClaimAnswer'],
    question: 'How do I collect the AE?',
    answer: 'When eligible, open Rewards and choose Claim rewards. Review the amount and network fee in your wallet. The full available balance is claimed together.',
  },
  {
    titleKey: 'qRewardsEligibilityTitle',
    answerKeys: ['qRewardsEligibilityAnswer'],
    question: 'Can my rewards expire?',
    answer: 'Yes. Only the current and previous fixed 30-day periods count. Older unclaimed rewards expire even if you haven’t reached the threshold.',
  },
  {
    titleKey: 'qWalletTitle',
    answerKeys: ['qWalletAnswer'],
    question: 'Why do I need a wallet?',
    answer: 'Your wallet holds the keys that prove an action is yours. Use Connect wallet to create one or connect an existing wallet. Review each request before signing. Never send anyone your recovery phrase.',
  },
  {
    titleKey: 'qRisksTitle',
    answerKeys: ['qRisksAnswer'],
    question: 'What should I check before signing?',
    answer: 'Check the network, recipient, amount and fees. A confirmed transfer can be irreversible. Tokens can lose all their value. After a timeout, check your wallet history before sending again.',
  },
  {
    titleKey: 'qHelpTitle',
    answerKeys: ['qHelpAnswer'],
    question: 'What if something goes wrong?',
    answer: 'Use the feedback button. Include what happened, the page and, for an on-chain action, its public transaction hash. Leave out recovery phrases, private keys and gift links.',
  },
];

// schema.org/FAQPage — one Question per visible FAQ entry, each with an acceptedAnswer.
function buildFaqPageJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ_ENTRIES.map((entry) => ({
      '@type': 'Question',
      name: entry.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: entry.answer,
      },
    })),
  };
}

module.exports = { FAQ_ENTRIES, buildFaqPageJsonLd };
