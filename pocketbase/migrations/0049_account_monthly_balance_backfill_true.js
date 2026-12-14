// Migração 0049 — CORRETIVA da 0048: contas existentes voltam a valer TRUE.
//
// Ao adicionar a coluna bool, o PocketBase preencheu as linhas existentes com
// 0 (false) — e não com NULL — então o backfill "WHERE IS NULL" da 0048 não
// atingiu nenhuma linha. Sem esta correção, TODAS as contas já cadastradas
// sairiam do saldo final do mês de uma vez, invertendo o comportamento atual.
//
// Como o campo acabou de nascer com a 0048, NENHUM `false` existente é escolha
// do usuário — todos são artefato da criação da coluna. A migração grava
// include_in_monthly_balance = 1 em todas as linhas (em base vazia é no-op).
// A partir daqui, o valor reflete a escolha do usuário no modal de contas.
//
// IMPORTANTE (JSVM): nenhuma declaração top-level além do migrate(...).

migrate(
  (app) => {
    app.db().newQuery('UPDATE accounts SET include_in_monthly_balance = 1').execute()
  },
  (app) => {
    // Reverso alinhado ao artefato da 0048: o estado pré-feature era "false"
    // (a coluna nem existia; ao removê-la o valor some junto).
    app.db().newQuery('UPDATE accounts SET include_in_monthly_balance = 0').execute()
  },
)
