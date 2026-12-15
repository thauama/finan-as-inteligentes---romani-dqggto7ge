/**
 * Somatória dos lançamentos LISTADOS na aba Lançamentos (Lançamentos →
 * resumo de totais). Reflete exatamente os filtros ativos — recebe a lista
 * já filtrada (sem paginação) e devolve os totais para a faixa de resumo.
 *
 * Regras de sinal:
 * - Despesa: saída (+)
 * - Receita: entrada (+)
 * - Transferência: FORA das despesas/receitas (movem dinheiro entre contas) —
 *   contabilizada à parte em `transfers`.
 * - Crédito/estorno importado (PDF/Excel): desde v0.0.77 nasce como RECEITA
 *   com valor positivo, então entra naturalmente em `income`. Lançamentos
 *   LEGADOS da regra anterior (despesa com nota "— crédito/estorno de R$ X")
 *   continuam sendo debitados das saídas e contados em `refunds`, para a
 *   coluna não inflar com estornos gravados antes da mudança.
 */
export interface TransactionsTotals {
  /** Total de saídas (despesas). */
  expenses: number
  /** Total de entradas (receitas). */
  income: number
  /** Resultado do conjunto listado: receitas − despesas. */
  result: number
  /** Valor movimentado em transferências (fora do resultado). */
  transfers: number
  /** Soma dos créditos/estornos importados legados (debitados das saídas). */
  refunds: number
}

/** Marca gravada na nota do lançamento importado com sinal original negativo. */
const REFUND_NOTE_MARK = 'crédito/estorno'

/**
 * Indica se a nota do lançamento marca um crédito/estorno importado LEGADO
 * (regra antiga: nascia como despesa). Checa a marca exata gravada pelo hook
 * para não classificar qualquer nota com a palavra "crédito" como estorno.
 */
export function isImportedRefundNote(notes: string | undefined | null): boolean {
  if (!notes) return false
  const normalized = notes.toLocaleLowerCase('pt-BR')
  return normalized.includes('crédito/estorno') || normalized.includes('credito/estorno')
}

/** Extrai o valor do crédito/estorno da nota gravada pelo hook. */
export function refundNoteValue(notes: string): number {
  const match = notes.match(/cr[eé]dito\/estorno de R\$\s*([\d.,]+)/i)
  if (!match) return 0
  // O hook grava com ponto decimal ("47.10") — sem vírgula, o ponto É decimal.
  // Só tratamos ponto como separador de milhar quando há vírgula ("1.234,56");
  // tratar "47.10" como milhar inflava a subtração do estorno (47.10 → 4710).
  const raw = match[1]
  const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw
  const value = Number(normalized)
  return Number.isFinite(value) ? value : 0
}

/** Calcula os totais da lista JÁ FILTRADA (sem paginação) de Lançamentos. */
export function computeTransactionsTotals(
  transactions: {
    amount: number
    type: string
    notes?: string
  }[],
): TransactionsTotals {
  let expenses = 0
  let income = 0
  let transfers = 0
  let refunds = 0

  for (const transaction of transactions) {
    const amount = Number(transaction.amount) || 0
    if (transaction.type === 'transferencia') {
      transfers += amount
      continue
    }
    if (transaction.type === 'receita') {
      income += amount
      continue
    }
    // Despesa legada com nota de estorno: debitada da saída.
    if (isImportedRefundNote(transaction.notes)) {
      const refundValue = refundNoteValue(transaction.notes!) || amount
      refunds += refundValue
      expenses -= refundValue
      continue
    }
    expenses += amount
  }

  return {
    expenses,
    income,
    result: income - expenses,
    transfers,
    refunds,
  }
}

export { REFUND_NOTE_MARK }
