import clsx from 'clsx';
import React from 'react';
import { isCaselessUILang } from '@/utils/lang';

type SectionTitleProps<T extends React.ElementType = 'h3'> = {
  /** Element/component to render. Defaults to `<h3>` for section dividers;
   *  pass `'label'` for form-field titles, `'div'`/`'span'` if no semantic
   *  heading is wanted. */
  as?: T;
  children: React.ReactNode;
  className?: string;
} & Omit<React.ComponentPropsWithoutRef<T>, 'as' | 'children' | 'className'>;

/**
 * Shared section title for settings panels and grouped lists.
 * Cased scripts use tracking for hierarchy. Caseless scripts get slightly
 * larger glyphs instead, so section names remain readable on tablets.
 *
 * No margin is baked in — callers control spacing via `className` (typical
 * values: `mb-2` for top-of-section, no margin when the parent uses
 * `space-y-*`).
 */
function SectionTitle<T extends React.ElementType = 'h3'>({
  as,
  children,
  className,
  ...rest
}: SectionTitleProps<T>) {
  const Tag = (as ?? 'h3') as React.ElementType;
  return (
    <Tag
      className={clsx(
        'ps-4 text-base-content/75 font-semibold',
        isCaselessUILang() ? 'text-[0.95em]' : 'text-[0.875em] tracking-wide',
        className,
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export default SectionTitle;
