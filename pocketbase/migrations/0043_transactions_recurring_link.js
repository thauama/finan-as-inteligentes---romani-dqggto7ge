// Migração 0043: vínculo confiável entre lançamento gerado e sua recorrência.
//
// Hoje o cron identifica os lançamentos de uma recorrência pela TRIPLA
// (user + description + account/category + notes padrão), o que quebra quando
// o usuário EDITA a recorrência (muda descrição/valor/conta) — os lançamentos
// antigos deixam de "pertencer" a ela. Este passo adiciona o campo
// `recurring_id` (relation → recurring_transactions) em transactions e faz o
// BACKFILL idempotente dos lançamentos existentes:
//   - status='em_aberto' + notes='Lançamento gerado automaticamente por
//     recorrência' + mesma descrição do dono → aponta para a recorrência que
//     tem exatamente essa descrição (e mesmo type para desambiguar).
// Lançamentos quitados (pago/recebido) ficam SEM vínculo — são histórico e
// nunca devem ser alterados por uma edição de recorrência.
//
// A criação do campo é guardada (idempotente: se já existe, não faz nada) e o
// backfill só toca linhas ainda sem recurring_id, então rodar 2x não duplica
// nem sobrescreve nada. Migrações rodam com superuser: relações são gravadas
// direto por SQL, sem passar por regras de API.
//
// IMPORTANTE (JSVM): nenhuma declaração top-level além do migrate(...).

migrate(
  (app) => {
    const txCol = app.findCollectionByNameOrId('transactions')

    // 1. Campo recurring_id (relation → recurring_transactions), criado uma vez.
    if (!txCol.fields.getByName('recurring_id')) {
      txCol.fields.add(
        new RelationField({
          name: 'recurring_id',
          collectionId: app.findCollectionByNameOrId('recurring_transactions').id,
          required: false,
          maxSelect: 1,
        }),
      )
      app.save(txCol)
    }

    // 2. Índice de dedup/lookup por recorrência.
    const col = app.findCollectionByNameOrId('transactions')
    col.addIndex('idx_transactions_recurring_id', false, 'recurring_id', '')
    app.save(col)

    // 3. Backfill: vínculo por descrição (apenas EM ABERTO com a nota do cron).
    //    Idempotente: WHERE recurring_id IS NULL. Agrupa por (user, description,
    //    type) — a recorrência com mesma descrição+type do dono recebe o vínculo.
    app
      .db()
      .newQuery(
        'UPDATE transactions SET recurring_id = (' +
          'SELECT r.id FROM recurring_transactions r ' +
          'WHERE r.user = transactions.user ' +
          'AND r.description = transactions.description ' +
          'AND r.type = transactions.type ' +
          'LIMIT 1' +
          ') ' +
          'WHERE recurring_id IS NULL ' +
          "AND status = 'em_aberto' " +
          "AND notes = 'Lançamento gerado automaticamente por recorrência'",
      )
      .execute()
  },
  (app) => {
    const txCol = app.findCollectionByNameOrId('transactions')
    txCol.removeIndex('idx_transactions_recurring_id')
    const field = txCol.fields.getByName('recurring_id')
    if (field) {
      txCol.fields.removeByName('recurring_id')
      app.save(txCol)
    }
  },
)
