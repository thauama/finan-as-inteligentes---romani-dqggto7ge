import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { CreditCard, Loader2, Wallet } from 'lucide-react'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useFinance } from '@/contexts/FinanceContext'
import { useToast } from '@/hooks/use-toast'
import { getErrorMessage } from '@/lib/pocketbase/errors'
import { isSessionExpiredError } from '@/lib/pocketbase/sessionExpiry'
import { SessionExpiryPanel } from '@/components/finance/SessionExpiryPanel'
import { payCardInvoice } from '@/services/cardInvoice'
import { accountBalance } from '@/lib/balances'
import { brl, todayInput } from '@/lib/format'
import { isTransactionSettled } from '@/lib/transactionTypes'
import type { Account, Transaction } from '@/types/finance'

/**
 * Modal "Pagar fatura" de cartão (Dashboard, menu ⋮ do cartão).
 *
 * Mostra o total em aberto do cartão (despesas com status em_aberto — as
 * quitadas já saíram do saldo pela regra do app), deixa escolher a conta de
 * pagamento e o valor (padrão: o total em aberto; pode pagar outro valor),
 * e confirma via rota dedicada do backend, que em uma transação:
 * 1. baixa as despesas em aberto cobertas pelo valor pago (mais antigas
 *    primeiro, despesa inteira); e
 * 2. cria uma transferência conta→cartão em aberto (o dinheiro sai do saldo
 *    da conta quando o usuário der baixa na tela Lançamentos).
 *
 * Cancelar/fechar não altera nada.
 */
export function PayInvoiceModal({
  card,
  transactions,
  open,
  onOpenChange,
  onPaid,
}: {
  card: Account | null
  /** Lançamentos carregados no Dashboard — base do total em aberto exibido. */
  transactions: Transaction[]
  open: boolean
  onOpenChange: (value: boolean) => void
  onPaid?: () => void
}) {
  const { accounts } = useFinance()
  const { toast } = useToast()
  const navigate = useNavigate()

  const paymentAccounts = useMemo(
    () => accounts.filter((a) => a.id !== card?.id && a.type !== 'cartao'),
    [accounts, card],
  )
  const [paymentAccountId, setPaymentAccountId] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [payFull, setPayFull] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [authError, setAuthError] = useState(false)

  /** Despesas em aberto do cartão, da mais antiga para a mais recente. */
  const openExpenses = useMemo(
    () =>
      card
        ? transactions
            .filter(
              (t) => t.account === card.id && t.type === 'despesa' && !isTransactionSettled(t),
            )
            .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
        : [],
    [card, transactions],
  )
  const totalOpen = useMemo(
    () => openExpenses.reduce((sum, t) => sum + t.amount, 0),
    [openExpenses],
  )

  // Padrões ao abrir: total em aberto e primeira conta de pagamento disponível.
  useEffect(() => {
    if (open && card) {
      setPayFull(true)
      setAmountInput('')
      setError('')
      setAuthError(false)
      setPaymentAccountId((current) =>
        paymentAccounts.some((a) => a.id === current) ? current : (paymentAccounts[0]?.id ?? ''),
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, card])

  const value = payFull ? totalOpen : Number(String(amountInput).replace(',', '.')) || 0
  const paymentAccount = accounts.find((a) => a.id === paymentAccountId) ?? null
  const paymentBalance = paymentAccount ? accountBalance(paymentAccount, transactions) : 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!card) return
    if (!paymentAccountId) {
      setError('Escolha a conta de pagamento.')
      return
    }
    if (!value || value <= 0) {
      setError('Informe um valor maior que zero.')
      return
    }
    if (value > totalOpen) {
      setError(`O valor não pode passar do total em aberto (${brl.format(totalOpen)}).`)
      return
    }
    setSaving(true)
    setError('')
    setAuthError(false)
    try {
      const result = await payCardInvoice(card.id, {
        payment_account_id: paymentAccountId,
        amount: value,
        date: todayInput(),
      })
      toast({
        title: 'Fatura paga',
        description:
          result.paid_expenses > 0
            ? `${result.paid_expenses} despesa(s) baixada(s). A transferência está em Lançamentos para dar baixa.`
            : 'Pagamento registrado. A transferência está em Lançamentos para dar baixa.',
      })
      onOpenChange(false)
      onPaid?.()
    } catch (err) {
      if (isSessionExpiredError(err)) {
        setAuthError(true)
      } else {
        setError(getErrorMessage(err))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next)
      }}
    >
      <DialogContent className="border-fin-border bg-white sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-fin-primary" />
            Pagar fatura
          </DialogTitle>
          <DialogDescription>
            {card ? `Pagamento da fatura de “${card.name}”.` : ''}
          </DialogDescription>
        </DialogHeader>

        {authError ? (
          <SessionExpiryPanel
            onClose={() => onOpenChange(false)}
            onLogin={() => {
              onOpenChange(false)
              navigate('/login')
            }}
          />
        ) : (
          <form onSubmit={submit} className="space-y-4 pt-1">
            <div className="rounded-xl border border-fin-border bg-fin-surface px-4 py-3">
              <p className="text-xs text-fin-muted">Total em aberto neste cartão</p>
              <p className="mt-0.5 text-xl font-bold text-fin-text">{brl.format(totalOpen)}</p>
              <p className="mt-1 text-xs text-fin-muted">
                {openExpenses.length === 0
                  ? 'Nenhuma despesa em aberto neste cartão.'
                  : `${openExpenses.length} despesa(s) em aberto — da mais antiga para a mais recente:`}
              </p>
              {openExpenses.length > 0 && (
                <ul className="mt-2 max-h-28 space-y-1 overflow-y-auto pr-1">
                  {openExpenses.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-3 text-xs">
                      <span className="min-w-0 flex-1 truncate text-fin-text">{t.description}</span>
                      <span className="shrink-0 font-medium text-fin-muted">
                        {t.date.slice(0, 10)}
                      </span>
                      <span className="shrink-0 font-semibold text-fin-text">
                        {brl.format(t.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <label className="block space-y-1.5">
              <span className="text-[13px] font-medium">Conta de pagamento</span>
              <select
                className="field"
                value={paymentAccountId}
                onChange={(event) => setPaymentAccountId(event.target.value)}
              >
                {paymentAccounts.length === 0 && <option value="">Nenhuma conta disponível</option>}
                {paymentAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </select>
              {paymentAccount && (
                <span className="flex items-center gap-1.5 text-xs text-fin-muted">
                  <Wallet className="h-3.5 w-3.5" />
                  Saldo atual: {brl.format(paymentBalance)}
                </span>
              )}
            </label>

            <div className="space-y-2">
              <span className="text-[13px] font-medium">Valor do pagamento</span>
              <label className="flex items-center gap-2 text-sm text-fin-text">
                <input
                  type="checkbox"
                  checked={payFull}
                  onChange={(event) => setPayFull(event.target.checked)}
                  className="h-4 w-4 accent-[color:var(--fin-primary,#4F46E5)]"
                />
                Pagar o total em aberto ({brl.format(totalOpen)})
              </label>
              {!payFull && (
                <label className="block space-y-1.5">
                  <span className="sr-only">Outro valor</span>
                  <input
                    className="field"
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    placeholder="Outro valor"
                    value={amountInput}
                    onChange={(event) => setAmountInput(event.target.value)}
                  />
                </label>
              )}
            </div>

            <p className="rounded-lg bg-fin-surface px-3 py-2 text-xs leading-relaxed text-fin-muted">
              O valor sai do saldo da conta de pagamento quando você der baixa na transferência
              (tela Lançamentos). As despesas cobertas pelo pagamento são baixadas agora.
            </p>

            {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-fin-danger">{error}</p>}

            <div className="flex gap-3">
              <button
                type="button"
                className="btn-secondary flex-1"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancelar
              </button>
              <button type="submit" className="btn-primary flex-1" disabled={saving}>
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="h-4 w-4" />
                )}
                {saving ? 'Pagando...' : 'Confirmar pagamento'}
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
