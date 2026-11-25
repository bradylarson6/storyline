type P = { className?: string; strokeWidth?: number }
const base = 'w-[22px] h-[22px]'

export const HomeIcon = ({ className = base, strokeWidth = 1.8 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
  </svg>
)
export const SearchIcon = ({ className = base, strokeWidth = 1.8 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round">
    <circle cx="11" cy="11" r="7" /><path d="m16.5 16.5 4 4" />
  </svg>
)
export const CompassIcon = ({ className = base, strokeWidth = 1.8 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5.2-5.2 2 2-5.2z" />
  </svg>
)
export const RouteIcon = ({ className = base, strokeWidth = 1.8 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="6" r="2.5" />
    <path d="M8.5 18h5a4 4 0 0 0 0-8h-3a4 4 0 0 1 0-8h4.5" transform="translate(0 2)" />
  </svg>
)
export const LibraryIcon = ({ className = base, strokeWidth = 1.8 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="16" rx="1" />
    <path d="m17.2 5.3 3.4 14.1" />
  </svg>
)
export const PlayIcon = ({ className = 'w-4 h-4' }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z" /></svg>
)
export const PlusIcon = ({ className = base, strokeWidth = 1.9 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
)
export const ChevronIcon = ({ className = 'w-4 h-4', strokeWidth = 2 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
)
export const FilterIcon = ({ className = base, strokeWidth = 1.8 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round">
    <path d="M4 7h16M7 12h10M10 17h4" />
  </svg>
)
export const CheckIcon = ({ className = 'w-4 h-4', strokeWidth = 2.2 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"><path d="m5 13 4 4L19 7" /></svg>
)
export const BookIcon = ({ className = base, strokeWidth = 1.8 }: P) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H19v16H5.5A1.5 1.5 0 0 1 4 18.5z" /><path d="M8 4v16" />
  </svg>
)
