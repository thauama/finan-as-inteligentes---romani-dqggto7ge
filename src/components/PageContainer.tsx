import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface PageContainerProps {
  children: ReactNode
  className?: string
  /** Título da página, exibido no cabeçalho. */
  title?: string
  /** Descrição curta exibida abaixo do título. */
  description?: string
  /** Ações (botões) alinhadas à direita do cabeçalho. */
  actions?: ReactNode
  /**
   * 'default' (max-w-[1360px]) para dashboards, relatórios, tabelas densas;
   * 'narrow' (max-w-[1020px]) para formulários longos e telas focadas (ex: Configurações);
   * 'compact' (max-w-[760px]) para fluxos passo a passo ou utilitários;
   * 'full' para layouts sem restrição de largura.
   */
  size?: 'default' | 'narrow' | 'compact' | 'full'
}

export function PageContainer({
  children,
  className,
  title,
  description,
  actions,
  size = 'default',
}: PageContainerProps) {
  const sizeClasses = {
    default: 'max-w-[1360px]',
    narrow: 'max-w-[1020px]',
    compact: 'max-w-[760px]',
    full: 'max-w-none',
  }

  return (
    <div className={cn('mx-auto w-full', sizeClasses[size], className)}>
      {(title || actions) && (
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            {title && <h1 className="text-2xl font-bold tracking-tight">{title}</h1>}
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  )
}
