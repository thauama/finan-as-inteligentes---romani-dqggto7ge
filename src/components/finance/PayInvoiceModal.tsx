import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, CreditCard, Loader2, Wallet } from 'lucide-react'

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
import { brl, formatDate, todayInput } from '@/lib/format'
import { isTransactionSettled } from '@/lib/transactionTypes'
import { isImportedRefundNote, refundNoteValue } from '@/lib/transactionsTotals'
import type { Account, Transaction } from '@/types/finance'

/**
 * Modal "Pagar fatura" de cartão (Dashboard, menu ⋮ do cartão).
 *
 * A fatura é POR VENCIMENTO: os lançamentos em aberto do cartão são agrupados
 * pela data de vencimento e o usuário escolhe qual vencimento pagar (o mais
 * antigo vem pré-selecionado). O total exibido e o valor do pagamento são a
 * soma das despesas daquele vencimento MENOS os estornos/créditos importados
 * (receita nova ou despesa legada com a marca na nota). Ao confirmar, a rota
 * dedicada
 * do backend, em uma transação:
 * 1. baixa as despesas em aberto DESTE vencimento — por inteiro, nunca
 *    parcial (se o valor não cobre o total, nada é baixado); e
 * 2. cria uma transferência conta→cartão em aberto com esse total (o dinheiro
 *    sai do saldo da conta quando o usuário der baixa na tela Lançamentos).
 *
 * Cancelar/fechar não altera nada.
 */
interface DueGroup {
  /** Data de vencimento no formato YYYY-MM-DD (chave do agrupamento). */
  dueDate: string
  expenses: Transaction[]
  /** Estornos do vencimento (receita nova + despesa legada com nota). */
  refunds: number
  total: number
}

export function PayInvoiceModal({
  card,
  transactions,
  open,
  onOpenChange,
  onPaid,
}: {
  card: Account | null
  /** Lançamentos carregados no Dashboard — base dos grupos de vencimento. */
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

  /**
   * Lançamentos em aberto do cartão agrupados por data de vencimento. Despesas
   * somam no total; estornos/créditos importados DESCONTAM — nos dois formatos
   * de gravação: receita nova (v0.0.78, amount = valor absoluto, nota
   * "crédito/estorno") e despesa legada da regra anterior (nota com a marca e
   * o valor do crédito). A fatura é o que consta no PDF: despesas − estornos.
   */
  const dueGroups = useMemo<DueGroup[]>(() => {
    if (!card) return []
    const byDate = new Map<
      string,
      { expenses: Transaction[]; refundExpenses: Transaction[]; refunds: number }
    >()
    for (const t of transactions) {
      if (t.account !== card.id || isTransactionSettled(t)) continue
      if (t.type !== 'despesa' && t.type !== 'receita') continue
      const legacyRefund = t.type === 'despesa' && isImportedRefundNote(t.notes)
      const key = t.date.slice(0, 10)
      const group = byDate.get(key) || { expenses: [], refundExpenses: [], refunds: 0 }
      if (legacyRefund) {
        // Despesa legada da regra antiga: entra na lista (para baixa e exibição)
        // mas o VALOR do crédito sai da soma (nota traz o valor exato).
        group.refunds += refundNoteValue(t.notes || '') || t.amount
        group.refundExpenses.push(t)
      } else if (t.type === 'receita') {
        group.refunds += t.amount
      } else {
        group.expenses.push(t)
      }
      byDate.set(key, group)
    }
    return Array.from(byDate.entries())
      .map(([dueDate, group]) => ({
        dueDate,
        expenses: [...group.expenses, ...group.refundExpenses].sort((a, b) =>
          a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
        ),
        refunds: group.refunds,
        total: Math.max(0, group.expenses.reduce((sum, t) => sum + t.amount, 0) - group.refunds),
      }))
      .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0))
  }, [card, transactions])

  const [selectedDue, setSelectedDue] = useState('')
  // Vencimento selecionado: o mais antigo por padrão, preservado entre reloads.
  useEffect(() => {
    if (!dueGroups.some((group) => group.dueDate === selectedDue)) {
      setSelectedDue(dueGroups[0]?.dueDate ?? '')
    }
  }, [dueGroups, selectedDue])

  const selectedGroup = dueGroups.find((g) => g.dueDate === selectedDue) ?? null
  const invoiceTotal = selectedGroup ? selectedGroup.total : 0

  // Padrões ao abrir: total do vencimento e primeira conta de pagamento.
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

  const value = payFull ? invoiceTotal : Number(String(amountInput).replace(',', '.')) || 0
  const valueCoversInvoice = payFull || value + 0.005 >= invoiceTotal
  const paymentAccount = accounts.find((a) => a.id === paymentAccountId) ?? null
  const paymentBalance = paymentAccount ? accountBalance(paymentAccount, transactions) : 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!card || !selectedGroup) return
    if (!paymentAccountId) {
      setError('Escolha a conta de pagamento.')
      return
    }
    if (!value || value <= 0) {
      setError('Informe um valor maior que zero.')
      return
    }
    if (value + 0.005 < invoiceTotal) {
      setError(
        `O valor não cobre o total deste vencimento (${brl.format(invoiceTotal)}). Pague o total para baixar as despesas.`,
      )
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
        due_date: selectedGroup.dueDate,
      })
      toast({
        title: 'Fatura paga',
        description:
          result.paid_expenses > 0
            ? `${result.paid_expenses} despesa(s) do vencimento ${formatDate(selectedGroup.dueDate)} baixada(s). A transferência está em Lançamentos para dar baixa.`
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
            {card ? `Pagamento da fatura de “${card.name}” por vencimento.` : ''}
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
            {dueGroups.length === 0 ? (
              <div className="rounded-xl border border-fin-border bg-fin-surface px-4 py-3">
                <p className="text-sm text-fin-muted">
                  Nenhuma despesa em aberto neste cartão — não há o que pagar.
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <span className="text-[13px] font-medium">Vencimento da fatura</span>
                  {dueGroups.length === 1 ? (
                    <div className="rounded-lg border border-fin-border bg-fin-surface px-3 py-2 text-sm text-fin-text">
                      <span className="flex items-center gap-1.5">
                        <CalendarDays className="h-3.5 w-3.5 text-fin-muted" />
                        {formatDate(dueGroups[0].dueDate)}
                      </span>
                    </div>
                  ) : (
                    <select
                      className="field"
                      aria-label="Vencimento da fatura"
                      value={selectedDue}
                      onChange={(event) => {
                        setSelectedDue(event.target.value)
                        setPayFull(true)
                        setAmountInput('')
                      }}
                    >
                      {dueGroups.map((group) => (
                        <option key={group.dueDate} value={group.dueDate}>
                          {formatDate(group.dueDate)} — {group.expenses.length} despesa(s) —{' '}
                          {brl.format(group.total)}
                          {group.refunds > 0
                            ? ` (− ${brl.format(group.refunds)} em estorno(s))`
                            : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="rounded-xl border border-fin-border bg-fin-surface px-4 py-3">
                  <p className="text-xs text-fin-muted">Total em aberto deste vencimento</p>
                  <p className="mt-0.5 text-xl font-bold text-fin-text">
                    {brl.format(invoiceTotal)}
                  </p>
                  {selectedGroup && selectedGroup.refunds > 0 && (
                    <p className="text-xs text-emerald-800">
                      Já inclui − {brl.format(selectedGroup.refunds)} em crédito(s)/estorno(s).
                    </p>
                  )}
                  <p className="mt-1 text-xs text-fin-muted">
                    {selectedGroup && selectedGroup.expenses.length > 0
                      ? `${selectedGroup.expenses.length} despesa(s) com vencimento em ${formatDate(selectedGroup.dueDate)}:`
                      : ''}
                  </p>
                  {selectedGroup && selectedGroup.expenses.length > 0 && (
                    <ul className="mt-2 max-h-28 space-y-1 overflow-y-auto pr-1">
                      {selectedGroup.expenses.map((t) => (
                        <li key={t.id} className="flex items-center justify-between gap-3 text-xs">
                          <span className="min-w-0 flex-1 truncate text-fin-text">
                            {t.description}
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
                    {paymentAccounts.length === 0 && (
                      <option value="">Nenhuma conta disponível</option>
                    )}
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
                    Pagar o total do vencimento ({brl.format(invoiceTotal)})
                  </label>
                  {!payFull && (
                    <>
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
                      {!valueCoversInvoice && (
                        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-700">
                          O valor informado não cobre o total deste vencimento. Nenhuma despesa será
                          baixada — para baixar, pague o total ({brl.format(invoiceTotal)}).
                        </p>
                      )}
                    </>
                  )}
                </div>

                <p className="rounded-lg bg-fin-surface px-3 py-2 text-xs leading-relaxed text-fin-muted">
                  O valor sai do saldo da conta de pagamento quando você der baixa na transferência
                  (tela Lançamentos). As despesas deste vencimento são baixadas agora; as de outros
                  vencimentos continuam em aberto.
                </p>

                {error && (
                  <p className="rounded-lg bg-red-50 p-3 text-sm text-fin-danger">{error}</p>
                )}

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
              </>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
