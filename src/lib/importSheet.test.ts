/**
 * Testes da importação de planilha Excel/CSV (sem IA) — fixtures com valores
 * INVENTADOS, no formato de fatura de cartão com cabeçalhos alternativos.
 */
import { describe, expect, it } from 'vitest'
import { detectTransferHint, importSheetFile, parseAmountCell, parseCsv } from './importSheet'

const CATEGORIES = [
  { id: 'cat-mercado', name: 'Mercado', type: 'despesa', parent: '' },
  { id: 'cat-receita', name: 'Receitas', type: 'receita', parent: '' },
]

describe('parseAmountCell', () => {
  it('lê negativo (estorno), pt-BR e R$', () => {
    expect(parseAmountCell(-47.1)).toBe(-47.1)
    expect(parseAmountCell('R$ 1.234,56')).toBe(1234.56)
    expect(parseAmountCell('(99,50)')).toBe(-99.5)
    expect(parseAmountCell('1234.56')).toBe(1234.56)
    expect(parseAmountCell('abc')).toBeNull()
    expect(parseAmountCell('')).toBeNull()
  })
})

describe('parseCsv', () => {
  it('parseia CSV com ponto-e-vírgula e acentos', () => {
    const grid = parseCsv('Dat Vencimento;Estabelecimento;Valor (R$)\n15/12/2026;Loja X;10,50')
    expect(grid).toHaveLength(2)
    expect(grid[1]).toEqual(['15/12/2026', 'Loja X', '10,50'])
  })
})

describe('importSheetFile (fluxo completo, CSV — mesmo caminho de grid do xlsx)', () => {
  it('reconhece cabeçalhos "Dat Vencimento"/"Estabelecimento"/"Valor (R$)"', async () => {
    const csv = [
      'Dat Vencimento;Estabelecimento;Valor (R$)',
      '25/12/2026;Loja A;94,78',
      '25/12/2026;Loja B - Parcela 1 de 3;44,16',
      '25/12/2026;Cancelamento parcial de compra X;-47,10',
      ';TOTAL;34870,14',
      '25/12/2026;Loja A;94,78', // duplicada exata → ignorada
    ].join('\n')
    const file = new File([csv], 'fatura.csv', { type: 'text/csv' })
    const result = await importSheetFile(file, CATEGORIES)
    expect(result.rowsRead).toBe(5)
    expect(result.rowsIgnored).toBe(2) // TOTAL + duplicada
    expect(result.draft).toHaveLength(3)
    expect(result.draft[0]).toMatchObject({
      date: '2026-12-25',
      description: 'Loja A',
      amount: 94.78,
      type: 'despesa',
    })
    expect(result.draft[1]).toMatchObject({
      description: 'Loja B - Parcela 1 de 3',
      installment_current: 1,
      installment_total: 3,
      type: 'despesa',
    })
    expect(result.draft[2]).toMatchObject({
      description: 'Cancelamento parcial de compra X',
      amount: 47.1,
      type: 'receita',
    })
  })

  it('trata "Data Vencimento" e "Data" (fluxo extrato, sem inverter sinal)', async () => {
    const csv = [
      'Data;Descrição;Valor',
      '2026-12-25;Mercado;100,00',
      '2026-12-25;Estorno recebido;-25,00',
    ].join('\n')
    const file = new File([csv], 'extrato.csv', { type: 'text/csv' })
    const result = await importSheetFile(file, CATEGORIES)
    expect(result.draft[0]).toMatchObject({ type: 'despesa', amount: 100 })
    // No extrato, descrição com "estorno"/"recebido" sugere receita.
    expect(result.draft[1].type).toBe('receita')
  })

  it('falha com mensagem clara quando não há coluna de data', async () => {
    const csv = ['Estabelecimento;Valor', 'Loja A;10,00'].join('\n')
    const file = new File([csv], 'fatura.csv', { type: 'text/csv' })
    await expect(importSheetFile(file, CATEGORIES)).rejects.toThrow(/coluna de data/)
  })

  it('não classifica "Shein" como receita por conter "in"', async () => {
    const csv = ['Data;Descrição;Valor', '2026-12-25;Shein;50,00'].join('\n')
    const file = new File([csv], 'extrato.csv', { type: 'text/csv' })
    const result = await importSheetFile(file, CATEGORIES)
    expect(result.draft[0].type).toBe('despesa')
  })
})

describe('detectTransferHint', () => {
  it('detecta transferência, TED e DOC na descrição', () => {
    expect(detectTransferHint('Transferência para conta própria')).toBeTruthy()
    expect(detectTransferHint('TED 12345')).toBeTruthy()
    expect(detectTransferHint('Compra no mercado')).toBe('')
  })
})
