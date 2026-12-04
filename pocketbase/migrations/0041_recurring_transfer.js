// Migração 0041 — recorrências do tipo TRANSFERÊNCIA entre contas.
//
// A aba Recorrentes passa a permitir cadastrar transferências recorrentes
// (ex.: R$ 500 da conta principal para a poupança todo dia 5). O cron gera
// lançamentos type='transferencia' com account (origem) e destination_account
// (destino) — os mesmos campos das transferências manuais (mig 0018).
//
// Nesta migração, em recurring_transactions:
//   1. type (select) ganha o valor 'transferencia' (igual ao select de
//      transactions).
//   2. category e account deixam de ser obrigatórios: uma recorrência de
//      transferência não tem categoria, e a conta de ORIGEM fica em account
//      (a de destino em destination_account).
//   3. destination_account (relation → accounts) é criada.
//
// NÃO alterar o campo frequency (select) — conversões select→text já falharam
// 5x (ver migração 0032): apenas os values podem ser ampliados.
//
// Idempotente: cada passo só executa quando falta algo.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('recurring_transactions')

    // 1. type: acrescentar 'transferencia' se faltar
    const typeField = col.fields.getByName('type')
    if (!typeField) throw new Error('campo type não encontrado em recurring_transactions')
    let changed = false
    if ((typeField.values || []).indexOf('transferencia') === -1) {
      typeField.values = (typeField.values || []).concat(['transferencia'])
      changed = true
    }

    // 2. category/account deixam de ser required
    const categoryField = col.fields.getByName('category')
    if (categoryField && categoryField.required) {
      categoryField.required = false
      changed = true
    }
    const accountField = col.fields.getByName('account')
    if (accountField && accountField.required) {
      accountField.required = false
      changed = true
    }

    // 3. destination_account: criar se não existir
    let hasDestField = false
    try {
      hasDestField = Boolean(col.fields.getByName('destination_account'))
    } catch (err) {
      hasDestField = false
    }
    if (!hasDestField) {
      col.fields.add(
        new RelationField({
          name: 'destination_account',
          collectionId: app.findCollectionByNameOrId('accounts').id,
          maxSelect: 1,
        }),
      )
      changed = true
    }

    if (changed) {
      app.save(col)
      console.log('[0041] recurring_transactions atualizado para transferências')
    } else {
      console.log('[0041] nada a fazer')
    }
  },
  (app) => {
    const col = app.findCollectionByNameOrId('recurring_transactions')
    const typeField = col.fields.getByName('type')
    if (typeField && typeField.values) {
      const idx = typeField.values.indexOf('transferencia')
      if (idx !== -1) {
        typeField.values = typeField.values.slice(0, idx).concat(typeField.values.slice(idx + 1))
      }
    }
    try {
      col.fields.removeByName('destination_account')
    } catch (err) {}
    const categoryField = col.fields.getByName('category')
    if (categoryField) categoryField.required = true
    const accountField = col.fields.getByName('account')
    if (accountField) accountField.required = true
    app.save(col)
  },
)
