import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from './Icons'

export function PageBack({ fallback, className = '' }: { fallback: string; className?: string }) {
  const navigate = useNavigate()
  return (
    <button type="button" onClick={() => {
      if (window.history.state?.idx > 0) navigate(-1)
      else navigate(fallback, { replace: true })
    }} className={`focusable inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-semibold text-ink-2 hover:bg-surface hover:text-ink ${className}`}>
      <ChevronLeft className="h-4 w-4" /> Back
    </button>
  )
}
