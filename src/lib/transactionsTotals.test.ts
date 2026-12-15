/**
 * Testes da somatória da aba Lançamentos — fixtures com valores INVENTADOS.
 *
 * A somatória reflete EXATAMENTE a lista filtrada (`sorted`, sem paginação):
 * despesas somam como saída, receitas como entrada, transferências ficam fora
 * (e ganham um total separado). Estornos importados nascem como DESPESA com
 * valor positivo, mas carregam a nota "— crédito/estorno de R$ X" (gravada
 * pelo hook import_pdf_confirm) — eles são debitados da saída, mesma base do
 * total da revisão de importação.
 */
import { describe, expect, it } from 'vitest'

import { computeTransactionsTotals } from './transactionsTotals'
import type { Transaction } from '@/types/finance'

/** Lançamento mínimo para os testes (só o que a somatória lê). */
function tx(partial: Partial<Transaction>): Transaction {
  return { type: 'despesa', amount: 0, ...partial } as Transaction
}

describe('computeTransactionsTotals', () => {
  it('soma despesas, receitas e o resultado (receitas − despesas)', () => {
    const totals = computeTransactionsTotals([
      tx({ type: 'despesa', amount: 100 }),
      tx({ type: 'despesa', amount: 50 }),
      tx({ type: 'receita', amount: 300 }),
    ])
    expect(totals.expenses).toBe(150)
    expect(totals.income).toBe(300)
    expect(totals.result).toBe(150)
    expect(totals.transfers).toBe(0)
  })

  it('não entra transferência na somatória — e mostra o movimentado à parte', () => {
    const totals = computeTransactionsTotals([
      tx({ type: 'transferencia', amount: 500, account: 'a1', destination_account: 'a2' }),
      tx({ type: 'despesa', amount: 80 }),
      tx({ type: 'receita', amount: 20 }),
    ])
    expect(totals.expenses).toBe(80)
    expect(totals.income).toBe(20)
    expect(totals.result).toBe(-60)
    expect(totals.transfers).toBe(500)
  })

  it('debita o crédito/estorno importado da saída (despesa com nota de estorno)', () => {
    const totals = computeTransactionsTotals([
      tx({ type: 'despesa', amount: 120, notes: 'Importado por PDF' }),
      tx({
        type: 'despesa',
        amount: 47.1,
        notes: 'Importado por PDF — crédito/estorno de R$ 47.10',
      }),
      tx({ type: 'receita', amount: 30 }),
    ])
    expect(totals.expenses).toBe(72.9)
    expect(totals.income).toBe(30)
    expect(totals.result).toBe(-42.9)
    expect(totals.refunds).toBe(47.1)
  })

  it('lista vazia com filtros ativos volta zerada, sem quebrar', () => {
    const totals = computeTransactionsTotals([])
    expect(totals).toEqual({ expenses: 0, income: 0, result: 0, transfers: 0, refunds: 0 })
  })
})
