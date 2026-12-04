import type { Transaction } from '@/types/finance'

export const TRANSFER_TYPE = 'transferencia' as const

/** Status de quitação de um lançamento. */
export type TransactionStatus = 'pago' | 'recebido' | 'em_aberto'

/**
 * Um lançamento conta como REALIZADO quando está quitado:
 * despesas/transferências com status 'pago' (ou 'recebido', para
 * transferências/receitas), receitas com status 'recebido'.
 * 'em_aberto' significa previsto — ainda não entrou nem saiu dinheiro.
 * Lançamentos antigos (sem status) são considerados quitados (comportamento histórico),
 * EXCETO transferências: sem status gravado, uma transferência não conta até ser quitada.
 */
export function isTransactionSettled(transaction: Pick<Transaction, 'type' | 'status'>): boolean {
  if (transaction.type === TRANSFER_TYPE && !transaction.status) return false
  const status = transaction.status || 'pago'
  if (status === 'em_aberto') return false
  if (transaction.type === 'receita') return status === 'recebido' || status === 'pago'
  if (transaction.type === TRANSFER_TYPE) return status === 'pago' || status === 'recebido'
  return status === 'pago'
}

export function isTransfer(transaction: Pick<Transaction, 'type'>): boolean {
  return transaction.type === TRANSFER_TYPE
}

/**
 * Rótulo do badge de status, respeitando o tipo: despesa/transferência →
 * "Pago", receita → "Recebido"; alternativa "Em aberto".
 */
export function transactionStatusLabel(
  status: TransactionStatus | undefined,
  type: Transaction['type'],
): string {
  if (status === 'em_aberto') return 'Em aberto'
  if (type === 'receita') return 'Recebido'
  return 'Pago'
}

/**
 * Rótulo de tipo para listagens/CSV: Receita, Despesa ou Transferência.
 */
export function transactionTypeLabel(
  transaction: Pick<Transaction, 'type'>,
): 'Receita' | 'Despesa' | 'Transferência' {
  if (transaction.type === 'receita') return 'Receita'
  if (transaction.type === TRANSFER_TYPE) return 'Transferência'
  return 'Despesa'
}

/**
 * Texto "Conta A → Conta B" para transferências, usando as contas carregadas
 * (ou expand do registro). Devolve '' quando não é transferência.
 */
export function transferAccountsLabel(
  transaction: Transaction,
  accountsById: Map<string, { name: string }>,
): string {
  if (!isTransfer(transaction)) return ''
  const from = accountsById.get(transaction.account)?.name || transaction.expand?.account?.name
  const to =
    accountsById.get(transaction.destination_account || '')?.name ||
    transaction.expand?.destination_account?.name
  if (!from || !to) return ''
  return `${from} → ${to}`
}
