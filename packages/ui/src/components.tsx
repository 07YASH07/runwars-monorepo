import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { useState } from 'react';

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

/**
 * Class names for a button-styled element. Use this for router links so the
 * design system stays independent of any routing library.
 */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra?: string) {
  return cx('sc-btn', `sc-btn--${variant}`, size !== 'md' && `sc-btn--${size}`, extra);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({ variant = 'primary', size = 'md', className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={buttonClass(variant, size, className)} {...rest} />;
}

export function Container({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('sc-container', className)} {...rest} />;
}

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  eyebrow?: string;
  title?: ReactNode;
  lead?: ReactNode;
  /** Heading level for the title; pages use 1 for their main heading. */
  level?: 1 | 2;
}

export function Section({ eyebrow, title, lead, level = 2, className, children, ...rest }: SectionProps) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <section className={cx('sc-section', className)} {...rest}>
      <Container>
        {eyebrow && <div className="sc-section__eyebrow">{eyebrow}</div>}
        {title && <Heading className="sc-section__title">{title}</Heading>}
        {lead && <p className="sc-section__lead">{lead}</p>}
        {children}
      </Container>
    </section>
  );
}

export function Grid({ min = 240, className, style, ...rest }: HTMLAttributes<HTMLDivElement> & { min?: number }) {
  return (
    <div
      className={cx('sc-grid', className)}
      style={{ ...style, ['--sc-grid-min' as string]: `${min}px` } as CSSProperties}
      {...rest}
    />
  );
}

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('sc-card', className)} {...rest} />;
}

export interface StatTileProps {
  label: string;
  value: ReactNode;
  color?: string;
}

export function StatTile({ label, value, color }: StatTileProps) {
  return (
    <div className="sc-stat">
      <div className="sc-stat__value" style={color ? { color } : undefined}>
        {value}
      </div>
      <div className="sc-stat__label">{label}</div>
    </div>
  );
}

export type BadgeTone = 'neutral' | 'success' | 'info' | 'warning';

export function Badge({ tone = 'neutral', className, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return <span className={cx('sc-badge', tone !== 'neutral' && `sc-badge--${tone}`, className)} {...rest} />;
}

export interface AvatarProps {
  name: string;
  src?: string | null;
  size?: number;
  ringColor?: string | null;
}

/** Profile picture with an initial-letter fallback when there is no image or it fails to load. */
export function Avatar({ name, src, size = 40, ringColor }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  const showImage = !!src && !failed;
  return (
    <span
      className="sc-avatar"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.42),
        ...(ringColor ? { ['--sc-avatar-ring' as string]: ringColor } : {}),
      } as CSSProperties}
      aria-hidden={showImage ? undefined : true}
    >
      {showImage ? (
        <img src={src!} alt={`${name}'s profile picture`} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        initial
      )}
    </span>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="sc-loading" role="status">
      <span className="sc-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function Skeleton({ width = '100%', height = 16 }: { width?: number | string; height?: number | string }) {
  return <div className="sc-skeleton" style={{ width, height }} aria-hidden="true" />;
}

export type NoticeTone = 'info' | 'warning' | 'error';

export interface NoticeProps {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}

export function Notice({ tone = 'info', title, children, action }: NoticeProps) {
  return (
    <div className={cx('sc-notice', tone !== 'info' && `sc-notice--${tone}`)} role={tone === 'error' ? 'alert' : undefined}>
      {title && <div className="sc-notice__title">{title}</div>}
      {children}
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}
