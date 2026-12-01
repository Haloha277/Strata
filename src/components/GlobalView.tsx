import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Clock,
  Download,
  Flame,
  Globe,
  History,
  Lock,
  Search,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  formatBytes,
  formatCategoryLabel,
  formatRelativeOrDate,
} from '../lib/fileUtils';
import {
  fetchGlobalDiscovery,
  fetchGlobalSuggestions,
} from '../services/storageApi';
import type {
  FileCategory,
  GlobalDiscoveryResponse,
  GlobalSortOption,
  PublicFileCard,
} from '../types/storage';
import { FileThumbnail } from './FileThumbnail';
import { GlobalFileActionMenu, type GlobalFileActionType } from './GlobalFileActionMenu';

const RECENT_SEARCH_KEY = 'stratavault_global_recent_searches';

const CATEGORY_TABS: Array<{ id: FileCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'documents', label: 'Documents' },
  { id: 'images', label: 'Images' },
  { id: 'videos', label: 'Videos' },
  { id: 'audio', label: 'Audio' },
  { id: 'archives', label: 'Archives' },
  { id: 'software', label: 'Software' },
  { id: 'code', label: 'Code' },
  { id: 'other', label: 'Other' },
];

interface GlobalViewProps {
  currentUserUid: string;
  refreshSignal: number;
  onOpenDetails: (file: PublicFileCard) => void;
  onViewPublisher: (identifier: string) => void;
  onAction: (action: GlobalFileActionType, file: PublicFileCard) => void;
}

export function GlobalView({
  currentUserUid,
  refreshSignal,
  onOpenDetails,
  onViewPublisher,
  onAction,
}: GlobalViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [category, setCategory] = useState<FileCategory | 'all'>('all');
  const [sort, setSort] = useState<GlobalSortOption>('recent_published');
  const [filtersExpanded, setFiltersExpanded] = useState(false);

  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_SEARCH_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 6).map(String) : [];
    } catch {
      return [];
    }
  });

  const [items, setItems] = useState<PublicFileCard[]>([]);
  const [discovery, setDiscovery] = useState<GlobalDiscoveryResponse['discovery'] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  const saveRecentSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const loadPage = useCallback(
    async (targetPage: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const res = await fetchGlobalDiscovery({
          q: activeQuery,
          category,
          sort,
          page: targetPage,
          limit: 18,
          includeDiscovery: !append && targetPage === 1,
        });
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotal(res.total);
        setPage(res.page);
        setHasMore(res.hasMore);
        if (res.discovery) {
          setDiscovery(res.discovery);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Global discovery files.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activeQuery, category, sort]
  );

  useEffect(() => {
    void loadPage(1, false);
  }, [loadPage, refreshSignal]);

  // Debounced search query + suggestions
  useEffect(() => {
    const timer = setTimeout(() => {
      setActiveQuery(searchInput.trim());
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setSuggestions([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void fetchGlobalSuggestions(trimmed).then((list) => {
        if (active) setSuggestions(list);
      });
    }, 160);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchInput]);

  // Close suggestions dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = searchInput.trim();
    setActiveQuery(clean);
    if (clean) saveRecentSearch(clean);
    setSearchFocused(false);
  };

  const applySuggestion = (term: string) => {
    setSearchInput(term);
    setActiveQuery(term);
    saveRecentSearch(term);
    setSearchFocused(false);
  };

  const isDefaultBrowse = activeQuery === '' && category === 'all';
  const showDropdown =
    searchFocused &&
    ((searchInput.trim().length > 0 && suggestions.length > 0) ||
      (searchInput.trim().length === 0 && recentSearches.length > 0));

  return (
    <div className="space-y-8">
      {/* Global Header */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-7 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <Globe className="h-5 w-5" />
              </div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Global Discovery
              </h1>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
              Browse files explicitly published as <span className="font-medium text-slate-700 dark:text-slate-200">Public</span> by creators on StrataVault. Private and unlisted files never appear here.
            </p>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            <span className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3.5 py-2">
              {discovery?.totalPublicFiles ?? total} public file{(discovery?.totalPublicFiles ?? total) === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {/* Search & Filter Row */}
        <form onSubmit={handleSearchSubmit} className="flex flex-col md:flex-row gap-3">
          <div ref={searchBoxRef} className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={searchInput}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search public files by name, description, extension, or @publisher..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 pl-10 pr-9 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveQuery('');
                }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            {/* Suggestions / Recent Search Dropdown */}
            {showDropdown && (
              <div className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-xl p-2 space-y-1">
                {searchInput.trim().length > 0 ? (
                  <>
                    <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                      Suggestions
                    </p>
                    {suggestions.map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => applySuggestion(sug)}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{sug}</span>
                      </button>
                    ))}
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between px-2.5 py-1">
                      <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                        Recent Searches
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRecentSearches([]);
                          try {
                            localStorage.removeItem(RECENT_SEARCH_KEY);
                          } catch {
                            // ignore
                          }
                        }}
                        className="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        Clear
                      </button>
                    </div>
                    {recentSearches.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => applySuggestion(term)}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <History className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{term}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative flex items-center">
              <ArrowDownUp className="h-3.5 w-3.5 text-slate-400 absolute left-3 pointer-events-none" />
              <select
                aria-label="Sort public files"
                value={sort}
                onChange={(e) => setSort(e.target.value as GlobalSortOption)}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-8 pr-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="recent_published">Recently Published</option>
                <option value="recent_updated">Recently Updated</option>
                <option value="most_downloaded">Most Downloaded</option>
                <option value="most_popular">Most Popular</option>
                <option value="name_asc">Name (A–Z)</option>
                <option value="name_desc">Name (Z–A)</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setFiltersExpanded((v) => !v)}
              aria-expanded={filtersExpanded}
              className={`min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors ${
                filtersExpanded || category !== 'all'
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filters
            </button>
          </div>
        </form>

        {/* Category Filter Tabs */}
        <div
          className={`flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar ${
            filtersExpanded ? 'pt-1' : ''
          }`}
        >
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Discovery Sections (Trending, Recently Published, Popular, Recently Updated) */}
      {isDefaultBrowse && discovery && discovery.totalPublicFiles > 0 && (
        <div className="space-y-8">
          {/* Trending & Popular Rows */}
          {discovery.trending.length > 0 && (
            <DiscoveryStrip
              title="Trending Files"
              icon={TrendingUp}
              files={discovery.trending}
              currentUserUid={currentUserUid}
              onOpenDetails={onOpenDetails}
              onViewPublisher={onViewPublisher}
              onAction={onAction}
            />
          )}

          {discovery.recentlyPublished.length > 0 && (
            <DiscoveryStrip
              title="Recently Published"
              icon={Clock}
              files={discovery.recentlyPublished}
              currentUserUid={currentUserUid}
              onOpenDetails={onOpenDetails}
              onViewPublisher={onViewPublisher}
              onAction={onAction}
            />
          )}

          {discovery.popular.length > 0 && (
            <DiscoveryStrip
              title="Popular Files"
              icon={Flame}
              files={discovery.popular}
              currentUserUid={currentUserUid}
              onOpenDetails={onOpenDetails}
              onViewPublisher={onViewPublisher}
              onAction={onAction}
            />
          )}

          {discovery.recentlyUpdated.length > 0 && (
            <DiscoveryStrip
              title="Recently Updated"
              icon={Clock}
              files={discovery.recentlyUpdated}
              currentUserUid={currentUserUid}
              onOpenDetails={onOpenDetails}
              onViewPublisher={onViewPublisher}
              onAction={onAction}
            />
          )}
        </div>
      )}

      {/* Main Directory Grid */}
      <section>
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {activeQuery
              ? `Search Results for “${activeQuery}”`
              : category !== 'all'
              ? `${formatCategoryLabel(category)} Files`
              : 'All Public Files'}
            <span className="ml-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              ({total})
            </span>
          </h2>

          {(activeQuery || category !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setActiveQuery('');
                setCategory('all');
              }}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Reset filters
            </button>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-64 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] animate-pulse p-5"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-12 text-center">
            <Globe className="h-10 w-10 text-slate-400 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {activeQuery || category !== 'all'
                ? 'No matching public files found'
                : 'No public files published yet'}
            </h3>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              {activeQuery || category !== 'all'
                ? 'Try adjusting your search keywords or switching to another category.'
                : 'Files you upload are private by default. Open any file’s menu in My Files and choose “Publish to Global” to share it with the community.'}
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {items.map((file) => (
                <PublicFileCardItem
                  key={file.fileId}
                  file={file}
                  isOwner={file.ownerId === currentUserUid}
                  onOpenDetails={onOpenDetails}
                  onViewPublisher={onViewPublisher}
                  onAction={onAction}
                />
              ))}
            </div>

            {hasMore && (
              <div className="mt-6 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadPage(page + 1, true)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 px-5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
                >
                  {loadingMore ? 'Loading more...' : 'Load More Public Files'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function DiscoveryStrip({
  title,
  icon: Icon,
  files,
  currentUserUid,
  onOpenDetails,
  onViewPublisher,
  onAction,
}: {
  title: string;
  icon: typeof TrendingUp;
  files: PublicFileCard[];
  currentUserUid: string;
  onOpenDetails: (file: PublicFileCard) => void;
  onViewPublisher: (identifier: string) => void;
  onAction: (action: GlobalFileActionType, file: PublicFileCard) => void;
}) {
  return (
    <section>
      <div className="flex items-center gap-2 mb-3">
        <Icon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {files.slice(0, 4).map((file) => (
          <PublicFileCardItem
            key={`${title}-${file.fileId}`}
            file={file}
            isOwner={file.ownerId === currentUserUid}
            onOpenDetails={onOpenDetails}
            onViewPublisher={onViewPublisher}
            onAction={onAction}
          />
        ))}
      </div>
    </section>
  );
}

function PublicFileCardItem({
  file,
  isOwner,
  onOpenDetails,
  onViewPublisher,
  onAction,
}: {
  file: PublicFileCard;
  isOwner: boolean;
  onOpenDetails: (file: PublicFileCard) => void;
  onViewPublisher: (identifier: string) => void;
  onAction: (action: GlobalFileActionType, file: PublicFileCard) => void;
}) {
  return (
    <article
      onClick={() => onOpenDetails(file)}
      className="group cursor-pointer rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-400 dark:hover:border-blue-600 p-4 flex flex-col justify-between gap-3.5 transition-colors"
    >
      <div className="space-y-3.5">
        <FileThumbnail
          file={file}
          size="md"
          directThumbUrl={file.passwordProtected ? null : file.thumbnailUrl}
          locked={file.passwordProtected}
        />

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {file.name}
              </h3>
              {file.passwordProtected && (
                <Lock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
              )}
            </div>

            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
              {formatCategoryLabel(file.category)}
              {file.extension ? ` · .${file.extension}` : ''}
              {` · ${formatBytes(file.size)} · Public`}
            </p>
          </div>

          <GlobalFileActionMenu file={file} isOwner={isOwner} onAction={onAction} />
        </div>

        {file.description && (
          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
            {file.description}
          </p>
        )}
      </div>

      <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onViewPublisher(file.publisher.username || file.publisher.uid);
          }}
          className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 font-medium truncate"
        >
          <span className="truncate">@{file.publisher.username}</span>
        </button>

        <span className="inline-flex items-center gap-2 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
          <span className="inline-flex items-center gap-1">
            <Download className="h-3 w-3" />
            {file.downloadCount}
          </span>
          <span>·</span>
          <span>{formatRelativeOrDate(file.publishedAt || file.updatedAt)}</span>
        </span>
      </div>
    </article>
  );
}
