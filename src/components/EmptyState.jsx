import React from 'react';

/**
 * EmptyState: the one look for "nothing here" messages across the site
 * (no results, nothing yet, empty lists). A rounded box with a dashed light
 * gray border, a centered bold title, a muted line under it, and room for
 * buttons or links (Clear filters, Browse courses...) inside the box.
 *
 *   <EmptyState title="No courses match that search" subtitle="Try a different word.">
 *     <button ...>Clear filters</button>
 *   </EmptyState>
 *
 * compact: less padding, for empty lists inside a card or an admin panel.
 * icon: optional element shown in a soft gray circle above the title.
 */
const EmptyState = ({ title, subtitle, icon, children, compact = false, className = '' }) => (
  <div
    className={`text-center px-6 ${compact ? 'py-8' : 'py-16'} border border-dashed border-gray-300 rounded-2xl ${className}`}
  >
    {icon && (
      <div className="w-14 h-14 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3 text-gray-400">
        {icon}
      </div>
    )}
    {title && <p className="font-semibold text-gray-900">{title}</p>}
    {subtitle && <p className="text-sm text-gray-600 mt-1 max-w-md mx-auto">{subtitle}</p>}
    {children && <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{children}</div>}
  </div>
);

export default EmptyState;
