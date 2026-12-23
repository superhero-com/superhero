export const normalizeAddress = (value?: string | null) => (value || '').trim().toLowerCase();

const readSdkString = (sdkRecord: Record<string, unknown>, key: string) => {
  try {
    const value = sdkRecord[key];
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
};

export const getSdkAddress = (sdk: unknown) => {
  if (sdk && typeof sdk === 'object') {
    const sdkRecord = sdk as Record<string, unknown>;
    const directAddress = readSdkString(sdkRecord, 'address');
    const selectedAddress = readSdkString(sdkRecord, 'selectedAddress');
    if (directAddress) return directAddress;
    if (selectedAddress) return selectedAddress;

    // eslint-disable-next-line no-underscore-dangle, dot-notation
    const accounts = sdkRecord['_accounts'];
    const currentAccounts = accounts && typeof accounts === 'object'
      ? (accounts as Record<string, unknown>).current
      : null;
    if (currentAccounts && typeof currentAccounts === 'object') {
      const firstAddress = Object.keys(currentAccounts as Record<string, unknown>)[0];
      if (firstAddress) return firstAddress;
    }
  }
  return '';
};
