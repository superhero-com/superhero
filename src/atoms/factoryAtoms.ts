import { atom } from 'jotai';
import { ICommunityFactorySchema } from '../utils/types';

const initialSchema: ICommunityFactorySchema | null = null;
export const activeFactorySchemaAtom = atom(initialSchema);
