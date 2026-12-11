import pb from '@/lib/pocketbase/client'

export interface CardInvoicePaymentResult {
  success: boolean
  transaction_id: string
  amount: number
  paid_expenses: number
  remaining_open: number
  invoice_total: number
  due_date: string
  message?: string
}

/**
 * Registra o pagamento de fatura de um cartão pela rota dedicada do backend
 * (pocketbase/hooks/card_pay_invoice.js), que em uma única transação:
 * 1. baixa as despesas em aberto do cartão DO VENCIMENTO informado (due_date,
 *    YYYY-MM-DD) — por inteiro, nunca parcial: se o valor não cobre o total
 *    daquele vencimento, nada é baixado; e
 * 2. cria uma transferência da conta de pagamento para o cartão com o valor
 *    daquele total e status inicial "em_aberto" (sai do saldo da conta quando
 *    o usuário der baixa).
 */
export async function payCardInvoice(
  cardId: string,
  input: { payment_account_id: string; amount: number; date: string; due_date?: string },
): Promise<CardInvoicePaymentResult> {
  return pb.send<CardInvoicePaymentResult>(
    `/backend/v1/cards/${encodeURIComponent(cardId)}/pay-invoice`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: {
        payment_account_id: input.payment_account_id,
        amount: input.amount,
        date: input.date,
        ...(input.due_date ? { due_date: input.due_date } : {}),
      },
    },
  )
}
