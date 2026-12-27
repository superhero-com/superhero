/* eslint-disable no-console */
import {
  ArrowRight, ArrowUpRight, ChartNoAxesCombined, Check, ChevronDown, Repeat, X,
} from 'lucide-react';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { useQuery } from '@tanstack/react-query';
import { collectionLabel } from '@/utils/collection';
import { detectMatchingCollections, preferredCollection } from '@/utils/collectionNameChars';
import { useAtom } from 'jotai';
import React, {
  useEffect, useMemo, useRef, useState,
} from 'react';
import { transactionTypeAtom, createTokenDetailsAtom } from '@/atoms/transactionConfirmAtom';
import {
  useTransactionNotification,
  TxPayloadType,
  type TxPayload,
} from '@/features/transaction-notification';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CONFIG } from '@/config';
import { useTabDraft } from '@/hooks/useTabDraft';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { track } from '@/lib/journey';
import { LaunchAmount, useLaunchUsd } from '../components/LaunchAmount';
import { estimateLaunchFee, launchMetadata } from '../libs/estimateLaunchFee';
import BondingCurveGraph from '../components/BondingCurveGraph';
import { createCommunity } from '../libs/createCommunity';
import { trackTokenCreation } from '../utils/pendingTokenCreation';
import Spinner from '../../../components/Spinner';
import { communityIdentity } from '../components/community/identity';
import { formatAmount, tokenPrice } from '../components/TokenRanking/ranking';
import { launchQuote } from '../utils/launchQuote';
import '@/features/manifesto/ink.css';
import './Launch.css';
import { SuperheroApi } from '../../../api/backend';
import { ConnectWalletButton } from '../../../components/ConnectWalletButton';
import { useAeSdk } from '../../../hooks/useAeSdk';
import { useCommunityFactory } from '../../../hooks/useCommunityFactory';
import { pinSigner } from '../../../utils/pinSigner';
import type {
  CollectionId,
  ICollectionData,
} from '../../../utils/types';

type LaunchDraft = {
  tokenName: string;
  inputMode: 'AE' | 'TOKEN';
  amount: string;
  collectionModel?: CollectionId;
};

const normalizeName = (value: string) => value.replace(/^#/, '').toUpperCase().replace(/ /g, '-');
const presets = {
  AE: ['1', '10', '100', '500', '100000'],
  TOKEN: ['500000', '1000000', '5000000', '10000000', '100000000'],
};
const presetLabel = (amount: string, mode: 'AE' | 'TOKEN') => {
  if (mode === 'AE') return amount === '100000' ? '100K AE' : `${amount} AE`;
  return Number(amount) >= 1e6 ? `${Number(amount) / 1e6}M` : `${Number(amount) / 1000}K`;
};

const CreateTokenView = () => {
  const { t } = useTranslation();
  const { t: copy } = useTranslation('common', { keyPrefix: 'launch' });
  const { t: create } = useTranslation('trending', { keyPrefix: 'createToken' });
  const navigate = useNavigate();
  const location = useLocation();
  const {
    activeAccount, sdk, staticAeSdk, isActiveAccount,
  } = useAeSdk();
  const [, setTransactionType] = useAtom(transactionTypeAtom);
  const [, setCreateTokenDetails] = useAtom(createTokenDetailsAtom);
  const {
    notifySubmitted, notifyPending, notifyPendingTx, notifyError,
  } = useTransactionNotification();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [showLanguageDropdown, setShowLanguageDropdown] = useState(false);
  const languageDropdownRef = useRef<HTMLDivElement>(null);

  const {
    activeFactorySchema,
    activeFactoryCollections,
    loadFactorySchema,
    getFactory,
  } = useCommunityFactory();

  // Parse URL query params
  const searchParams = new URLSearchParams(location.search);
  const initialTokenName = normalizeName(searchParams.get('tokenName') || '');
  const launch = useTabDraft<LaunchDraft>(
    `launch:${CONFIG.NETWORK}:${initialTokenName}`,
    activeAccount,
    { tokenName: initialTokenName, inputMode: 'AE', amount: presets.AE[0] },
    (value) => typeof value.tokenName === 'string' && value.tokenName.length <= 64
      && (value.inputMode === 'AE' || value.inputMode === 'TOKEN')
      && typeof value.amount === 'string' && value.amount.length <= 42
      && (value.collectionModel === undefined || typeof value.collectionModel === 'string'),
  );
  const {
    tokenName, inputMode, amount, collectionModel,
  } = launch.value;
  const setTokenName = (name: string) => launch.update((prev) => ({ ...prev, tokenName: name }));
  const setAmount = (value: string) => launch.update((prev) => ({ ...prev, amount: value }));
  const usd = useLaunchUsd();
  // Use a fresh valid example until the creator picks an available hashtag.
  const [exampleName] = useState(() => `SH-${Date.now().toString(36).toUpperCase()}`);
  const [isCreating, setIsCreating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [lookup, setLookup] = useState<{
    name: string;
    token?: Partial<TokenDto>;
    failed?: boolean;
  }>();
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reloadSchema, setReloadSchema] = useState(0);
  const tokenNameDebounced = useDebouncedValue(tokenName, 400);
  const quote = useMemo(() => launchQuote(amount, inputMode), [amount, inputMode]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  // Close language dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const dropdown = languageDropdownRef.current;
      if (dropdown && !dropdown.contains(event.target as Node)) {
        setShowLanguageDropdown(false);
      }
    };

    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowLanguageDropdown(false);
    };
    document.addEventListener('keydown', dismiss);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('keydown', dismiss);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  // Load factory schema on mount
  useEffect(() => {
    const initializeFactory = async () => {
      try {
        setLoading(true);
        await loadFactorySchema();
      } catch (error) {
        console.error('Failed to load factory schema:', error);
      } finally {
        setLoading(false);
      }
    };

    initializeFactory();
  }, [loadFactorySchema, reloadSchema]);

  // Which collections accept what the user has typed so far. Derived rather than
  // stored so the chip never lags a keystroke behind the input.
  const detectedCollections = useMemo(
    () => detectMatchingCollections(tokenName.trim(), activeFactoryCollections),
    [tokenName, activeFactoryCollections],
  );

  // The collection a deploy will actually use. Derived from the typed name in
  // the same pass that detects it, so submitting can never race a state update
  // and send a name to a collection whose rules reject it. `collectionModel`
  // holds only what the user picked by hand, honoured while it still accepts
  // the name — every collection allows "-", so "A-B" can match several.
  const selectedCollection = useMemo((): ICollectionData | undefined => {
    if (!detectedCollections.length) {
      // Nothing matches, or the field is empty: fall back to the default so the
      // character hint still has a collection to describe.
      return preferredCollection(activeFactoryCollections);
    }
    return detectedCollections.find((c) => c.id === collectionModel)
      ?? preferredCollection(detectedCollections);
  }, [detectedCollections, activeFactoryCollections, collectionModel]);

  // While an IME composition is active (e.g. typing Chinese via pinyin) the input
  // holds intermediate Latin text that belongs to no collection. Normalizing it
  // would abort the composition, and reporting on it would flash "unsupported"
  // for the whole time the user is typing — so both are suspended until commit.
  // Tracked twice on purpose: the ref is read inside the change handler before a
  // re-render can land, the state drives what the chip renders.
  const isComposingNameRef = useRef(false);
  const [isComposingName, setIsComposingName] = useState(false);

  const onNameUpdate = (value: string) => {
    setErrorMessage(undefined);
    if (normalizeName(value) !== tokenName) {
      setLookup(undefined);
      setShowLanguageDropdown(false);
    }
    if (isComposingNameRef.current) {
      setTokenName(value);
      return;
    }
    setTokenName(normalizeName(value));
  };

  const onNameCompositionStart = () => {
    isComposingNameRef.current = true;
    setIsComposingName(true);
  };

  const onNameCompositionEnd = (e: React.CompositionEvent<HTMLInputElement>) => {
    isComposingNameRef.current = false;
    setIsComposingName(false);
    setTokenName(normalizeName(e.currentTarget.value));
  };

  const maxLength = Number(selectedCollection?.allowed_name_length) || 20;
  const unsupported = !!tokenName && !isComposingName && (!detectedCollections.length
    || tokenName.length > maxLength);
  const hasCollectionChoice = detectedCollections.length > 1;
  const settled = !isComposingName && tokenName === tokenNameDebounced;
  const checked = settled && lookup?.name === tokenName ? lookup : undefined;
  const checking = !!tokenName && !isComposingName && !unsupported && !checked;
  const canSubmitName = !!tokenName && !unsupported && !!checked
    && !checked.failed && !checked.token;

  useEffect(() => {
    if (!settled || !tokenName || unsupported || !activeFactorySchema) return undefined;
    let cancelled = false;
    // A partial search can bury an existing name underneath more popular results.
    SuperheroApi.getToken(tokenName).then((token: TokenDto | null) => {
      if (!cancelled) setLookup({ name: tokenName, token: token ?? undefined });
    }).catch(() => {
      if (!cancelled) setLookup({ name: tokenName, failed: true });
    });
    return () => { cancelled = true; };
  }, [tokenName, settled, unsupported, activeFactorySchema, retry]);

  const buying = !quote.error && quote.tokenUnits > 0n;
  const feeName = canSubmitName || !tokenName ? tokenName || exampleName : undefined;
  const feeCollection = selectedCollection?.id;
  const factoryAddress = activeFactorySchema?.address;
  const stableCount = useDebouncedValue(quote.count, 350);
  const ready = buying && stableCount === quote.count && !loading && !!feeName
    && !!feeCollection && !!factoryAddress && !!staticAeSdk;
  const fee = useQuery({
    queryKey: ['launch-fee', factoryAddress, feeCollection, feeName, stableCount],
    enabled: ready && !isCreating,
    queryFn: () => {
      if (!staticAeSdk || !factoryAddress || !feeCollection || !feeName) {
        throw new Error('Launch preview unavailable');
      }
      return estimateLaunchFee(
        staticAeSdk,
        factoryAddress,
        feeCollection,
        feeName,
        quote.tokenUnits,
        quote.sendUnits,
      );
    },
    retry: 1,
    staleTime: 30_000,
    refetchInterval: 60_000,
    gcTime: 60_000,
  });
  const networkFee = ready && !fee.isError ? fee.data : undefined;
  const feePending = feeName || checking ? 'estimating' : 'validName';

  const switchMode = () => {
    const converted = inputMode === 'AE' ? quote.count : quote.cost.toStringWithoutPrecision();
    launch.update((prev) => ({
      ...prev,
      inputMode: inputMode === 'AE' ? 'TOKEN' : 'AE',
      amount: quote.error || quote.count === '0' ? '' : converted,
    }));
  };

  // Token creation
  const deploy = async () => {
    // The submit button is disabled in these cases, but a form can still be
    // submitted around it, and a rejected deploy costs the user a signature.
    if (!canSubmitName || isCreating || !buying || !activeAccount) return;

    setTransactionType('create-token');
    setCreateTokenDetails({
      tokenName,
      inputMode,
      aeAmount: inputMode === 'AE' ? amount.replace(',', '.') : undefined,
      tokenAmount: inputMode === 'TOKEN' ? quote.count : undefined,
      estimatedCost: inputMode === 'TOKEN' ? quote.cost : undefined,
      estimatedTokens: inputMode === 'AE' ? quote.tokens : undefined,
      networkFee,
      costUnits: quote.costUnits,
    });

    const notificationPayload: TxPayload = {
      type: TxPayloadType.CreateToken,
      tokenName,
    };

    try {
      setErrorMessage(undefined);
      setIsCreating(true);

      if (!sdk) {
        throw new Error('SDK not available');
      }

      const signer = pinSigner(sdk, activeAccount!, isActiveAccount);
      const factory = await getFactory();

      if (!selectedCollection?.id) {
        throw new Error('Collection not found');
      }

      notifySubmitted(notificationPayload);

      const txHash = await createCommunity(
        signer,
        selectedCollection.id,
        {
          token: {
            name: tokenName,
          },
          metaInfo: launchMetadata(),
          initialBuyCount: quote.count,
        },
        undefined,
        factory.address,
      );
      launch.discard();
      track('token_created');

      if (activeAccount) {
        // Followed until the token is live, across pages and reloads; the
        // app-level sync says "created" then, not merely when it is mined.
        const tracked = trackTokenCreation(activeAccount, txHash, tokenName);
        notifyPending({ ...notificationPayload, startedAt: tracked.startedAt });
      } else {
        notifyPendingTx(notificationPayload, txHash);
      }
      navigate(`/trends/tokens/${encodeURIComponent(tokenName)}?created=true&txHash=${txHash}`);
    } catch (error: any) {
      console.error('Error creating token:', error);
      const message = error?.message || error?.reason || t('trending.createToken.errors.unknownError');
      notifyError(message);
      if (message.includes('NAME_ALREADY_REGISTERED')) {
        setLookup({ name: tokenName, token: { name: tokenName } });
        return;
      }
      setErrorMessage(t('trending.createToken.errors.somethingWentWrong', { message }));
    } finally {
      setIsCreating(false);
      setTransactionType(null);
      setCreateTokenDetails(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    deploy();
  };

  const found = checked?.token;
  const preview = (!isComposingName && !unsupported && tokenName) || 'MUSIC';
  const music = preview === 'MUSIC';
  const community = `/trends/tokens/${encodeURIComponent(preview)}`;
  const tag = `#${preview}`;

  return (
    <main className="launch">
      <header className="sh-ink launch-cover">
        <div className="ink-space" />
        <img src="/manifesto/launch.webp" alt="" fetchPriority="high" />
        <div>
          <p>{copy('title')}</p>
          <h1 className="ink-title">{copy('launch')}</h1>
          <p>{copy('sub')}</p>
        </div>
      </header>
      <div className="launch-layout">
        {loading && <p role="status" className="launch-panel">{copy('load')}</p>}
        {!loading && (!activeFactorySchema || !activeFactoryCollections.length) && (
          <div className="launch-panel" role="alert">
            <p>{copy('loadError')}</p>
            <button type="button" className="launch-link" onClick={() => setReloadSchema((n) => n + 1)}>
              {copy('retry')}
            </button>
          </div>
        )}
        {!loading && activeFactorySchema && activeFactoryCollections.length > 0 && (
          <form className="launch-panel" onSubmit={handleSubmit}>
            <fieldset disabled={isCreating}>
              <section>
                <div className="launch-row">
                  <h2>
                    <span>01</span>
                    {copy('name')}
                  </h2>
                  {tokenName && !isComposingName && !unsupported && (
                    <div
                      ref={languageDropdownRef}
                      className="launch-lang"
                    >
                      <button
                        type="button"
                        disabled={!hasCollectionChoice}
                        aria-expanded={hasCollectionChoice ? showLanguageDropdown : undefined}
                        onClick={() => setShowLanguageDropdown(!showLanguageDropdown)}
                      >
                        {selectedCollection && collectionLabel(selectedCollection.name)}
                        {hasCollectionChoice && <ChevronDown size={16} />}
                      </button>
                      {showLanguageDropdown && hasCollectionChoice && (
                        <div>
                          {detectedCollections.map((collection) => (
                            <button
                              type="button"
                              key={collection.id}
                              aria-pressed={collection.id === selectedCollection?.id}
                              onClick={() => {
                                launch.update((prev) => ({
                                  ...prev, collectionModel: collection.id,
                                }));
                                setShowLanguageDropdown(false);
                                nameInputRef.current?.focus();
                              }}
                            >
                              {collectionLabel(collection.name)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="launch-input launch-name" dir="ltr">
                  <span aria-hidden="true">#</span>
                  <input
                    id="trend-token-name"
                    aria-label={create('trendTokenName')}
                    aria-describedby="launch-name-help launch-status"
                    ref={nameInputRef}
                    value={tokenName}
                    readOnly={isCreating}
                    onChange={(e) => onNameUpdate(e.target.value)}
                    onCompositionStart={onNameCompositionStart}
                    onCompositionEnd={onNameCompositionEnd}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="MUSIC"
                    aria-invalid={!!found || unsupported}
                    required
                  />
                  {tokenName && (
                    <button
                      type="button"
                      aria-label={copy('clear')}
                      onClick={() => {
                        onNameUpdate('');
                        nameInputRef.current?.focus();
                      }}
                    >
                      <X size={18} />
                    </button>
                  )}
                </div>
                <div id="launch-name-help" className="launch-meta">
                  <span>{selectedCollection?.description || create('allowedCharsHint')}</span>
                  <span>{create('charactersCount', { count: tokenName.length, max: maxLength })}</span>
                </div>
                <div role="status" id="launch-status">
                  {!tokenName && <p>{copy('hint')}</p>}
                  {unsupported && (
                    <p className="launch-warning">
                      <strong>{create('unsupportedBadge')}</strong>
                      {' · '}
                      <span>
                        {tokenName.length > maxLength
                          ? create('charactersCount', { count: tokenName.length, max: maxLength })
                          : create('unsupportedCharacters')}
                      </span>
                    </p>
                  )}
                  {checking && <p>{copy('checking')}</p>}
                  {canSubmitName && (
                  <p className="launch-free">
                    <Check size={16} />
                    {copy('available')}
                  </p>
                  )}
                  {checked?.failed && (
                    <p className="launch-warning">
                      {copy('failed')}
                      {' '}
                      <button
                        type="button"
                        className="launch-link"
                        onClick={() => {
                          setLookup(undefined);
                          setRetry((n) => n + 1);
                        }}
                      >
                        {copy('retry')}
                      </button>
                    </p>
                  )}
                  {found && (
                    <div className="launch-taken">
                      <p>
                        {copy('taken')}
                        {' '}
                        <strong>{create('tradingLive')}</strong>
                      </p>
                      <div className="launch-row">
                        <span>
                          {tokenPrice(found) && `${create('price')} ${formatAmount(tokenPrice(found))} AE`}
                          {found.holders_count != null && ` · ${create('holders')} ${found.holders_count}`}
                        </span>
                        <Link className="launch-link" to={community}>
                          {copy('open', { tag: preview })}
                          <ArrowRight size={16} />
                        </Link>
                      </div>
                      <div className="launch-actions">
                        <Link className="launch-submit" to={`${community}?openTrade=1`}>
                          {t('common.homeSales.trade')}
                          <ArrowUpRight size={17} />
                        </Link>
                        <button
                          type="button"
                          className="launch-link"
                          onClick={() => {
                            onNameUpdate('');
                            nameInputRef.current?.focus();
                          }}
                        >
                          {copy('another')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              <section hidden={!!found}>
                <div className="launch-row">
                  <h2>
                    <span>02</span>
                    {copy('start')}
                  </h2>
                  <a href="#pricing" className="launch-link">
                    <ChartNoAxesCombined size={16} aria-hidden="true" />
                    {copy('seeCurve')}
                  </a>
                </div>
                <p>{copy('buyText')}</p>
                <div className="launch-row launch-units">
                  <label htmlFor="launch-amount">
                    {inputMode === 'AE' ? create('amountToSpend') : create('tokensToBuy')}
                  </label>
                  <button type="button" className="launch-link" onClick={switchMode}>
                    <Repeat size={15} aria-hidden="true" />
                    {create('switchTo', { target: inputMode === 'AE' ? create('tokensUnit') : 'AE' })}
                  </button>
                </div>
                <div className="launch-input" dir="ltr">
                  <input
                    type="text"
                    id="launch-amount"
                    aria-invalid={!!quote.error}
                    aria-describedby="launch-estimate"
                    inputMode="decimal"
                    value={amount}
                    maxLength={42}
                    onChange={(e) => setAmount(e.target.value.trim())}
                    required
                    disabled={!!found}
                    autoComplete="off"
                  />
                  <strong>{inputMode === 'AE' ? 'AE' : create('tokensUnit')}</strong>
                </div>
                <div className="launch-presets">
                  {presets[inputMode].map((value) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={value === amount}
                      onClick={() => setAmount(value)}
                    >
                      {presetLabel(value, inputMode)}
                    </button>
                  ))}
                </div>
                <div role="status" id="launch-estimate">
                  {quote.error && <p className="launch-warning">{copy(quote.error)}</p>}
                  {buying && (
                    <div className="launch-quote">
                      {inputMode === 'AE' ? (
                        <>
                          <span>{create('estimatedTokensReceive')}</span>
                          <bdi>{quote.tokens.prettify()}</bdi>
                        </>
                      ) : (
                        <>
                          <span>{copy('total')}</span>
                          <LaunchAmount units={quote.costUnits} usd={usd} />
                        </>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </fieldset>

            <section className="launch-review" hidden={!!found}>
              <h2>
                <span>03</span>
                {copy('cost')}
              </h2>
              {canSubmitName && (
                <div className="launch-row">
                  <span>{create('trendTokenName')}</span>
                  <strong><bdi>{tag}</bdi></strong>
                </div>
              )}
              {buying && (
                <div className="launch-bill" aria-live="polite">
                  <div className="launch-row">
                    <span>{copy('total')}</span>
                    <LaunchAmount units={quote.costUnits} usd={usd} />
                  </div>
                  <div className="launch-row">
                    <span>{copy('network')}</span>
                    {networkFee !== undefined && <LaunchAmount units={networkFee} usd={usd} />}
                    {networkFee === undefined && (ready && fee.isError ? (
                      <button type="button" className="launch-link" onClick={() => fee.refetch()}>
                        {copy('retryFee')}
                      </button>
                    ) : <span>{copy(feePending)}</span>)}
                  </div>
                  {networkFee !== undefined && (
                    <div className="launch-row launch-sum">
                      <span>{copy('sum')}</span>
                      <LaunchAmount units={quote.costUnits + networkFee} usd={usd} />
                    </div>
                  )}
                  {!usd && <p>{copy('missingUsd')}</p>}
                </div>
              )}
              {!activeAccount && (
                <p className="draft-note">
                  {launch.saved && t('common.personal.tabSaved')}
                  {' '}
                  {t('common.personal.launchHint')}
                </p>
              )}
              <p>{copy('sign')}</p>
              <p className="launch-warning">{t('common.comic.risk')}</p>
              {errorMessage && <p className="launch-warning" role="alert">{errorMessage}</p>}
              <div className="launch-actions">
                {!activeAccount && (
                  <>
                    <ConnectWalletButton />
                    <a className="launch-link" href="https://wallet.superhero.com" target="_blank" rel="noopener noreferrer">
                      {copy('getWallet')}
                      {' '}
                      <ArrowUpRight size={16} />
                    </a>
                  </>
                )}
                {activeAccount && (
                  <button
                    type="submit"
                    className="launch-submit"
                    disabled={isCreating || !canSubmitName || !buying}
                  >
                    {isCreating ? create('submit.waitingForConfirmation') : copy('create')}
                    {isCreating ? <Spinner /> : <ArrowRight size={18} aria-hidden="true" />}
                  </button>
                )}
              </div>
              {isCreating && <p role="status">{create('submit.reviewAndSign')}</p>}
            </section>
          </form>
        )}

        <aside>
          <div className="launch-preview">
            <header>
              <img alt="" src={`/manifesto/${communityIdentity(preview).art}.webp`} />
              <div>
                <p>{copy(found || !tokenName ? 'example' : 'preview')}</p>
                <bdi className={preview.length > 10 ? 'long-name' : undefined}>{tag}</bdi>
              </div>
              {(!tokenName || found) && (
                <Link to={community} aria-label={copy('open', { tag: preview })}>
                  <ArrowUpRight size={23} aria-hidden="true" />
                </Link>
              )}
            </header>
            <ol aria-label={copy('heading')}>
              {[
                { id: 'sale', text: 'saleText', art: 'price' },
                { id: 'gather', text: music ? 'gatherText' : 'general', art: 'signal' },
                { id: 'fund', text: music ? 'fundText' : 'fundGeneral', art: 'treasury' },
              ].map(({ id, text, art }) => (
                <li key={id}>
                  <img src={`/manifesto/${art}.webp`} alt="" />
                  <div>
                    <h3>{copy(id)}</h3>
                    <p>{copy(text, { tag })}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link className="launch-link" to="/trends/tokens/MUSIC">
              {copy('show')}
              {' '}
              <ArrowRight size={17} />
            </Link>
          </div>
          {found && <p className="launch-risk">{t('common.comic.risk')}</p>}
        </aside>
        <BondingCurveGraph reward={found ? undefined : quote.reward} usd={usd} />
      </div>
    </main>
  );
};

export default CreateTokenView;
