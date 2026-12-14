// Migração 0048: contas fora do saldo final do mês (aba Início).
//
// Novo campo `include_in_monthly_balance` (bool, opcional) em accounts —
// default do APP é true: quando ausente/false, a conta fica FORA do
// "saldo final do mês" (resumo de fechamento da aba Início).
//
// Idempotente por construção: a criação do campo é guardada (se já existe,
// não faz nada) e o backfill só grava true em linhas que ainda estão NULL —
// nunca sobrescreve uma escolha do usuário. Rodar 2x não muda nada.
//
// IMPORTANTE (JSVM): nenhuma declaração top-level além do migrate(...).

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('accounts')

    // 1. Campo bool — NUNCA required (bool required em PocketBase rejeita false).
    if (!col.fields.getByName('include_in_monthly_balance')) {
      col.fields.add(new BoolField({ name: 'include_in_monthly_balance' }))
      app.save(col)
    }

    // 2. Backfill: contas existentes passam a valer true (comportamento atual).
    //    WHERE IS NULL garante idempotência.
    app
      .db()
      .newQuery(
        'UPDATE accounts SET include_in_monthly_balance = 1 WHERE include_in_monthly_balance IS NULL',
      )
      .execute()
  },
  (app) => {
    const col = app.findCollectionByNameOrId('accounts')
    const field = col.fields.getByName('include_in_monthly_balance')
    if (field) {
      col.fields.removeByName('include_in_monthly_balance')
      app.save(col)
    }
  },
)
