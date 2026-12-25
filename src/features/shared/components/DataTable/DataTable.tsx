import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import Spinner from '@/components/Spinner';
import { DataTablePagination } from './DataTablePagination';

export interface DataTableParams {
  page?: number;
  limit?: number;
  [key: string]: any;
}

export interface DataTableMeta {
  totalItems: number;
  itemCount: number;
  itemsPerPage: number;
  totalPages: number;
  currentPage: number;
}

export interface DataTableResponse<T> {
  items: T[];
  meta: DataTableMeta;
}

export interface DataTableProps<T> {
  queryFn: (params: DataTableParams) => Promise<DataTableResponse<T>>;
  renderRow: (props: { item: T; index: number }) => React.ReactNode;
  initialParams?: DataTableParams;
  // For `useQuery`. Everything in initialParams goes to queryFn instead.
  queryOptions?: Pick<UseQueryOptions<DataTableResponse<T>>, 'enabled' | 'staleTime' | 'throwOnError'>;
  className?: string;
  emptyMessage?: string;
  // Replaces the whole table, renderFrame included, so an empty list shows no column header.
  emptyComponent?: React.ReactNode;
  // Wraps the table in every state except emptyComponent, e.g. with a column header.
  renderFrame?: (content: React.ReactNode) => React.ReactNode;
  loadingComponent?: React.ReactNode;
  fetchingOverlayComponent?: React.ReactNode;
  showPagination?: boolean;
  itemsPerPage?: number;
}

export const DataTable = <T, >({
  queryFn,
  renderRow,
  initialParams = {},
  queryOptions,
  className = '',
  emptyMessage,
  emptyComponent,
  renderFrame,
  loadingComponent,
  fetchingOverlayComponent,
  showPagination = true,
  itemsPerPage = 10,
}: DataTableProps<T>) => {
  const { t } = useTranslation('common');
  const [params, setParams] = useState<DataTableParams>({
    page: 1,
    limit: itemsPerPage,
  });
  const [isPageTransitioning, setIsPageTransitioning] = useState(false);

  // UserProfile prefetches under this key.
  const queryKey = useMemo(() => ['DataTable', params, initialParams], [params, initialParams]);

  const {
    data, isLoading, isPending, isFetching, error, refetch,
  } = useQuery({
    ...queryOptions,
    queryKey,
    queryFn: () => queryFn({
      ...params,
      ...initialParams,
    }),
    placeholderData: (previousData) => previousData,
  });

  const isTableLoading = isLoading || isPageTransitioning;

  const handlePageChange = (page: number) => {
    setIsPageTransitioning(true);
    setParams((prev) => ({ ...prev, page }));
  };

  // Expose methods for parent components
  useEffect(() => {
    // You can expose these methods through a ref if needed
  }, []);

  useEffect(() => {
    if (error) {
      setIsPageTransitioning(false);
      return;
    }

    if (!isFetching && data?.meta?.currentPage === params.page) {
      setIsPageTransitioning(false);
    }
  }, [data?.meta?.currentPage, error, isFetching, params.page]);

  const frame = (content: React.ReactNode) => (renderFrame ? renderFrame(content) : content);

  if (isPending) {
    return frame(
      <div className={`flex items-center justify-center p-8 ${className}`}>
        {loadingComponent || (
          <div className="flex items-center space-x-2">
            <Spinner className="h-6 w-6" />
            <span className="text-sm text-muted-foreground">{t('dataTable.loading')}</span>
          </div>
        )}
      </div>,
    );
  }

  // A failed refresh leaves the loaded rows in place.
  if (error && !data) {
    return frame(
      <div className={`p-8 text-center ${className}`}>
        <div className="text-destructive">
          <p className="font-medium">{t('dataTable.errorLoadingData')}</p>
          <p className="text-sm text-muted-foreground mt-1">
            {error instanceof Error ? error.message : t('dataTable.unknownError')}
          </p>
          <button
            type="button"
            onClick={() => refetch()}
            className="mt-2 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors"
          >
            {t('dataTable.tryAgain')}
          </button>
        </div>
      </div>,
    );
  }

  if (!data || !data.items || data.items.length === 0) {
    if (emptyComponent) return emptyComponent;
    return frame(
      <div className={`p-8 text-center ${className}`}>
        <div className="text-muted-foreground">
          <p className="font-medium">{emptyMessage ?? t('dataTable.noDataFound')}</p>
        </div>
      </div>,
    );
  }

  return frame(
    <div className={`space-y-2 ${className}`}>
      {/* Data Table Content */}
      <div className="relative">
        <div className={`space-y-2 transition-opacity ${isPageTransitioning ? 'opacity-50' : ''}`}>
          {data.items.map((item, index) => {
            const itemIdentifier = (item as any).id
              ?? (item as any).address
              ?? (item as any).hash
              ?? JSON.stringify(item);
            const rowKey = `${params.page ?? data.meta?.currentPage ?? 1}-${itemIdentifier}-${index}`;
            return (
              <div key={rowKey}>
                {renderRow({ item, index })}
              </div>
            );
          })}
        </div>

        {isPageTransitioning && (
          <div className="absolute inset-0 flex items-center justify-center">
            {fetchingOverlayComponent || (
              <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/60 px-4 py-2 text-sm text-white shadow-lg backdrop-blur-sm">
                <Spinner className="h-4 w-4" />
                <span>{t('dataTable.loadingPage')}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pagination */}
      {showPagination && data?.meta && (
        <DataTablePagination
          meta={data.meta}
          onPageChange={handlePageChange}
          isLoading={isTableLoading}
        />
      )}
    </div>,
  );
};
