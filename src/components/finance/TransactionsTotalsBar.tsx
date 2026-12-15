/**
 * Faixa de totais da aba Lançamentos: despesas, receitas e resultado dos
 * lançamentos atualmente LISTADOS (filtros aplicados, antes da paginação).
 * Zerada quando a lista está vazia — nunca quebra.
 *
 * Estornos importados (PDF/Excel) agora nascem como RECEITA, então aparecem
 * naturalmente no card de Receitas — a nota antiga "já descontado(s) das
 * despesas" só fica visível para lançamentos da regra anterior (legado).
 */
import { ArrowDownRight, ArrowUpRight, ArrowLeftRight, Scale } from 'lucide-react'

import { brl } from '@/lib/format'
import type { TransactionsTotals } from '@/lib/transactionsTotals'
import { cn } from '@/lib/utils'

/** Sinal de um valor formatado com o separador de milhar padrão do app. */
function brlSigned(value: number): string {
  const formatted = brl.format(Math.abs(value))
  return value < 0 ? `− ${formatted}` : value > 0 ? `+ ${formatted}` : formatted
}

export function TransactionsTotalsBar({
  totals,
  count,
  className,
}: {
  totals: TransactionsTotals
  count: number
  className?: string
}) {
  const negative = totals.result < 0
  const positive = totals.result > 0
  return (
    <section
      aria-label="Resumo dos lançamentos filtrados"
      className={cn('fin-card animate-fade-up p-4', className)}
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-fin-border bg-fin-surface/60 px-4 py-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-fin-muted">
            <ArrowDownRight className="h-3.5 w-3.5 text-rose-800" />
            Despesas
          </p>
          <p className="mt-1 text-lg font-extrabold text-rose-800" data-testid="total-expenses">
            {brl.format(Math.abs(totals.expenses))}
          </p>
        </div>
        <div className="rounded-xl border border-fin-border bg-fin-surface/60 px-4 py-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-fin-muted">
            <ArrowUpRight className="h-3.5 w-3.5 text-emerald-800" />
            Receitas
          </p>
          <p className="mt-1 text-lg font-extrabold text-emerald-800" data-testid="total-income">
            {brl.format(totals.income)}
          </p>
        </div>
        <div className="rounded-xl border border-fin-border bg-fin-surface/60 px-4 py-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-fin-muted">
            <Scale className="h-3.5 w-3.5 text-fin-primary" />
            Resultado
          </p>
          <p
            className={cn(
              'mt-1 text-lg font-extrabold',
              negative ? 'text-rose-800' : positive ? 'text-emerald-800' : 'text-fin-text',
            )}
            data-testid="total-result"
          >
            {brlSigned(totals.result)}
          </p>
        </div>
        <div className="rounded-xl border border-fin-border bg-fin-surface/60 px-4 py-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-fin-muted">
            <ArrowLeftRight className="h-3.5 w-3.5 text-fin-primary" />
            Transferências
          </p>
          <p className="mt-1 text-lg font-extrabold text-fin-primary" data-testid="total-transfers">
            {brl.format(totals.transfers)}
          </p>
        </div>
      </div>
      {totals.refunds > 0 && (
        <p className="mt-3 text-xs text-fin-muted">
          Inclui {brl.format(totals.refunds)} em crédito(s)/estorno(s) importado(s) pela regra
          anterior — lançamento(s) antigo(s), já descontado(s) das despesas.
        </p>
      )}
      <p className="mt-3 text-xs text-fin-muted">
        {count} lançamento(s) listado(s) com os filtros ativos — os totais consideram tudo o que
        está na lista, não só a página visível.
      </p>
    </section>
  )
}
