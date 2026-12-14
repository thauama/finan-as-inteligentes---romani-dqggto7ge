import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { CheckCircle2, Clock, Info, Scale } from 'lucide-react'

import { useRealtime } from '@/hooks/use-realtime'
import { useFinance } from '@/contexts/FinanceContext'
import { MonthYearNav } from '@/components/finance/MonthYearNav'
import { brl, currentMonth, monthBounds, monthTitle, shiftMonth } from '@/lib/format'
import { isTransactionSettled } from '@/lib/transactionTypes'
import { listTransactions } from '@/services/transactions'
import type { Transaction } from '@/types/finance'

/**
 * Aba Início — visão Previsto × Realizado do mês selecionado em QUATRO cards
 * (padrão: mês corrente; navegação permite qualquer mês de qualquer ano).
 *
 * Os quatro valores (mesmas janelas/regras do Dashboard, regra v0.0.21 de parcelas):
 * 1. Contas previstas         = despesas EM ABERTO do mês (a pagar).
 * 2. Contas pagas             = despesas QUITADAS do mês (pago).
 * 3. Recebimentos previstos   = receitas EM ABERTO do mês (a receber).
 * 4. Recebimentos realizados  = receitas QUITADAS do mês (recebido).
 * - Sobra do mês anterior = acumulado realizado até o fim do mês anterior ao SELECIONADO
 *                           (receitas − despesas quitadas com data anterior ao mês exibido).
 * - Os totais (previsto/real) continuam somando a sobra do mês anterior.
 * - Transferências ficam fora de todos os totais.
 * - CONTAS FORA DO SALDO FINAL DO MÊS: contas com include_in_monthly_balance
 *   = false (escolha na tela de Contas) NÃO entram no saldo final do mês
 *   (blocos Previsto/Realizado). Os quatro cards do topo continuam mostrando
 *   TODAS as contas.
 */
export default function InicioPage() {
  const { accounts } = useFinance()
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)
  const [month, setMonth] = useState<string>(() => currentMonth())

  const reload = useCallback(async () => {
    try {
      setTransactions(await listTransactions())
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])
  useRealtime<Transaction>('transactions', () => {
    void reload()
  })

  const { start, next } = monthBounds(month)

  // Contas marcadas para NÃO entrar no saldo final do mês (tela de Contas).
  const excludedAccounts = useMemo(
    () => accounts.filter((account) => account.include_in_monthly_balance === false),
    [accounts],
  )
  const excludedIds = useMemo(
    () => new Set(excludedAccounts.map((account) => account.id)),
    [excludedAccounts],
  )
  const isAccountExcluded = useCallback(
    (t: Transaction) =>
      excludedIds.has(t.account) ||
      (t.destination_account != null && excludedIds.has(t.destination_account)),
    [excludedIds],
  )

  const summary = useMemo(() => {
    const inMonth = transactions.filter((t) => t.date >= start && t.date < next)

    // Realizado: apenas lançamentos quitados (pago/recebido) do mês.
    const settledInMonth = inMonth.filter((t) => isTransactionSettled(t))
    const recebido = settledInMonth
      .filter((t) => t.type === 'receita')
      .reduce((sum, t) => sum + t.amount, 0)
    const pago = settledInMonth
      .filter((t) => t.type === 'despesa')
      .reduce((sum, t) => sum + t.amount, 0)

    // Previsto: lançamentos EM ABERTO do mês (ainda não pagos/recebidos).
    const openInMonth = inMonth.filter(
      (t) => !isTransactionSettled(t) && t.type !== 'transferencia',
    )
    const aReceber = openInMonth
      .filter((t) => t.type === 'receita')
      .reduce((sum, t) => sum + t.amount, 0)
    const aPagar = openInMonth
      .filter((t) => t.type === 'despesa')
      .reduce((sum, t) => sum + t.amount, 0)

    // SALDO FINAL DO MÊS: apenas as contas contabilizadas (sem as excluídas).
    const counted = transactions.filter((t) => !isAccountExcluded(t))
    const countedInMonth = counted.filter((t) => t.date >= start && t.date < next)
    const countedSettled = countedInMonth.filter((t) => isTransactionSettled(t))
    const countedOpen = countedInMonth.filter(
      (t) => !isTransactionSettled(t) && t.type !== 'transferencia',
    )
    const saldoRecebido = countedSettled
      .filter((t) => t.type === 'receita')
      .reduce((sum, t) => sum + t.amount, 0)
    const saldoPago = countedSettled
      .filter((t) => t.type === 'despesa')
      .reduce((sum, t) => sum + t.amount, 0)
    const saldoAReceber = countedOpen
      .filter((t) => t.type === 'receita')
      .reduce((sum, t) => sum + t.amount, 0)
    const saldoAPagar = countedOpen
      .filter((t) => t.type === 'despesa')
      .reduce((sum, t) => sum + t.amount, 0)

    // Sobra acumulada até o fim do mês anterior (realizado histórico, só quitados)
    // — também apenas das contas contabilizadas.
    const saldoSobra = counted
      .filter((t) => t.type !== 'transferencia' && t.date < start && isTransactionSettled(t))
      .reduce((sum, t) => sum + (t.type === 'receita' ? t.amount : -t.amount), 0)

    return {
      // Quatro cards do mês — TODAS as contas (inalterados).
      recebido,
      pago,
      aReceber,
      aPagar,
      pendingReceberCount: openInMonth.filter((t) => t.type === 'receita').length,
      pendingPagarCount: openInMonth.filter((t) => t.type === 'despesa').length,
      settledReceberCount: settledInMonth.filter((t) => t.type === 'receita').length,
      settledPagarCount: settledInMonth.filter((t) => t.type === 'despesa').length,
      // Saldo final do mês — somente contas contabilizadas.
      saldoRecebido,
      saldoPago,
      saldoAReceber,
      saldoAPagar,
      saldoSobra,
      saldoPrevistoEntrar: saldoRecebido + saldoAReceber,
      saldoPrevistoSair: saldoPago + saldoAPagar,
    }
  }, [transactions, start, next, isAccountExcluded])

  const { recebido, pago, aReceber, aPagar } = summary
  const {
    saldoRecebido,
    saldoPago,
    saldoAReceber,
    saldoAPagar,
    saldoSobra: sobraAnterior,
    saldoPrevistoEntrar: previstoEntrar,
    saldoPrevistoSair: previstoSair,
  } = summary
  const totalPrevisto = sobraAnterior + previstoEntrar - previstoSair
  const totalReal = sobraAnterior + saldoRecebido - saldoPago
  const diferenca = totalReal - totalPrevisto

  const pctEntradas = previstoEntrar > 0 ? Math.min((saldoRecebido / previstoEntrar) * 100, 100) : 0
  const pctSaidas = previstoSair > 0 ? Math.min((saldoPago / previstoSair) * 100, 100) : 0

  if (loading) return <InicioSkeleton />

  return (
    <div className="space-y-6 page-container">
      <section className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-fin-muted">
            Planejamento
          </p>
          <h1 className="page-title">Início</h1>
          <p className="page-subtitle">
            Previsto × realizado de {monthTitle(month)} — o que falta receber e pagar ainda entra na
            conta.
          </p>
        </div>
        <MonthYearNav month={month} onChange={setMonth} />
      </section>

      {/* Os QUATRO valores do mês */}
      <section className="grid gap-4 sm:grid-cols-2" aria-label="Resumo do mês em quatro valores">
        <StatCard
          icon={<Clock className="h-5 w-5" />}
          label="Contas previstas"
          value={aPagar}
          valuePrefix="−"
          tone="despesa"
          realized={false}
          countText={`${summary.pendingPagarCount} lançamento(s) em aberto`}
        />
        <StatCard
          icon={<CheckCircle2 className="h-5 w-5" />}
          label="Contas pagas"
          value={pago}
          valuePrefix="−"
          tone="despesa"
          realized={true}
          countText={`${summary.settledPagarCount} lançamento(s) quitado(s)`}
        />
        <StatCard
          icon={<Clock className="h-5 w-5" />}
          label="Recebimentos previstos"
          value={aReceber}
          valuePrefix="+"
          tone="receita"
          realized={false}
          countText={`${summary.pendingReceberCount} lançamento(s) em aberto`}
        />
        <StatCard
          icon={<CheckCircle2 className="h-5 w-5" />}
          label="Recebimentos realizados"
          value={recebido}
          valuePrefix="+"
          tone="receita"
          realized={true}
          countText={`${summary.settledReceberCount} lançamento(s) recebido(s)`}
        />
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        {/* Bloco PREVISTO */}
        <article className="fin-card animate-fade-up stagger-1 overflow-hidden border-indigo-100 bg-gradient-to-b from-indigo-50/40 via-white to-white shadow-sm">
          <div className="flex items-center gap-3 border-b border-fin-border px-5 py-4 sm:px-6">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-50 text-fin-primary">
              <Scale className="h-5 w-5" />
            </span>
            <div>
              <h2 className="section-title">Previsto</h2>
              <p className="mt-0.5 text-xs text-fin-muted">
                Total do mês (recebido/a receber, pago/a pagar)
              </p>
            </div>
          </div>

          <div className="space-y-4 px-5 py-5 sm:px-6">
            <MiniRow
              label="Total a receber do mês"
              value={previstoEntrar}
              tone="success"
              hint={`${brl.format(saldoRecebido)} recebido(s) + ${brl.format(saldoAReceber)} em aberto`}
            />
            <MiniRow
              label="Total a pagar do mês"
              value={previstoSair}
              tone="danger"
              hint={`${brl.format(saldoPago)} pago(s) + ${brl.format(saldoAPagar)} em aberto`}
            />

            <div className="flex items-center justify-between rounded-xl bg-fin-surface/70 px-4 py-3 text-sm">
              <span className="text-fin-muted">Sobra de {monthTitle(shiftMonth(month, -1))}</span>
              <strong className={sobraAnterior >= 0 ? 'text-fin-success' : 'text-fin-danger'}>
                {sobraAnterior >= 0 ? '+' : ''}
                {brl.format(sobraAnterior)}
              </strong>
            </div>

            <TotalRow
              label={`Total previsto do mês (com a sobra)`}
              value={totalPrevisto}
              accent="indigo"
            />
          </div>
        </article>

        {/* Bloco REALIZADO */}
        <article className="fin-card animate-fade-up stagger-2 overflow-hidden border-emerald-100 bg-gradient-to-b from-emerald-50/40 via-white to-white shadow-sm">
          <div className="flex items-center gap-3 border-b border-fin-border px-5 py-4 sm:px-6">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="h-5 w-5" />
            </span>
            <div>
              <h2 className="section-title">Realizado</h2>
              <p className="mt-0.5 text-xs text-fin-muted">
                Somente o que efetivamente entrou e saiu
              </p>
            </div>
          </div>

          <div className="space-y-4 px-5 py-5 sm:px-6">
            <div className="rounded-xl bg-fin-surface/70 px-4 py-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-fin-muted">Sobra de {monthTitle(shiftMonth(month, -1))}</span>
                <strong className={sobraAnterior >= 0 ? 'text-fin-success' : 'text-fin-danger'}>
                  {sobraAnterior >= 0 ? '+' : ''}
                  {brl.format(sobraAnterior)}
                </strong>
              </div>

              <div className="mt-3 space-y-2.5">
                <ProgressBar
                  label="Entradas recebidas do previsto"
                  pct={pctEntradas}
                  barClass="bg-emerald-600"
                />
                <ProgressBar
                  label="Despesas pagas do previsto"
                  pct={pctSaidas}
                  barClass="bg-rose-600"
                />
              </div>
            </div>

            <TotalRow
              label="Valor total real do mês (com a sobra)"
              value={totalReal}
              accent="emerald"
              chip={
                <span
                  className={`fin-badge ${
                    diferenca === 0
                      ? 'fin-badge-success'
                      : diferenca > 0
                        ? 'fin-badge-success'
                        : 'fin-badge-danger'
                  }`}
                >
                  {diferenca === 0
                    ? 'no previsto'
                    : `${brl.format(Math.abs(diferenca))} ${diferenca > 0 ? 'acima' : 'abaixo'} do previsto`}
                </span>
              }
            />
          </div>
        </article>
      </section>

      {excludedAccounts.length > 0 && (
        <p className="flex items-start gap-2 px-1 text-xs text-fin-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Fora do saldo final do mês:{' '}
            <strong className="font-medium text-fin-text">
              {excludedAccounts.map((account) => account.name).join(', ')}
            </strong>
            . Para incluir novamente, edite a conta em Contas.
          </span>
        </p>
      )}

      <p className="flex items-start gap-2 px-1 text-xs text-fin-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Transferências entre contas não entram nos totais. Cada parcela de parcelamento conta como
          realizada somente no mês do vencimento. Marcar um lançamento como pago/recebido o move do
          previsto para o realizado.
        </span>
      </p>
    </div>
  )
}

function StatCard({
  icon,
  label,
  value,
  valuePrefix,
  countText,
  tone,
  realized,
}: {
  icon: ReactNode
  label: string
  value: number
  valuePrefix: '+' | '−'
  countText: string
  tone: 'receita' | 'despesa'
  realized: boolean
}) {
  const toneText = tone === 'receita' ? 'text-emerald-700' : 'text-rose-700'
  const cardClass = realized
    ? tone === 'receita'
      ? 'animate-fade-up stagger-2 border-emerald-200 bg-gradient-to-b from-emerald-50/60 via-white to-white'
      : 'animate-fade-up stagger-2 border-rose-200 bg-gradient-to-b from-rose-50/60 via-white to-white'
    : 'animate-fade-up stagger-1 border-dashed border-slate-300 bg-slate-50/70'

  const badgeClass = realized
    ? `rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
        tone === 'receita'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
          : 'border-rose-200 bg-rose-50 text-rose-700'
      }`
    : 'rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-fin-muted'

  const iconClass = realized
    ? tone === 'receita'
      ? 'bg-emerald-100 text-emerald-700'
      : 'bg-rose-100 text-rose-700'
    : 'border border-slate-200 bg-white text-fin-muted'

  return (
    <article className={`fin-card overflow-hidden shadow-sm ${cardClass}`}>
      <div className="flex items-center gap-3 border-b border-fin-border/70 px-5 py-3.5">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${iconClass}`}>
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-fin-text">{label}</h2>
        </div>
        <span className={badgeClass}>{realized ? 'Realizado' : 'Previsto'}</span>
      </div>
      <div className="px-5 py-4">
        <p className={`text-2xl font-extrabold tracking-[-.02em] ${toneText}`}>
          <span className="mr-0.5 opacity-70">{valuePrefix}</span>
          {brl.format(value)}
        </p>
        <p className="mt-1 text-xs text-fin-muted">{countText}</p>
      </div>
    </article>
  )
}

function MiniRow({
  label,
  value,
  tone,
  hint,
}: {
  label: string
  value: number
  tone: 'success' | 'danger'
  hint?: string
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-sm font-medium text-fin-text">{label}</p>
        {hint && <p className="mt-0.5 text-[11px] text-fin-muted">{hint}</p>}
      </div>
      <strong
        className={`shrink-0 text-[15px] font-bold ${
          tone === 'success' ? 'text-emerald-700' : 'text-rose-700'
        }`}
      >
        {tone === 'success' ? '+' : '−'}
        {brl.format(value)}
      </strong>
    </div>
  )
}

function ProgressBar({ label, pct, barClass }: { label: string; pct: number; barClass: string }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="text-fin-muted">{label}</span>
        <span className="font-bold text-fin-text">{pct.toFixed(0)}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full border border-slate-200/70 bg-slate-200/80">
        <div
          className={`h-full rounded-full transition-all duration-700 ${barClass}`}
          style={{ width: `${Math.max(pct, pct > 0 ? 3 : 0)}%` }}
        />
      </div>
    </div>
  )
}

function TotalRow({
  label,
  value,
  accent,
  chip,
}: {
  label: string
  value: number
  accent: 'indigo' | 'emerald'
  chip?: ReactNode
}) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3.5 ${
        accent === 'indigo'
          ? 'border-indigo-100 bg-indigo-50/60'
          : 'border-emerald-100 bg-emerald-50/60'
      }`}
    >
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-fin-muted">{label}</p>
        <p
          className={`mt-1 text-2xl font-extrabold tracking-[-.02em] ${
            value >= 0 ? 'text-fin-text' : 'text-fin-danger'
          }`}
        >
          {brl.format(value)}
        </p>
      </div>
      {chip}
    </div>
  )
}

function InicioSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="skeleton h-4 w-28" />
        <div className="skeleton h-8 w-40" />
        <div className="skeleton h-4 w-72" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="fin-card p-5">
            <div className="flex items-center gap-3">
              <div className="skeleton h-9 w-9 rounded-lg" />
              <div className="skeleton h-4 w-36" />
            </div>
            <div className="skeleton mt-4 h-8 w-28" />
            <div className="skeleton mt-2 h-3 w-40" />
          </div>
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        {[0, 1].map((index) => (
          <div key={index} className="fin-card p-6">
            <div className="flex items-center gap-3">
              <div className="skeleton h-10 w-10 rounded-xl" />
              <div className="space-y-2">
                <div className="skeleton h-4 w-24" />
                <div className="skeleton h-3 w-40" />
              </div>
            </div>
            <div className="mt-6 space-y-4">
              <div className="skeleton h-10 w-full rounded-xl" />
              <div className="skeleton h-10 w-full rounded-xl" />
              <div className="skeleton h-14 w-full rounded-xl" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
