import { clsx } from 'clsx'
import { forwardRef, useId } from 'react'
import './toggle.css'

export interface ToggleProps {
  label?: string
  description?: string
  size?: 'sm' | 'md' | 'lg'
  checked?: boolean
  disabled?: boolean
  form?: string
  formAction?: string
  formEncType?: string
  formMethod?: string
  formNoValidate?: boolean
  formTarget?: string
  className?: string
  value?: string
  name?: string
  id?: string
  children?: React.ReactNode
  style?: React.CSSProperties
  onChange?: (checked: boolean) => void
}

export const Toggle = forwardRef<HTMLInputElement, ToggleProps>(
  ({ label, description, children, size = 'md', className, id, onChange, ...props }, ref) => {
    const generatedId = useId()
    const toggleId = id || generatedId
    const labelId = `${toggleId}-label`
    const descId = `${toggleId}-desc`

    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      onChange?.(event.target.checked)
    }

    // CSS próprio em toggle.css (o projeto não usa Tailwind).
    return (
      <label className={clsx('tgl', `tgl--${size}`, props.disabled && 'is-disabled', className)}>
        <input
          ref={ref}
          type="checkbox"
          id={toggleId}
          className="tgl__input"
          role="switch"
          aria-checked={props.checked}
          aria-labelledby={label ? labelId : undefined}
          aria-describedby={description ? descId : undefined}
          onChange={handleChange}
          {...props}
        />
        <span className="tgl__track" aria-hidden="true"><span className="tgl__thumb" /></span>
        {children && <span aria-hidden="true">{children}</span>}
        {(label || description) && (
          <span className="tgl__text">
            {label && <span id={labelId} className="tgl__label">{label}</span>}
            {description && <span id={descId} className="tgl__desc">{description}</span>}
          </span>
        )}
      </label>
    )
  }
)

Toggle.displayName = 'Toggle'
