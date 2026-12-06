import React from 'react';

interface PageSkeletonProps {
  variant?: 'detail' | 'workspace';
}

/**
 * Quiet surface skeleton shown while lazy route bundles or deep-linked detail records resolve.
 */
export const PageSkeleton: React.FC<PageSkeletonProps> = ({ variant = 'workspace' }) => {
  if (variant === 'detail') {
    return (
      <div
        className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-pulse"
        aria-busy="true"
        aria-label="Loading record details"
      >
        <div className="flex items-center gap-2">
          <div className="h-4 w-20 rounded bg-[#e8e7e2]" />
          <span className="text-[#d5d4ce]">/</span>
          <div className="h-4 w-24 rounded bg-[#e8e7e2]" />
        </div>
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1">
            <div className="h-6 w-72 max-w-full rounded-md bg-[#e8e7e2]" />
            <div className="h-3.5 w-80 max-w-full rounded bg-[#eeede7]" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-20 rounded-full bg-white border border-[#e8e7e2]" />
            <div className="h-8 w-32 rounded-full bg-[#e8e7e2]" />
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden">
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#eeede7]">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="px-6 py-4 space-y-2.5">
                <div className="h-3 w-20 rounded bg-[#eeede7]" />
                <div className="h-4 w-32 rounded bg-[#e8e7e2]" />
              </div>
            ))}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-5 space-y-3">
          <div className="h-4 w-40 rounded bg-[#e8e7e2]" />
          <div className="h-10 w-full rounded-xl bg-[#f5f4f0]" />
          <div className="h-10 w-full rounded-xl bg-[#f5f4f0]" />
          <div className="h-10 w-full rounded-xl bg-[#f5f4f0]" />
        </div>
      </div>
    );
  }

  return (
    <div
      className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-pulse"
      aria-busy="true"
      aria-label="Loading workspace module"
    >
      <div className="flex items-end justify-between gap-4">
        <div className="space-y-2">
          <div className="h-6 w-52 rounded-md bg-[#e8e7e2]" />
          <div className="h-3.5 w-80 max-w-full rounded bg-[#eeede7]" />
        </div>
        <div className="h-8 w-32 rounded-full bg-[#e8e7e2]" />
      </div>
      <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-5 space-y-3">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="h-11 rounded-xl bg-[#f5f4f0]" />
        ))}
      </div>
    </div>
  );
};
