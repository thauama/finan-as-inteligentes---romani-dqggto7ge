import { isTransactionSettled } from './transactionTypes'
import type { Account, Transaction } from '@/types/finance'

export { isTransactionSettled } from './transactionTypes'

/**
 * Cálculo de saldo por conta — fonte ÚNICA deste cálculo no app.
 *
 * Regras:
 * - Só lançamentos QUITADOS alteram o saldo (pago/recebido). Lançamentos
 *   'em_aberto' (previstos, parcelas futuras, gerados por recorrência) não
 *   entram — dinheiro ainda não saiu nem entrou da conta.
 * - Lançamentos antigos SEM status continuam contando como quitados
 *   (isTransactionSettled), para não alterar saldos históricos.
 * - Transferências movem o saldo entre contas: saem da origem, entram na
 *   destino — independente de status (transferência não tem status).
 */
export interface AccountWithBalance extends Account {
  balance: number
}

export function accountBalance(
  account: Pick<Account, 'id' | 'initial_balance'>,
  transactions: Transaction[],
): number {
  let movement = 0
  for (const transaction of transactions) {
    const touchesAccount =
      transaction.account === account.id ||
      (transaction.type === 'transferencia' && transaction.destination_account === account.id)
    if (!touchesAccount) continue

    if (transaction.type === 'transferencia') {
      // Origem perde, destino recebe (transferência não tem status).
      movement += transaction.account === account.id ? -transaction.amount : transaction.amount
      continue
    }
    if (!isTransactionSettled(transaction)) continue
    movement += transaction.type === 'receita' ? transaction.amount : -transaction.amount
  }
  return account.initial_balance + movement
}

export function computeAccountBalances(
  accounts: Account[],
  transactions: Transaction[],
): AccountWithBalance[] {
  return accounts.map((account) => ({
    ...account,
    balance: accountBalance(account, transactions),
  }))
}

/**
 * Saldo consolidado (total) do período todo — apenas quitados. Lançamentos
 * 'em_aberto' não entram; transferências não alteram o total (saem de uma
 * conta e entram em outra).
 */
export function totalSettledBalance(
  accounts: Pick<Account, 'initial_balance'>[],
  transactions: Transaction[],
): number {
  const initial = accounts.reduce((sum, account) => sum + account.initial_balance, 0)
  const movement = transactions.reduce((sum, transaction) => {
    if (transaction.type === 'transferencia') return sum
    if (!isTransactionSettled(transaction)) return sum
    return sum + (transaction.type === 'receita' ? transaction.amount : -transaction.amount)
  }, 0)
  return initial + movement
}
