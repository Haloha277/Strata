import { motion } from 'motion/react';
import { Clock, FolderOpen, Globe, Home, Share2, User } from 'lucide-react';
import type { NavTab } from '../types/storage';

interface BottomDockProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  labels: {
    home: string;
    files: string;
    global: string;
    shared: string;
    recent: string;
    profile: string;
  };
  sharedCount?: number;
}

const ITEMS: Array<{ id: NavTab; icon: typeof Home; key: keyof BottomDockProps['labels'] }> = [
  { id: 'home', icon: Home, key: 'home' },
  { id: 'files', icon: FolderOpen, key: 'files' },
  { id: 'global', icon: Globe, key: 'global' },
  { id: 'shared', icon: Share2, key: 'shared' },
  { id: 'recent', icon: Clock, key: 'recent' },
  { id: 'profile', icon: User, key: 'profile' },
];

export function BottomDock({ activeTab, onSelectTab, labels, sharedCount = 0 }: BottomDockProps) {
  return (
    <>
      {/* Desktop & Tablet Floating Bottom Dock */}
      <nav
        aria-label="Primary navigation"
        className="hidden md:flex fixed bottom-5 left-1/2 -translate-x-1/2 z-40 items-center gap-1 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white/92 dark:bg-[#111827]/92 backdrop-blur-md p-1.5 shadow-xl shadow-slate-900/8 dark:shadow-black/40"
      >
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex items-center gap-2 rounded-xl px-3.5 lg:px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                active
                  ? 'text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="desktop-bottom-dock-active"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  className="absolute inset-0 rounded-xl bg-blue-600 dark:bg-blue-600 shadow-sm"
                />
              )}
              <Icon className="relative z-10 h-4 w-4 shrink-0" />
              <span className="relative z-10">{labels[item.key]}</span>
              {item.id === 'shared' && sharedCount > 0 && (
                <span
                  className={`relative z-10 text-xs tabular-nums font-mono ${
                    active ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {sharedCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-6 h-16 items-center">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center min-h-[44px] py-1.5 px-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
                  active
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className={`h-5 w-5 shrink-0 ${active ? 'stroke-[2.25]' : ''}`} />
                <span className="mt-1 text-[10px] font-medium tracking-tight truncate max-w-full">
                  {labels[item.key]}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
