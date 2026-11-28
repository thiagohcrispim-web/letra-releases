import { clsx } from 'clsx'
import { forwardRef, InputHTMLAttributes } from 'react'

export interface ToggleProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string
  description?: string
  size?: 'sm' | 'md' | 'lg'
}

export const Toggle = forwardRef<HTMLInputElement, ToggleProps>(
  ({ label, description, size = 'md', className, id, ...props }, ref) => {
    const toggleId = id || `toggle-${Math.random().toString(36).slice(2)}`
    const labelId = `${toggleId}-label`
    const descId = `${toggleId}-desc`

    const sizes = {
      sm: 'w-8 h-5',
      md: 'w-11 h-6',
      lg: 'w-14 h-7',
    }

    const thumbSizes = {
      sm: 'w-4 h-4',
      md: 'w-5 h-5',
      lg: 'w-6 h-6',
    }

    const thumbTranslate = {
      sm: 'translate-x-4',
      md: 'translate-x-5',
      lg: 'translate-x-7',
    }

    return (
      <label className={clsx('inline-flex items-start gap-3 cursor-pointer', className)}>
        <div className="relative flex-shrink-0" role="switch" aria-checked={props.checked} aria-labelledby={labelId} aria-describedby={description ? descId : undefined}>
          <input
            ref={ref}
            type="checkbox"
            id={toggleId}
            className="sr-only"
            role="switch"
            aria-checked={props.checked}
            {...props}
          />
          <span
            className={clsx(
              'block rounded-full bg-border transition-fast',
              'checked:bg-accent checked:border-accent',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
              sizes[size]
            )}
            aria-hidden="true"
          >
            <span
              className={clsx(
                'block rounded-full bg-white shadow-sm transition-transform',
                'checked:translate-x-full',
                thumbSizes[size],
                props.checked ? thumbTranslate[size] : 'translate-x-0.5'
              )}
              aria-hidden="true"
            />
          </span>
        </div>
        {(label || description) && (
          <div className="pt-1 min-w-0">
            {label && (
              <span id={labelId} className="block text-sm font-medium text-fg">
                {label}
              </span>
            )}
            {description && (
              <span id={descId} className="block text-xs text-muted mt-0.5">
                {description}
              </span>
            )}
          </div>
        )}
      </label>
    )
  }
)

Toggle.displayName = 'Toggle'