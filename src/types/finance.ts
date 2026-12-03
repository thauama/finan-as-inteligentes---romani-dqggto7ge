import type { RecordModel } from 'pocketbase'

export type TransactionType = 'receita' | 'despesa' | 'transferencia'
export type AccountType = 'carteira' | 'banco' | 'cartao'
export type BillDirection = 'pagar' | 'receber'
export type BillStatus = 'em_aberto' | 'pago' | 'atrasado'

export interface Account extends RecordModel {
  name: string
  type: AccountType
  initial_balance: number
  color: string
  user: string
}

export interface Category extends RecordModel {
  name: string
  type: TransactionType
  color: string
  parent?: string
  user: string
}

export type TransactionStatus = 'pago' | 'recebido' | 'em_aberto'

export interface Transaction extends RecordModel {
  description: string
  amount: number
  type: TransactionType
  date: string
  category: string
  account: string
  destination_account?: string
  attachment?: string
  notes?: string
  status?: TransactionStatus
  user: string
  expand?: {
    category?: Category
    account?: Account
    destination_account?: Account
  }
}

export interface Bill extends RecordModel {
  description: string
  amount: number
  direction: BillDirection
  due_date: string
  status: BillStatus
  category?: string
  account?: string
  transaction?: string
  user: string
  expand?: {
    category?: Category
    account?: Account
    transaction?: Transaction
  }
}

export interface RecurringExpense {
  description: string
  alternativeDescriptions?: string[]
  amount: number
  months: string[]
  occurrences?: number
  category?: string
}

export interface CategoryVariation {
  category: string
  current: number
  average: number
  diff: number
  percentChange: number
}

export interface BudgetStatusInsight {
  category: string
  limit: number
  spent: number
  percent: number
  status: 'normal' | 'alerta_80' | 'estourada'
  overAmount: number
}

export interface AiInsights {
  recurring?: RecurringExpense[]
  suggestions?: string[]
  comparison?: {
    previousMonth?: string
    priorMonths?: string[]
    income?: number
    expenses?: number
    expenseVariationPercent?: number
    incomeAverage?: number
    expensesAverage?: number
    incomeVariationPercent?: number
    topIncreases?: CategoryVariation[]
  }
  budgets?: BudgetStatusInsight[]
  categoryTotals?: Record<string, number>
  avgCategoryExpenses?: Record<string, number>
}

export type AiReportSource = 'manual' | 'auto'

export interface AiReport extends RecordModel {
  month: string
  summary: string
  insights: AiInsights
  user: string
  source?: AiReportSource
  cached?: boolean
  skipped?: boolean
  message?: string
}

export interface TransactionInput {
  description: string
  amount: number
  type: TransactionType
  date: string
  category: string
  account: string
  destination_account?: string
  notes?: string
  attachment?: File | null
}

export interface BillInput {
  description: string
  amount: number
  direction: BillDirection
  due_date: string
  status: BillStatus
  category?: string
  account?: string
}

export interface Budget extends RecordModel {
  category: string
  monthly_limit: number
  user: string
  expand?: {
    category?: Category
  }
}

export interface BudgetInput {
  category: string
  monthly_limit: number
}

/**
 * Frequências gravadas no banco. Como o usuário pode criar intervalos sob
 * medida ("A cada N meses"), o campo também aceita texto livre — os valores
 * nomeados são os casos conhecidos; o resto é tratado por interval_months.
 */
export type RecurringFrequency =
  | 'mensal'
  | 'bimestral'
  | 'trimestral'
  | 'semestral'
  | 'semanal'
  | 'quinzenal'
  | 'anual'
  | (string & {})

/** Intervalo em meses entre ocorrências (1=mensal, 2=bimestral, 3=trimestral, 6=semestral, 12=anual). */
export type RecurringIntervalMonths = 1 | 2 | 3 | 6 | 12

export interface RecurringTransaction extends RecordModel {
  description: string
  amount: number
  type: TransactionType
  frequency: RecurringFrequency
  interval_months?: RecurringIntervalMonths | number
  day_of_month?: number
  start_date: string
  end_date?: string
  last_run?: string
  category: string
  account: string
  active: boolean
  user: string
  expand?: {
    category?: Category
    account?: Account
  }
}

export interface RecurringTransactionInput {
  description: string
  amount: number
  type: TransactionType
  frequency: RecurringFrequency
  interval_months?: RecurringIntervalMonths | number
  day_of_month?: number
  start_date: string
  end_date?: string
  category: string
  account: string
  active?: boolean
}

export interface CategoryInput {
  name: string
  type: TransactionType
  color: string
  parent?: string
}

export interface AccountInput {
  name: string
  type: AccountType
  initial_balance: number
  color: string
}

export interface UserProfile extends RecordModel {
  user: string
  name: string
  email: string
  active: boolean
}

export interface CreateUserInput {
  name: string
  email: string
  password: string
}

export interface UpdateUserInput {
  profileId: string
  name: string
  email: string
  active?: boolean
  password?: string
}

export type EmailNotificationType = 'lembrete_contas' | 'resumo_ia'
export type EmailNotificationStatus = 'enviado' | 'falhou' | 'pulado'

export interface EmailNotification extends RecordModel {
  user: string
  type: EmailNotificationType
  recipient: string
  items_count?: number
  status: EmailNotificationStatus
  subject?: string
  error_message?: string
}

export interface UserSettings extends RecordModel {
  user: string
  bills_reminder_enabled: boolean
  bills_reminder_days: number
  bills_reminder_hour?: number
  ai_report_auto_enabled: boolean
  ai_report_notify_email: boolean
  ai_report_hour?: number
  custom_recipient?: string
}

export interface UserSettingsInput {
  bills_reminder_enabled?: boolean
  bills_reminder_days?: number
  bills_reminder_hour?: number
  ai_report_auto_enabled?: boolean
  ai_report_notify_email?: boolean
  ai_report_hour?: number
  custom_recipient?: string
}
