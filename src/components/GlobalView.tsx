import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  GalleryHorizontal,
  Globe,
  History,
  LayoutGrid,
  List,
  Lock,
  Search,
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
import type { PublicFileCard } from '../types/storage';
import { FileThumbnail } from './FileThumbnail';
import { GlobalFileActionMenu, type GlobalFileActionType } from './GlobalFileActionMenu';

const RECENT_SEARCH_KEY = 'stratavault_global_recent_searches';
const GLOBAL_VIEW_MODE_KEY = 'stratavault_global_view_mode';

type GlobalViewMode = 'horizontal' | 'grid' | 'list';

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
  const [viewMode, setViewMode] = useState<GlobalViewMode>(() => {
    try {
      const saved = localStorage.getItem(GLOBAL_VIEW_MODE_KEY);
      if (saved === 'horizontal' || saved === 'grid' || saved === 'list') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'horizontal';
  });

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
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const horizontalScrollRef = useRef<HTMLDivElement | null>(null);

  const handleChangeViewMode = (mode: GlobalViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(GLOBAL_VIEW_MODE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  const scrollHorizontal = (direction: 'left' | 'right') => {
    const el = horizontalScrollRef.current;
    if (!el) return;
    const distance = Math.max(260, Math.round(el.clientWidth * 0.75));
    el.scrollBy({
      left: direction === 'left' ? -distance : distance,
      behavior: 'smooth',
    });
  };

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
          category: 'all',
          sort: 'recent_published',
          page: targetPage,
          limit: 36,
          includeDiscovery: false,
        });
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotal(res.total);
        setPage(res.page);
        setHasMore(res.hasMore);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Global public files.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activeQuery]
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

  const showDropdown =
    searchFocused &&
    ((searchInput.trim().length > 0 && suggestions.length > 0) ||
      (searchInput.trim().length === 0 && recentSearches.length > 0));

  return (
    <div className="space-y-6">
      {/* Global Header & Controls */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Global
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Public files shared by the community ·{' '}
                <span className="font-mono tabular-nums">
                  {total} file{total === 1 ? '' : 's'}
                </span>
              </p>
            </div>
          </div>

          {/* All indicator + View Switcher */}
          <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
            <span className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0">
              All
            </span>

            <div
              role="group"
              aria-label="Global view mode"
              className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-1"
            >
              <button
                type="button"
                onClick={() => handleChangeViewMode('horizontal')}
                aria-label="Horizontal side-by-side view"
                aria-pressed={viewMode === 'horizontal'}
                className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'horizontal'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <GalleryHorizontal className="h-3.5 w-3.5" />
                <span>Side</span>
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode('grid')}
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Grid</span>
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode('list')}
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>List</span>
              </button>
            </div>
          </div>
        </div>

        {/* Search Input */}
        <form onSubmit={handleSearchSubmit}>
          <div ref={searchBoxRef} className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={searchInput}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search public files by name, description, or @publisher..."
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
                    <p className="px-2.5 py-1 text-xs font-semibold text-slate-400">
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
                      <span className="text-xs font-semibold text-slate-400">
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
                        className="text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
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
        </form>
      </section>

      {error && (
        <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* All Public Files */}
      <section>
        <div className="flex items-center justify-between gap-3 mb-3.5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {activeQuery ? `Results for “${activeQuery}”` : 'All Files'}
            <span className="ml-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              ({total})
            </span>
          </h2>

          <div className="flex items-center gap-2">
            {activeQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveQuery('');
                }}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Clear search
              </button>
            )}

            {viewMode === 'horizontal' && items.length > 1 && (
              <div className="hidden sm:flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => scrollHorizontal('left')}
                  aria-label="Scroll left"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollHorizontal('right')}
                  aria-label="Scroll right"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {loading ? (
          viewMode === 'horizontal' ? (
            <div className="flex flex-row gap-3.5 overflow-x-auto pb-2 no-scrollbar">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="w-[250px] sm:w-[276px] h-64 shrink-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] animate-pulse p-4"
                />
              ))}
            </div>
          ) : viewMode === 'list' ? (
            <div className="space-y-2.5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="h-16 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="h-64 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] animate-pulse p-4"
                />
              ))}
            </div>
          )
        ) : items.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-12 text-center">
            <Globe className="h-10 w-10 text-slate-400 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {activeQuery ? 'No matching public files found' : 'No public files published yet'}
            </h3>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              {activeQuery
                ? 'Try adjusting your search keywords.'
                : 'Files you upload are private by default. Open any file’s menu in My Files and choose “Publish to Global” to share it here.'}
            </p>
          </div>
        ) : (
          <>
            {viewMode === 'horizontal' && (
              <div
                ref={horizontalScrollRef}
                className="flex flex-row items-stretch gap-3.5 overflow-x-auto snap-x snap-mandatory pb-3"
              >
                {items.map((file) => (
                  <div
                    key={file.fileId}
                    className="w-[250px] sm:w-[276px] shrink-0 snap-start flex"
                  >
                    <PublicFileCardItem
                      file={file}
                      isOwner={file.ownerId === currentUserUid}
                      onOpenDetails={onOpenDetails}
                      onViewPublisher={onViewPublisher}
                      onAction={onAction}
                      className="w-full"
                    />
                  </div>
                ))}
              </div>
            )}

            {viewMode === 'grid' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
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
            )}

            {viewMode === 'list' && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                {items.map((file) => (
                  <PublicFileRowItem
                    key={file.fileId}
                    file={file}
                    isOwner={file.ownerId === currentUserUid}
                    onOpenDetails={onOpenDetails}
                    onViewPublisher={onViewPublisher}
                    onAction={onAction}
                  />
                ))}
              </div>
            )}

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

function PublicFileCardItem({
  file,
  isOwner,
  onOpenDetails,
  onViewPublisher,
  onAction,
  className = '',
}: {
  file: PublicFileCard;
  isOwner: boolean;
  onOpenDetails: (file: PublicFileCard) => void;
  onViewPublisher: (identifier: string) => void;
  onAction: (action: GlobalFileActionType, file: PublicFileCard) => void;
  className?: string;
}) {
  return (
    <article
      onClick={() => onOpenDetails(file)}
      className={`group cursor-pointer rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-400 dark:hover:border-blue-600 p-4 flex flex-col justify-between gap-3.5 transition-colors ${className}`}
    >
      <div className="space-y-3">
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
              {` · ${formatBytes(file.size)}`}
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
          <span aria-hidden="true">·</span>
          <span>{formatRelativeOrDate(file.publishedAt || file.updatedAt)}</span>
        </span>
      </div>
    </article>
  );
}

function PublicFileRowItem({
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
      className="cursor-pointer flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <FileThumbnail
          file={file}
          size="sm"
          directThumbUrl={file.passwordProtected ? null : file.thumbnailUrl}
          locked={file.passwordProtected}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {file.name}
            </h3>
            {file.passwordProtected && (
              <Lock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
            )}
          </div>

          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{formatCategoryLabel(file.category)}</span>
            {file.extension && (
              <>
                <span aria-hidden="true">·</span>
                <span>.{file.extension}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{formatBytes(file.size)}</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onViewPublisher(file.publisher.username || file.publisher.uid);
              }}
              className="font-sans font-medium text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 truncate"
            >
              @{file.publisher.username}
            </button>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <span className="hidden sm:inline-flex items-center gap-1.5 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
          <Download className="h-3.5 w-3.5" />
          {file.downloadCount}
        </span>
        <GlobalFileActionMenu file={file} isOwner={isOwner} onAction={onAction} />
      </div>
    </article>
  );
}
