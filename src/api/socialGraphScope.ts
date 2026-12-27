import { CONFIG } from '../config';
import { OpenAPI } from './generated/core/OpenAPI';

// Shared by the read-only feed and the profile's follow actions.
export const socialGraphScope = () => [CONFIG.NETWORK, OpenAPI.BASE];
