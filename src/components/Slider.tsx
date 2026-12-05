import { clsx } from 'clsx'
import { forwardRef, InputHTMLAttributes, useId } from 'react'

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string
  min: number
  max: number
  step?: number
  valueLabel?: string | ((value: number) => string)
  showValue?: boolean
  marks?: Array<{ value: number; label: string }>
}

export const Slider = forwardRef<HTMLInputElement, SliderProps>(
  (
    {
      label,
      min,
      max,
      step = 1,
      valueLabel,
      showValue = true,
      marks,
      className,
      id,
      disabled,
      ...props
    },
    ref
  ) => {
    const autoId = useId()
    const sliderId = id ?? autoId
    const trackId = `${sliderId}-track`
    const labelId = label ? `${sliderId}-label` : undefined
    const valueId = showValue ? `${sliderId}-value` : undefined

    const percentage = ((props.value as number) - min) / (max - min) * 100

    const handleValueLabel = () => {
      if (!showValue || props.value === undefined) return null
      const val = props.value as number
      if (typeof valueLabel === 'function') return valueLabel(val)
      if (typeof valueLabel === 'string') return valueLabel.replace('{value}', String(val))
      return String(val)
    }

    return (
      <div className={clsx('w-full', className)}>
        {label && (
          <label htmlFor={sliderId} id={labelId} className="block text-sm font-medium text-fg mb-2">
            {label}
          </label>
        )}
        <div className="relative" role="application">
          <div
            id={trackId}
            className="relative h-1.5 bg-border rounded-full"
            aria-hidden="true"
          >
            <div
              className="absolute top-0 left-0 h-full bg-accent rounded-full transition-fast"
              style={{ width: `${percentage}%` }}
              aria-hidden="true"
            />
            {marks?.map((mark) => (
              <div
                key={mark.value}
                className="absolute top-1/2 -translate-y-1/2 w-0.5 h-0.5 bg-border-strong rounded-full"
                style={{ left: `${((mark.value - min) / (max - min)) * 100}%` }}
                aria-hidden="true"
              />
            ))}
          </div>
          <input
            ref={ref}
            type="range"
            id={sliderId}
            min={min}
            max={max}
            step={step}
            className={clsx(
              'absolute inset-0 w-full h-full appearance-none bg-transparent cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 rounded-full',
              'disabled:opacity-50 disabled:cursor-not-allowed'
            )}
            disabled={disabled}
            aria-labelledby={labelId}
            aria-valuetext={handleValueLabel()}
            {...props}
          />
        </div>
        {showValue && (
          <div id={valueId} className="mt-2 text-sm text-muted font-mono tabular-nums" aria-live="polite">
            {handleValueLabel()}
          </div>
        )}
        {marks && (
          <div className="flex justify-between mt-2 text-xs text-subtle" aria-hidden="true">
            {marks.map((mark) => (
              <span key={mark.value}>{mark.label}</span>
            ))}
          </div>
        )}
      </div>
    )
  }
)

Slider.displayName = 'Slider'