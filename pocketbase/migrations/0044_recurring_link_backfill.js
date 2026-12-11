// Migração 0044: backfill do vínculo recurring_id (corrige a 0043).
//
// Na 0043 o WHERE usava `recurring_id IS NULL`, mas no PocketBase uma relação
// vazia (maxSelect=1) é gravada como STRING VAZIA (''), não como NULL — então
// o backfill não preencheu nada. Este passo refaz o backfill com o critério
// correto (vazio = '' ou NULL), sempre idempotente: só toca linhas ainda sem
// vínculo.
//
// Critério do vínculo (apenas lançamentos EM ABERTO com a nota padrão do cron):
//   transactions.user = recurring.user
//   && transactions.type = recurring.type
//   && descrições equivalentes:
//        - iguais, OU
//        - a descrição do lançamento contém a da recorrência, OU
//        - a da recorrência contém a do lançamento (caso "Banco Inter - Seguro
//          pix" vs "Banco Inter Antonela - Seguro pix", onde a recorrência foi
//          renomeada depois de gerar os lançamentos).
//   Com mais de uma candidata, vence a de MENOR distância de edição entre as
//   descrições (a mais parecida).
// Lançamentos quitados (pago/recebido) continuam SEM vínculo — são histórico.
//
// Idempotente: só toca linhas ainda sem vínculo (recurring_id vazio/NULL) —
// rodar de novo não muda nada.

migrate(
  (app) => {
    app
      .db()
      .newQuery(
        'UPDATE transactions SET recurring_id = COALESCE((' +
          'SELECT r.id FROM recurring_transactions r ' +
          'WHERE r.user = transactions.user ' +
          'AND r.type = transactions.type ' +
          'AND (' +
          '  r.description = transactions.description ' +
          "  OR r.description LIKE '%' || transactions.description || '%' " +
          "  OR transactions.description LIKE '%' || r.description || '%' " +
          ') ' +
          "ORDER BY LENGTH(REPLACE(r.description, transactions.description, '')) " +
          'ASC ' +
          'LIMIT 1' +
          "), '') " +
          "WHERE (recurring_id IS NULL OR recurring_id = '') " +
          "AND status = 'em_aberto' " +
          "AND notes = 'Lançamento gerado automaticamente por recorrência'",
      )
      .execute()
  },
  (app) => {
    // down: volta ao estado pré-backfill (campo permanece, vínculos limpos)
    app
      .db()
      .newQuery(
        "UPDATE transactions SET recurring_id = '' " +
          "WHERE status = 'em_aberto' " +
          "AND notes = 'Lançamento gerado automaticamente por recorrência'",
      )
      .execute()
  },
)
