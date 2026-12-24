import { Encoded } from '@aeternity/aepp-sdk';

/**
 * Network identifier: mainnet (`ae_mainnet`) or testnet (`ae_uat`).
 * Set via VITE_NETWORK in .env at build time.
 */
export type Network = 'ae_mainnet' | 'ae_uat';

/** Settings shared across mainnet and testnet builds (not tied to chain RPC / contracts). */
type CommonConfig = {
  WALLET_URL: string;
  JITSI_DOMAIN: string;
  MAINNET_DEX_BACKEND_URL?: string;
  TESTNET_DEX_BACKEND_URL?: string;
  POPULAR_FEED_ENABLED: boolean;
  /** X (Twitter) OAuth 2.0 client id for "Connect X" (PKCE flow). If unset, Connect X is hidden. */
  X_OAUTH_CLIENT_ID?: string;
  /**
   * Comma-separated `wss://` Nostr relay origins for chat.
   *
   * Defaults to Superhero's own relay in {@link COMMON_CONFIG}, so chat works
   * out of the box on every surface. A runtime `NOSTR_RELAY_URLS` overrides it —
   * set it to a different relay to repoint chat, or to an empty string to ship
   * chat "dark" (entry points hidden). The server folds the same origins into the
   * CSP `connect-src` (see `server/index.cjs`).
   */
  NOSTR_RELAY_URLS?: string;
  /**
   * The `wss://` relay holding friends-nearby gift wraps (groups_relay with the
   * private inbox). No default: without one, friends nearby stays hidden. The
   * server folds its origin into the CSP `connect-src`.
   */
  NEARBY_RELAY_URL?: string;
};

/**
 * Per-network RPC URLs, DEX deployment, and governance
 * (mainnet vs testnet branch at build time).
 */
type NetworkConfig = {
  /** Current network id: ae_mainnet or ae_uat (testnet). Driven by VITE_NETWORK. */
  NETWORK: Network;
  BACKEND_URL: string;
  SUPERHERO_API_URL?: string;
  NODE_URL: string;
  MIDDLEWARE_URL: string;
  DEX_BACKEND_URL?: string;
  EXPLORER_URL?: string;
  /** DEX contract addresses (depend on network). */
  DEX_FACTORY: Encoded.ContractAddress;
  DEX_ROUTER: Encoded.ContractAddress;
  DEX_WAE: Encoded.ContractAddress;
  DEX_AEETH: Encoded.ContractAddress;
  CONTRACT_V3_ADDRESS: string;
  TIMELINE_LIKES_CONTRACT?: Encoded.ContractAddress;
  GOVERNANCE_API_URL: string;
  GOVERNANCE_CONTRACT_ADDRESS: Encoded.ContractAddress;
  /**
   * The contracts friends nearby checks a friend on: both follows on the social
   * graph, the Nostr key on the address links. Pinned here rather than taken from
   * the API, so an API that lies can't decide who gets our area. No social graph
   * pin means no friends nearby on that network.
   */
  SOCIAL_GRAPH_CONTRACT_ADDRESS?: Encoded.ContractAddress;
  ADDRESS_LINK_CONTRACT_ADDRESS: Encoded.ContractAddress;
};

type AppConfig = CommonConfig & NetworkConfig;
export type NetworkDefinition = NetworkConfig & {
  name: string;
  websocketUrl: string;
  compilerUrl: string;
  disabled?: boolean;
};
export const APP_NAME = 'Superhero';
export const TRENDING_ENABLED = true;

function getNetworkFromEnv(): Network {
  const raw = (import.meta as any)?.env?.VITE_NETWORK
    ?? (typeof process !== 'undefined' && (process as any).env?.VITE_NETWORK)
    ?? 'ae_mainnet';
  const v = String(raw).toLowerCase().trim();
  if (v === 'ae_uat') return 'ae_uat';
  return 'ae_mainnet';
}

const envNetwork = getNetworkFromEnv();
const isMainnet = envNetwork === 'ae_mainnet';

/** Shared by mainnet and testnet; combined with {@link mainnetConfig} or {@link testnetConfig}. */
export const COMMON_CONFIG = {
  WALLET_URL: 'https://wallet.superhero.com',
  JITSI_DOMAIN: 'meet.jit.si',
  MAINNET_DEX_BACKEND_URL: 'https://dex-backend-mainnet.prd.service.aepps.com',
  TESTNET_DEX_BACKEND_URL: 'https://dex-backend-testnet.prd.service.aepps.com',
  POPULAR_FEED_ENABLED: true,
  X_OAUTH_CLIENT_ID: (process.env as any).VITE_X_OAUTH_CLIENT_ID ?? '',
  // Superhero's own NIP-29 groups relay. A default rather than deploy-only config
  // so chat works on every surface — including the ArgoCD stg previews, whose
  // container env lives in a separate gitops repo.
  //
  // MUST stay in sync with CHAT_RELAY_ALLOWLIST in server/index.cjs: the client
  // reads this value, the CSP `connect-src` is built there, and a relay the client
  // knows but the header forbids means chat renders and every socket dies at
  // connect time. `e2e/chat-availability.spec.ts` fails if the two drift.
  //
  // A runtime NOSTR_RELAY_URLS still overrides this (see CONFIG below), so ops can
  // repoint or disable chat without a rebuild.
  NOSTR_RELAY_URLS: 'wss://relay.superhero.chat',
} satisfies CommonConfig;

export const NETWORKS: Record<Network, NetworkDefinition> = {
  ae_mainnet: {
    name: 'Mainnet',
    NETWORK: 'ae_mainnet',
    BACKEND_URL: 'https://api.superhero.com',
    SUPERHERO_API_URL: 'https://api.superhero.com',
    NODE_URL: 'https://mainnet.aeternity.io',
    MIDDLEWARE_URL: 'https://mainnet.aeternity.io/mdw',
    EXPLORER_URL: 'https://aescan.io',
    websocketUrl: 'https://api.superhero.com',
    compilerUrl: 'https://v7.compiler.aepps.com',
    DEX_BACKEND_URL: 'https://dex-backend-mainnet.prd.service.aepps.com',
    DEX_FACTORY: 'ct_2mfj3FoZxnhkSw5RZMcP8BfPoB1QR4QiYGNCdkAvLZ1zfF6paW' as Encoded.ContractAddress,
    DEX_ROUTER: 'ct_azbNZ1XrPjXfqBqbAh1ffLNTQ1sbnuUDFvJrXjYz7JQA1saQ3' as Encoded.ContractAddress,
    DEX_WAE: 'ct_J3zBY8xxjsRr3QojETNw48Eb38fjvEuJKkQ6KzECvubvEcvCa' as Encoded.ContractAddress,
    DEX_AEETH: 'ct_ryTY1mxqjCjq1yBn9i6HDaCSdA6thXUFZTA84EMzbWd1SLKdh' as Encoded.ContractAddress,
    CONTRACT_V3_ADDRESS: 'ct_2Hyt9ZxzXra5NAzhePkRsDPDWppoatVD7CtHnUoHVbuehwR8Nb' as Encoded.ContractAddress,
    TIMELINE_LIKES_CONTRACT: 'ct_SvvMLP9zU9bCcwjWAG1JnwnzePDbC33fba21hVAQfv5yzy8QF',
    GOVERNANCE_API_URL: 'https://governance-server-mainnet.prd.service.aepps.com/',
    GOVERNANCE_CONTRACT_ADDRESS: 'ct_ouZib4wT9cNwgRA1pxgA63XEUd8eQRrG8PcePDEYogBc1VYTq' as Encoded.ContractAddress,
    SOCIAL_GRAPH_CONTRACT_ADDRESS: 'ct_2YSDFU8Lsc3AC4tSb3B3XEegBUK6r7LsoNRw3U388EFY1SdiRd' as Encoded.ContractAddress,
    ADDRESS_LINK_CONTRACT_ADDRESS: 'ct_2rxYHp3GThDMMCoYZbFdjgUAeiKwFMhQ72ohYFt463t1A53knS' as Encoded.ContractAddress,
    disabled: true,
  },
  ae_uat: {
    name: 'Testnet',
    NETWORK: 'ae_uat',
    BACKEND_URL: 'https://testnet.api.dev.tokensale.org',
    SUPERHERO_API_URL: 'https://testnet.api.dev.tokensale.org',
    NODE_URL: 'https://testnet.aeternity.io',
    MIDDLEWARE_URL: 'https://testnet.aeternity.io/mdw',
    EXPLORER_URL: 'https://testnet.aescan.io',
    websocketUrl: 'https://testnet.api.dev.tokensale.org',
    compilerUrl: 'https://v7.compiler.aepps.com',
    DEX_BACKEND_URL: 'https://dex-backend-testnet.prd.service.aepps.com',
    DEX_FACTORY: 'ct_NhbxN8wg8NLkGuzwRNDQhMDKSKBwDAQgxQawK7tkigi2aC7i9' as Encoded.ContractAddress,
    DEX_ROUTER: 'ct_MLXQEP12MBn99HL6WDaiTqDbG4bJQ3Q9Bzr57oLfvEkghvpFb' as Encoded.ContractAddress,
    DEX_WAE: 'ct_JDp175ruWd7mQggeHewSLS1PFXt9AzThCDaFedxon8mF8xTRF' as Encoded.ContractAddress,
    DEX_AEETH: 'ct_WVqAvLQpvZCgBg4faZLXA1YBj43Fxj91D33Z8K7pFsY8YCofv' as Encoded.ContractAddress,
    CONTRACT_V3_ADDRESS: 'ct_2J1wuuw9urs9ADBh5QbvuPyUCLdKbW5YRkfhgPoN7rGjBbPiBW' as Encoded.ContractAddress,
    GOVERNANCE_API_URL: 'https://governance-server-testnet.prd.service.aepps.com/',
    GOVERNANCE_CONTRACT_ADDRESS: 'ct_2nritSnqW6zooEL4g2SMW5pf12GUbrNyZ17osTLrap7wXiSSjf' as Encoded.ContractAddress,
    ADDRESS_LINK_CONTRACT_ADDRESS: 'ct_2Qtx1R9b1JJbPmfkhpgb8JLq9FsWGF3hXZCkapUaMkHsYA9ddV' as Encoded.ContractAddress,
  },
};
export const CURRENT_NETWORK_CONFIG = NETWORKS[envNetwork];

function toRuntimeNetworkConfig({
  NETWORK,
  BACKEND_URL,
  SUPERHERO_API_URL,
  NODE_URL,
  MIDDLEWARE_URL,
  DEX_BACKEND_URL,
  EXPLORER_URL,
  DEX_FACTORY,
  DEX_ROUTER,
  DEX_WAE,
  DEX_AEETH,
  CONTRACT_V3_ADDRESS,
  TIMELINE_LIKES_CONTRACT,
  GOVERNANCE_API_URL,
  GOVERNANCE_CONTRACT_ADDRESS,
  SOCIAL_GRAPH_CONTRACT_ADDRESS,
  ADDRESS_LINK_CONTRACT_ADDRESS,
}: NetworkDefinition): NetworkConfig {
  return {
    NETWORK,
    BACKEND_URL,
    SUPERHERO_API_URL,
    NODE_URL,
    MIDDLEWARE_URL,
    DEX_BACKEND_URL,
    EXPLORER_URL,
    DEX_FACTORY,
    DEX_ROUTER,
    DEX_WAE,
    DEX_AEETH,
    CONTRACT_V3_ADDRESS,
    TIMELINE_LIKES_CONTRACT,
    GOVERNANCE_API_URL,
    GOVERNANCE_CONTRACT_ADDRESS,
    SOCIAL_GRAPH_CONTRACT_ADDRESS,
    ADDRESS_LINK_CONTRACT_ADDRESS,
  };
}

const mainnetConfig: NetworkConfig = toRuntimeNetworkConfig(NETWORKS.ae_mainnet);
const testnetConfig: NetworkConfig = toRuntimeNetworkConfig(NETWORKS.ae_uat);

const defaultConfig: AppConfig = {
  ...COMMON_CONFIG,
  ...(isMainnet ? mainnetConfig : testnetConfig),
};

// Allow local development overrides via Vite env vars set at build time
// e.g. VITE_SUPERHERO_API_URL
// Try import.meta.env first, then fallback to process.env (for Vite compatibility)
const envApiUrl = ((import.meta as any)?.env?.VITE_SUPERHERO_API_URL
  || (typeof process !== 'undefined' && (process as any).env?.VITE_SUPERHERO_API_URL)) as string | undefined;

// Local-dev relay override: `npm run dev` (Vite) sends no window.__SUPERCONFIG__,
// so a build-time VITE_NOSTR_RELAY_URLS is the only way to point chat at a relay
// there. Production images do not bake this in, so the runtime __SUPERCONFIG__
// value from the server is the source there (same precedence as SUPERHERO_API_URL).
const envNostrRelays = ((import.meta as any)?.env?.VITE_NOSTR_RELAY_URLS
  || (typeof process !== 'undefined' && (process as any).env?.VITE_NOSTR_RELAY_URLS)) as string | undefined;
// The same local-dev override for the friends-nearby relay.
const envNearbyRelay = ((import.meta as any)?.env?.VITE_NEARBY_RELAY_URL
  || (typeof process !== 'undefined' && (process as any).env?.VITE_NEARBY_RELAY_URL)) as string | undefined;

declare global {
  interface Window {
    __SUPERCONFIG__?: Partial<AppConfig>;
  }
}

function toBool(v: any): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v.toLowerCase() === 'true' || v === '1';
  return false;
}

function isPlaceholder(v: unknown): boolean {
  return typeof v === 'string' && (/^\$[A-Z0-9_]+$/.test(v) || v.trim() === '');
}

/**
 * True when a runtime value should replace the built-in default.
 *
 * An empty string never counts, `NOSTR_RELAY_URLS` included. It used to: the key
 * was carved out so that blanking the env var deliberately turned chat off. In
 * practice nothing ever blanked it deliberately — `ssh_deploy.yaml` passed an
 * unset workflow input straight through as `-e NOSTR_RELAY_URLS=""`, so every
 * deployed container overrode the built-in relay with '' and served chat dark
 * while the bundle and the CSP both carried `wss://relay.superhero.chat`. The
 * relay is not a secret and lives in `COMMON_CONFIG`; a blank runtime value is
 * now treated as "not configured" like every other key, so the default wins.
 */
function isMeaningfulRuntimeValue(_key: string, v: unknown): boolean {
  if (v === undefined || v === null) return false;
  return !isPlaceholder(v);
}

function coerceValue(key: keyof AppConfig, v: any): any {
  if (key === 'POPULAR_FEED_ENABLED') return toBool(v);
  return v;
}

const SUPERCONFIG_KEY = '__SUPERCONFIG__' as const;
const runtimeRaw = (
  typeof window !== 'undefined'
    ? window[SUPERCONFIG_KEY]
    : undefined
) as Partial<AppConfig> | undefined;
const runtimeConfig: Partial<AppConfig> = runtimeRaw
  ? Object.fromEntries(
    Object.entries(runtimeRaw)
      .filter(([k, v]) => isMeaningfulRuntimeValue(k, v))
      .map(([k, v]) => [k, coerceValue(k as keyof AppConfig, v)]),
  ) as Partial<AppConfig>
  : {};

export const CONFIG: AppConfig = {
  ...defaultConfig,
  ...runtimeConfig,
  ...(import.meta.env?.VITE_TIMELINE_LIKES_CONTRACT
    ? { TIMELINE_LIKES_CONTRACT: import.meta.env.VITE_TIMELINE_LIKES_CONTRACT } : {}),
  // Vite env overrides for local builds - MUST come after runtimeConfig to override it
  ...(envApiUrl ? { SUPERHERO_API_URL: envApiUrl } : {}),
  ...(envNostrRelays ? { NOSTR_RELAY_URLS: envNostrRelays } : {}),
  ...(envNearbyRelay ? { NEARBY_RELAY_URL: envNearbyRelay } : {}),
  // Ensure POPULAR_FEED_ENABLED defaults to true if not explicitly set
  POPULAR_FEED_ENABLED: runtimeConfig.POPULAR_FEED_ENABLED
    ?? defaultConfig.POPULAR_FEED_ENABLED
    ?? true,
};

// REST and Socket.IO must use the same resolved API, including local/runtime overrides.
export const API_BASE_URL = (CONFIG.SUPERHERO_API_URL || CONFIG.BACKEND_URL).replace(/\/$/, '');
