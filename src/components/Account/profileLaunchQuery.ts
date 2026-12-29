import { SuperheroApi } from '@/api/backend';
import type { TokenDto } from '@/api/generated/models/TokenDto';
import { TokensService } from '@/api/generated/services/TokensService';
import type { DataTableMeta } from '@/features/shared/components/DataTable/DataTablePagination';

type LaunchPage = { items: TokenDto[]; meta?: DataTableMeta };
type Order = NonNullable<Parameters<typeof TokensService.listAll>[0]['orderBy']>;

// The rail and the full launch list share the profile's existing first-page request.
export const profileLaunchQuery = (
  address: string,
  orderBy: Order = 'market_cap',
  orderDirection: 'ASC' | 'DESC' = 'DESC',
  page = 1,
  limit = 20,
) => ({
  queryKey: ['TokensService.listAll', 'created', address, orderBy, orderDirection, page, limit],
  queryFn: () => TokensService.listAll({
    creatorAddress: address, orderBy, orderDirection, limit, page,
  }) as unknown as Promise<LaunchPage>,
  staleTime: 60_000,
});

type LaunchItem = Pick<TokenDto, 'name' | 'address' | 'sale_address' | 'created_at'> & {
  token_name?: string;
};

const pageSize = 50;
export const profileHistoryQuery = (address: string) => ({
  queryKey: ['profile-launch-history', address],
  initialPageParam: 1,
  queryFn: async ({ pageParam }: { pageParam: number }) => {
    const page = await SuperheroApi.listTokens({
      creatorAddress: address,
      orderBy: 'created_at',
      orderDirection: 'DESC',
      limit: pageSize,
      page: pageParam,
    }).catch(() => ({ items: [] }));
    return (page?.items || []) as LaunchItem[];
  },
  getNextPageParam: (last: LaunchItem[], pages: LaunchItem[][]) => (
    last.length === pageSize ? pages.length + 1 : undefined
  ),
  staleTime: 30_000,
});
