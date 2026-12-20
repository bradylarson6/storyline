import { createPortal } from 'react-dom'
import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
} from 'react'
import type { ReactNode } from 'react'
import { initials, slugHue } from '@/lib/format'
import { CheckIcon, CloseIcon, SpinnerIcon, ChevronDown } from './Icons'

/* ------------------------------- Cover ---------------------------------- */

type CoverProps = {
  src?: string | null
  title: string
  slug: string
  /** 'poster' = 2:3 comic/book proportion (the default everywhere). */
  shape?: 'poster' | 'wide' | 'square'
  className?: string
  /** Shown bottom-left on top of generated covers only. */
  badge?: string | null
  eager?: boolean
}

/**
 * Real artwork when we have a verified ISBN, otherwise a generated
 * typographic cover. We never fabricate artwork, and the generated cover is
 * designed to look deliberate rather than broken.
 */
export function Cover({
  src, title, slug, shape = 'poster', className = '', badge, eager,
}: CoverProps) {
  const [failed, setFailed] = useState(false)
  const showImg = Boolean(src) && !failed
  const hue = slugHue(slug)
  const ratio = shape === 'wide' ? '16 / 9' : shape === 'square' ? '1 / 1' : '2 / 3'

  return (
    <div
      className={`relative overflow-hidden rounded-[10px] bg-surface ring-1 ring-inset ring-white/[0.06] ${className}`}
      style={{ aspectRatio: ratio }}
    >
      {showImg ? (
        <img
          src={src!}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <div
          className="absolute inset-0 flex flex-col justify-between p-2.5"
          style={{
            background:
              `radial-gradient(130% 100% at 12% 0%, hsl(${hue} 42% 22%) 0%, hsl(${(hue + 28) % 360} 38% 11%) 55%, #0c0c10 100%)`,
          }}
        >
          <span
            className="font-extrabold leading-none tracking-tighter text-white/[0.13]"
            style={{ fontSize: shape === 'wide' ? '3.2rem' : '2.1rem' }}
          >
            {initials(title)}
          </span>
          <span className="line-clamp-4 text-[11px] font-semibold leading-tight text-white/75">
            {title}
          </span>
          {badge ? (
            <span className="absolute right-2 top-2 rounded bg-black/45 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white/60 backdrop-blur">
              {badge}
            </span>
          ) : null}
        </div>
      )}
    </div>
  )
}

/* ------------------------------ Progress -------------------------------- */

export function ProgressBar({ value, className = '' }: { value: number; className?: string }) {
  return (
    <div className={`h-[3px] w-full overflow-hidden rounded-full bg-white/10 ${className}`}>
      <div
        className="h-full rounded-full bg-progress transition-[width] duration-500 ease-out"
        style={{ width: `${Math.max(value > 0 ? 4 : 0, value)}%` }}
      />
    </div>
  )
}

export function ProgressRing({
  value, size = 38, stroke = 3, children,
}: { value: number; size?: number; stroke?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.11)" strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--progress)"
          strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c - (c * Math.min(100, value)) / 100}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span className="absolute text-[10px] font-bold tabular-nums text-ink-2">{children}</span>
    </div>
  )
}

/* -------------------------------- Chips --------------------------------- */

export function Chip({
  children, onRemove, onClick, active, tone = 'default', className = '',
}: {
  children: ReactNode
  onRemove?: () => void
  onClick?: () => void
  active?: boolean
  tone?: 'default' | 'exclude' | 'accent'
  className?: string
}) {
  const toneCls =
    tone === 'exclude'
      ? 'border-red-500/35 bg-red-500/10 text-red-200'
      : active
        ? 'border-accent/60 bg-accent/15 text-ink'
        : 'border-line-hi bg-surface text-ink-2 hover:bg-surface-hi hover:text-ink'
  const Tag = onClick ? 'button' : 'span'
  return (
    <Tag
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`focusable inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors sm:min-h-0 sm:px-3 ${toneCls} ${className}`}
    >
      {children}
      {onRemove ? (
        <button
          type="button"
          aria-label="Remove filter"
          onClick={(e) => { e.stopPropagation(); onRemove() }}
          className="-my-2 -mr-1.5 ml-0.5 grid h-7 w-7 place-items-center rounded-full text-ink-3 hover:bg-white/10 hover:text-ink sm:-my-0 sm:-mr-1 sm:h-4 sm:w-4"
        >
          <CloseIcon className="h-3 w-3" strokeWidth={2.4} />
        </button>
      ) : null}
    </Tag>
  )
}

/** Small factual label — status, media kind, continuity. Never a rating. */
export function Tag({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center rounded border border-line bg-white/[0.03] px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-ink-3 ${className}`}>
      {children}
    </span>
  )
}

/** Shown wherever the catalog is honest about not knowing something. */
export function Unknown({ children = 'Unknown' }: { children?: ReactNode }) {
  return <span className="text-ink-3 italic">{children}</span>
}

/* ------------------------------- Buttons -------------------------------- */

type BtnProps = {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  disabled?: boolean
  busy?: boolean
  className?: string
  type?: 'button' | 'submit'
  title?: string
}

export function Button({
  children, onClick, variant = 'secondary', size = 'md',
  disabled, busy, className = '', type = 'button', title,
}: BtnProps) {
  const v = {
    primary: 'bg-accent text-white hover:bg-accent-hi active:scale-[0.985]',
    secondary: 'bg-surface text-ink border border-line-hi hover:bg-surface-hi',
    ghost: 'text-ink-2 hover:bg-white/[0.06] hover:text-ink',
    danger: 'bg-red-600/15 text-red-200 border border-red-500/30 hover:bg-red-600/25',
  }[variant]
  const s = {
    sm: 'h-10 px-3.5 text-[12.5px] rounded-lg gap-1.5 sm:h-8 sm:px-3',
    md: 'h-10 px-4 text-[13.5px] rounded-xl gap-2',
    lg: 'h-12 px-5 text-[15px] rounded-xl gap-2',
  }[size]
  return (
    <button
      type={type} onClick={onClick} disabled={disabled || busy} title={title}
      className={`focusable inline-flex select-none items-center justify-center font-semibold transition-all duration-150 disabled:pointer-events-none disabled:opacity-45 ${v} ${s} ${className}`}
    >
      {busy ? <SpinnerIcon /> : null}
      {children}
    </button>
  )
}

export function IconButton({
  children, onClick, label, className = '', active,
}: { children: ReactNode; onClick?: () => void; label: string; className?: string; active?: boolean }) {
  return (
    <button
      type="button" onClick={onClick} aria-label={label} title={label}
      className={`focusable grid h-10 w-10 place-items-center rounded-full transition-colors ${
        active ? 'bg-accent/15 text-accent' : 'text-ink-2 hover:bg-white/[0.07] hover:text-ink'
      } ${className}`}
    >
      {children}
    </button>
  )
}

/* ---------------------------- Checkbox / switch -------------------------- */

export function Checkbox({
  checked, onChange, label, count, tone = 'include',
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: ReactNode
  count?: number | null
  tone?: 'include' | 'exclude'
}) {
  return (
    <label className="flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2 py-[11px] sm:py-[7px] hover:bg-white/[0.04] has-[:focus-visible]:outline has-[:focus-visible]:outline-1 has-[:focus-visible]:outline-accent">
      <span
        className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors ${
          checked
            ? tone === 'exclude'
              ? 'border-red-500 bg-red-500 text-white'
              : 'border-accent bg-accent text-white'
            : 'border-line-hi bg-transparent text-transparent'
        }`}
      >
        {tone === 'exclude' && checked
          ? <CloseIcon className="h-3 w-3" strokeWidth={3} />
          : <CheckIcon className="h-3 w-3" strokeWidth={3} />}
      </span>
      <input
        type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        className="sr-only"
      />
      <span className="min-w-0 flex-1 break-words text-[13.5px] leading-snug text-ink-2">{label}</span>
      {count != null ? (
        <span className="shrink-0 text-[11.5px] tabular-nums text-ink-3">{count}</span>
      ) : null}
    </label>
  )
}

export function Switch({
  checked, onChange, label, hint,
}: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-2.5">
      <span className="min-w-0">
        <span className="block text-[14px] font-medium text-ink">{label}</span>
        {hint ? <span className="mt-0.5 block text-[12.5px] leading-snug text-ink-3">{hint}</span> : null}
      </span>
      <button
        type="button" role="switch" aria-checked={checked} aria-label={label}
        onClick={() => onChange(!checked)}
        className={`focusable relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors ${
          checked ? 'bg-accent' : 'bg-white/14'
        }`}
      >
        <span
          className="absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-[left] duration-200 ease-out"
          style={{ left: checked ? 21 : 3 }}
        />
      </button>
    </label>
  )
}

/* ----------------------------- Disclosure ------------------------------- */

export function Disclosure({
  title, children, defaultOpen = false, right,
}: { title: ReactNode; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <div className="border-b border-line last:border-0">
      <button
        type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id}
        className="focusable flex w-full items-center gap-2 py-3 text-left"
      >
        <ChevronDown className={`h-4 w-4 shrink-0 text-ink-3 transition-transform duration-200 ${open ? '' : '-rotate-90'}`} />
        <span className="flex-1 text-[13px] font-semibold uppercase tracking-wide text-ink-2">{title}</span>
        {right}
      </button>
      {open ? <div id={id} className="pb-3">{children}</div> : null}
    </div>
  )
}

/* -------------------------------- Sheet --------------------------------- */

/** Bottom sheet on mobile, centred panel on desktop. */
export function Sheet({
  open, onClose, title, children, footer, wide,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  const onDismiss = useRef(onClose)
  onDismiss.current = onClose
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    const dialog = panel.current
    const frame = requestAnimationFrame(() => {
      if (dialog && !dialog.contains(document.activeElement)) dialog.focus()
    })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onDismiss.current(); return }
      if (event.key !== 'Tab' || !dialog) return
      const candidates = [...dialog.querySelectorAll<HTMLElement>('button, select, input, textarea, a[href], [tabindex="0"]')]
        .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length)
      const first = candidates[0]
      const last = candidates[candidates.length - 1]
      if (!first || !last) { event.preventDefault(); dialog.focus(); return }
      if (!candidates.includes(document.activeElement as HTMLElement) || document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault()
        const target = event.shiftKey ? last : first
        target.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [open])

  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
      <div
        className="absolute inset-0 animate-[fade_.18s_ease-out] bg-black/70 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className={`relative flex max-h-[88dvh] w-full flex-col overflow-hidden outline-none rounded-t-2xl border border-line-hi bg-elev shadow-lift animate-[sheet_.26s_cubic-bezier(.16,1,.3,1)] sm:rounded-2xl ${
          wide ? 'sm:max-w-2xl' : 'sm:max-w-md'
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5">
          <h2 id={titleId} className="text-[15px] font-bold">{title}</h2>
          <IconButton label="Close" onClick={onClose} className="h-8 w-8">
            <CloseIcon className="h-[18px] w-[18px]" />
          </IconButton>
        </div>
        {/* overscroll-contain: without it, flicking past the end of a sheet on
            iOS scrolls the page underneath and the sheet appears to jam. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">{children}</div>
        {footer ? (
          <div className="flex justify-end gap-2 border-t border-line bg-bg/40 px-4 py-3 pb-safe sm:pb-3">{footer}</div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}

/* -------------------------------- Toast --------------------------------- */

type Toast = { id: number; msg: string; tone: 'ok' | 'err'; undo?: () => void }
const ToastCtx = createContext<{ push: (msg: string, tone?: 'ok' | 'err', undo?: () => void) => void }>({
  push: () => {},
})
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const seq = useRef(0)
  const push = useCallback((msg: string, tone: 'ok' | 'err' = 'ok', undo?: () => void) => {
    const id = ++seq.current
    setItems((x) => [...x.slice(-2), { id, msg, tone, undo }])
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), undo ? 7000 : 3600)
  }, [])
  const value = useMemo(() => ({ push }), [push])
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--safe-b)+72px)] z-[90] flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex max-w-[min(92vw,440px)] items-center gap-3 rounded-xl border px-4 py-2.5 text-[13.5px] font-medium shadow-lift animate-[sheet_.2s_ease-out] ${
              t.tone === 'err'
                ? 'border-red-500/40 bg-red-950/85 text-red-100'
                : 'border-line-hi bg-elev/95 text-ink'
            } backdrop-blur`}
          >
            <span className="min-w-0 flex-1">{t.msg}</span>
            {t.undo ? (
              <button
                type="button"
                onClick={() => { t.undo!(); setItems((x) => x.filter((i) => i.id !== t.id)) }}
                className="shrink-0 font-bold text-accent hover:underline"
              >
                Undo
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

/* --------------------------- Loading / empty ---------------------------- */

export function CoverSkeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton rounded-[10px] ${className}`} style={{ aspectRatio: '2 / 3' }} />
}

export function RailSkeleton({ n = 6 }: { n?: number }) {
  return (
    <div className="rail px-4 lg:px-8">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="w-[118px] shrink-0 sm:w-[136px]">
          <CoverSkeleton />
          <div className="skeleton mt-2 h-3 w-4/5 rounded" />
          <div className="skeleton mt-1.5 h-2.5 w-1/2 rounded" />
        </div>
      ))}
    </div>
  )
}

export function Empty({
  title, body, action, icon,
}: { title: string; body?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-14 text-center">
      {icon ? <div className="mb-4 text-ink-3">{icon}</div> : null}
      <h3 className="text-[16px] font-bold">{title}</h3>
      {body ? <p className="mt-2 text-[13.5px] leading-relaxed text-ink-3">{body}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  )
}

export function ErrorBox({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div className="mx-4 my-6 rounded-xl border border-red-500/25 bg-red-950/25 px-4 py-3.5 lg:mx-8">
      <p className="text-[13.5px] font-semibold text-red-100">Could not load this</p>
      <p className="mt-1 break-words text-[12.5px] leading-relaxed text-red-200/70">{error}</p>
      {retry ? <div className="mt-3"><Button size="sm" onClick={retry}>Try again</Button></div> : null}
    </div>
  )
}

/* ------------------------------ Section head ---------------------------- */

export function SectionHead({
  title, sub, action,
}: { title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4 px-4 lg:px-8">
      <div className="min-w-0">
        <h2 className="truncate text-[17px] font-bold tracking-tight sm:text-[19px]">{title}</h2>
        {sub ? <p className="mt-0.5 truncate text-[12.5px] text-ink-3">{sub}</p> : null}
      </div>
      {action}
    </div>
  )
}
