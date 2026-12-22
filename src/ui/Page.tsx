import type { ReactNode } from 'react'

interface Props {
  title: string
  onClose?: () => void
  closeLabel?: string
  children: ReactNode
  footer?: ReactNode
}

export function Page({ title, onClose, closeLabel = 'Cancel', children, footer }: Props) {
  return (
    <div className="page">
      <header className="bar">
        <h1>{title}</h1>
        {onClose && <button type="button" className="quiet" onClick={onClose}>{closeLabel}</button>}
      </header>
      <main>{children}</main>
      {footer && <footer className="actions">{footer}</footer>}
    </div>
  )
}
