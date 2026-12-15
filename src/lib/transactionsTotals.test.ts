/**
 * Testes da somatória dos lançamentos (faixa de resumo da aba Lançamentos).
 *
 * REGRA DO APP (desde v0.0.77): estorno importado (PDF/Excel) nasce como
 * RECEITA com valor positivo — entra naturalmente nas receitas. Lançamentos
 * LEGADOS da regra anterior (despesa com nota "— crédito/estorno de R$ X")
 * continuam sendo debitados das despesas.
 */
import { describe, expect, it } from 'vitest'
import { computeTransactionsTotals, isImportedRefundNote } from './transactionsTotals'

describe('computeTransactionsTotals', () => {
  it('soma despesas, receitas e transferências separadamente', () => {
    const totals = computeTransactionsTotals([
      { amount: 100, type: 'despesa' },
      { amount: 47.1, type: 'despesa' },
      { amount: 300, type: 'receita' },
      { amount: 200, type: 'transferencia' },
    ])
    expect(totals.expenses).toBe(147.1)
    expect(totals.income).toBe(300)
    expect(totals.result).toBe(152.9)
    expect(totals.transfers).toBe(200)
  })

  it('estorno importado como receita entra NAS RECEITAS (regra atual)', () => {
    const totals = computeTransactionsTotals([
      { amount: 94.78, type: 'despesa' },
      { amount: 47.1, type: 'receita', notes: 'Importado por PDF — crédito/estorno de R$ 47.10' },
    ])
    expect(totals.expenses).toBe(94.78)
    expect(totals.income).toBe(47.1)
    expect(totals.result).toBe(-47.68)
  })

  it('estorno LEGADO (despesa com nota antiga) é debitado das despesas', () => {
    const totals = computeTransactionsTotals([
      { amount: 94.78, type: 'despesa' },
      { amount: 47.1, type: 'despesa', notes: 'Importado por PDF — crédito/estorno de R$ 47.10' },
    ])
    expect(totals.expenses).toBe(47.68)
    expect(totals.income).toBe(0)
    expect(totals.refunds).toBe(47.1)
    expect(totals.result).toBe(-47.68)
  })

  it('lista vazia devolve totais zerados', () => {
    const totals = computeTransactionsTotals([])
    expect(totals).toEqual({ expenses: 0, income: 0, result: 0, transfers: 0, refunds: 0 })
  })
})

describe('isImportedRefundNote', () => {
  it('reconhece a nota exata gravada pelo hook (com e sem acento)', () => {
    expect(isImportedRefundNote('Importado por PDF — crédito/estorno de R$ 47.10')).toBe(true)
    expect(isImportedRefundNote('Importado por PDF - credito/estorno de R$ 47.10')).toBe(true)
  })

  it('não marca nota comum com a palavra crédito', () => {
    expect(isImportedRefundNote('Compra no crédito')).toBe(false)
    expect(isImportedRefundNote(undefined)).toBe(false)
  })
})
