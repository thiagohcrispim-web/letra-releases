import { clsx } from 'clsx'
import { ReactNode, ButtonHTMLAttributes, forwardRef } from 'react'

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'selected' | 'outline' | 'accent' | 'danger'
  size?: 'sm' | 'md'
  removable?: boolean
  onRemove?: () => void
  leftIcon?: ReactNode
  rightIcon?: ReactNode
  label: string
}

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(
  (
    {
      variant = 'default',
      size = 'md',
      removable = false,
      onRemove,
      leftIcon,
      rightIcon,
      label,
      className,
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const variants = {
      default: 'bg-bg-hover text-fg border border-border hover:bg-bg-active',
      selected: 'bg-accent-muted text-accent border border-accent',
      outline: 'bg-transparent text-fg border border-border hover:bg-bg-hover',
      accent: 'bg-accent text-accent-fg hover:bg-accent-hover',
      danger: 'bg-danger-muted text-danger border border-danger hover:bg-danger-muted/80',
    }

    const sizes = {
      sm: 'px-2 py-0.5 text-xs gap-1',
      md: 'px-3 py-1 text-sm gap-1.5',
    }

    const handleRemove = (e: React.MouseEvent) => {
      e.stopPropagation()
      onRemove?.()
    }

    return (
      <button
        ref={ref}
        className={clsx(
          'inline-flex items-center font-medium rounded-full transition-fast',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
          variants[variant],
          sizes[size],
          className
        )}
        disabled={disabled}
        {...props}
      >
        {leftIcon}
        <span>{label}</span>
        {rightIcon}
        {removable && !disabled && (
          <button
            type="button"
            onClick={handleRemove}
            className="flex-shrink-0 p-0.5 rounded-full hover:bg-black/10 hover:bg-white/10 transition-fast"
            aria-label={`Remover ${label}`}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
        {children}
      </button>
    )
  }
)

Chip.displayName = 'Chip'