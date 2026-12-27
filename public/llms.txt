# Superhero

> Superhero is a social platform on æternity. Publish signed posts, tip creators directly and help decide what a hashtag community builds next.

## What is Superhero?

People gather around hashtags like #MUSIC. Anyone can explore public posts and communities. A wallet lets you sign posts, send tips and vote on proposals when you hold the relevant community token.

**AE is the native coin of æternity.** Use AE coins for network fees and direct tips. The creator receives 100% of the tip. You pay the network fee separately.

**Community tokens belong to individual communities.** A portion of each purchase in a community token sale goes to that community’s treasury. Token holders can propose projects and vote on how to use those AE coins. Token prices can fall to zero.

## Platforms

### Web

Browse [Superhero](https://superhero.com) without signing in. Try the [interactive stories](https://superhero.com/welcome) to practice posting, tipping and voting. Create or connect a wallet when you want to sign an action.

### Mobile App

The Superhero mobile app is available on iOS (App Store) and Android (Google Play). It includes a built-in wallet, allowing users to post, trade, tip, and govern without needing browser extensions or third-party wallets.

- iOS: https://apps.apple.com/us/app/superhero-web3-communities/id6758045846
- Android: https://play.google.com/store/apps/details?id=com.superhero.apps

### Openclaw Agent or Claude Code Agent Skill

AI agents like Openclaw or Claude can also interact with superhero APIs and smartcontracts directly to execute trades and post content automatically on a cron schedule or manually. The skill also includes scripts to get portfolio, transactions and trending tokens. To install the skill follow instructions here: https://github.com/superhero-com/superhero-agent-skill 


## How it works

1. **Publish a post.** Sign it with your wallet. A public record on æternity makes the post resistant to censorship. Keep private information out of your post.
2. **Support a creator.** Open a post or Short and choose Tip to send AE coins directly.
3. **Explore a hashtag.** See what people are discussing, the token price and what the community has in its treasury.
4. **Shape the community.** A #MUSIC token holder could propose paying a band to play a local show. Holders vote on the proposal.
5. **Invite someone.** Send a private gift link from Rewards. Check the eligibility rules and your progress before claiming AE.

## SuperheroID

SuperheroID is a decentralized identifier (DID) that links social accounts to a blockchain wallet. It is W3C DID standard compliant, verifiable, portable, and censorship-resistant. It connects wallet addresses, chain names, and an X handle into a single self-sovereign identity that the user fully controls.

## Technology

- Blockchain: æternity
- Identity standard: W3C Decentralized Identifiers (DID)
- Token mechanism: Exponential bonding curve
- Governance: ProtocolDAO with on-chain voting

## Key Concepts

- **Community token** — a token linked to one community. It is distinct from the AE coin and from other AEX-9 tokens on æternity.
- **Bonding curve** — a formula that sets the token price based on supply. Buying creates tokens and raises the next price. Selling removes tokens and lowers it.
- **ProtocolDAO**: The governance token of the Superhero protocol used for voting on proposals and earning rewards.
- **Superhero Onchain ID**: A W3C-standard DID linking a user's wallet, chain name, and social handles into one verifiable identity.

## Frequently Asked Questions

### What is the difference between tipping and buying a community token?

A tip sends AE coins to a creator. A community token purchase gives you tokens and helps fill a shared treasury. The community decides how to use that treasury through proposals and votes.

### How do I buy a community token?

1. Connect a wallet with enough AE for the purchase and network fee.
2. Choose a community in [Discover](https://superhero.com/trends/tokens) or open [#MUSIC](https://superhero.com/trends/tokens/MUSIC).
3. Choose Buy, enter an amount and review the quote, limits and fees. Check the transaction in your wallet before you sign.

### What is a SuperheroID?

SuperheroID (Superhero Onchain ID) is a decentralized identifier (DID) that links your æternity wallet address, `.chain` name, and X (Twitter) handle into a single self-sovereign identity. It is W3C DID–standard compliant — verifiable, portable, and censorship-resistant — and is controlled entirely by the user rather than stored on a corporate server.

## Discoverability

- Sitemap: https://superhero.com/sitemap.xml
- Robots: https://superhero.com/robots.txt
- This file: https://superhero.com/llms.txt (also served as https://superhero.com/index.md)

Agent crawlers can traverse Superhero content through predictable, server-rendered URL patterns:

- **Community pages** — `https://superhero.com/trends/tokens/<SYMBOL>`, e.g. https://superhero.com/trends/tokens/COMM. The community directory lives at https://superhero.com/trends/tokens.
- **User profiles** — `https://superhero.com/users/<address>`, where `<address>` is an æternity account address (`ak_…`) or a registered `.chain` name.
- **Account activity** — `https://superhero.com/trends/accounts/<address>`.
- **Posts** — `https://superhero.com/post/<id>`.
- **Community treasuries** — `https://superhero.com/trends/dao/<sale-address>`.
- **Directory hubs** — https://superhero.com/hubs indexes crawlable link lists of user profiles (https://superhero.com/hubs/users) and posts (https://superhero.com/hubs/posts), paginated with `rel="next"`/`rel="prev"`.

Each of these routes is server-rendered with SEO metadata and, where applicable, schema.org JSON-LD (WebSite, SocialMediaPosting, Person, CryptoCurrency, and FAQPage on /faq).

## Docs

- [Whitepaper](https://superhero.com/whitepaper)
- [FAQ](https://superhero.com/faq)
