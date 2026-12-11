import { CheckCheck, Loader2, Pencil, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export type BatchAction = 'quitar' | 'reabrir' | 'editar' | 'excluir'

interface BatchActionBarProps {
  /** Quantidade de lançamentos selecionados (grupos contam cada membro). */
  count: number
  busy: boolean
  action: BatchAction | null
  /** Despesa → "pago"; receita → "recebido" (uma receita entre as selecionadas já usa "recebido"). */
  settleLabel: string
  onSettle: () => void
  onReopen: () => void
  /** Abre o modal de edição em bloco. */
  onEdit: () => void
  /** Abre a confirmação de exclusão em bloco. */
  onDelete: () => void
  onSelectAll: () => void
  onClear: () => void
  /** Indica que nem tudo da lista filtrada está selecionado — habilita "Selecionar tudo". */
  hasUnselected: boolean
}

const BUSY_LABEL: Record<BatchAction, string> = {
  quitar: 'Marcando como quitado...',
  reabrir: 'Reabrindo lançamentos...',
  editar: 'Aplicando alterações...',
  excluir: 'Excluindo lançamentos...',
}

/**
 * Barra fixa de ação em lote (aparece quando há seleção; no mobile fica
 * ancorada no rodapé, acima do botão flutuante "Novo lançamento").
 */
export function BatchActionBar({
  count,
  busy,
  action,
  settleLabel,
  onSettle,
  onReopen,
  onEdit,
  onDelete,
  onSelectAll,
  onClear,
  hasUnselected,
}: BatchActionBarProps) {
  return (
    <div
      className={cn(
        'fixed inset-x-0 bottom-0 z-40 border-t border-fin-border bg-white/95 px-4 py-3 shadow-[0_-4px_24px_rgba(25,25,39,.08)] backdrop-blur transition-transform duration-200 md:inset-x-auto md:bottom-6 md:left-1/2 md:-translate-x-1/2 md:rounded-2xl md:border md:shadow-[0_12px_32px_rgba(25,25,39,.16)] lg:left-[calc(50%+8rem)]',
        'motion-reduce:transition-none',
      )}
      role="region"
      aria-label="Ações em lote para os lançamentos selecionados"
    >
      {busy ? (
        <p className="flex items-center gap-2 text-sm font-semibold text-fin-text">
          <Loader2 className="h-4 w-4 animate-spin text-fin-primary" aria-hidden="true" />
          {action ? BUSY_LABEL[action] : 'Processando...'}
        </p>
      ) : (
        <p className="text-sm font-semibold text-fin-text" role="status">
          {count} selecionado{count === 1 ? '' : 's'}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-primary !min-h-[36px] !px-3 !py-1.5 !text-xs"
          disabled={busy}
          onClick={onSettle}
        >
          <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
          Marcar como {settleLabel}
        </button>
        <button
          type="button"
          className="btn-outline !min-h-[36px] !px-3 !py-1.5 !text-xs"
          disabled={busy}
          onClick={onReopen}
        >
          Em aberto
        </button>
        <button
          type="button"
          className="btn-secondary !min-h-[36px] !px-3 !py-1.5 !text-xs"
          disabled={busy}
          onClick={onEdit}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          Editar
        </button>
        <button
          type="button"
          className="btn-secondary !min-h-[36px] !px-3 !py-1.5 !text-xs text-fin-danger"
          disabled={busy}
          onClick={onDelete}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Excluir
        </button>
        <button
          type="button"
          className="btn-secondary !min-h-[36px] !px-3 !py-1.5 !text-xs"
          disabled={busy || !hasUnselected}
          onClick={onSelectAll}
        >
          Selecionar tudo
        </button>
        <button
          type="button"
          className="flex min-h-[36px] items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-fin-muted transition hover:text-fin-danger"
          disabled={busy}
          onClick={onClear}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          Limpar
        </button>
      </div>
    </div>
  )
}
