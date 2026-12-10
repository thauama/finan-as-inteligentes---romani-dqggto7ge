// Guard de transferências: transferência é UM lançamento type='transferencia'
// com destination_account. Criação/edição SÓ pelas rotas dedicadas em
// transaction_transfer.js — escrita direta de transferencia na coleção
// transactions (API de registros) é bloqueada aqui.
//
// v0.0.14: correção do warning "served hooks can finish without calling
// e.next()". Regra da JSVM: um handler de request-hook DEVE chamar e.next()
// exatamente uma vez em TODOS os caminhos — bloquear = lançar o erro ANTES do
// e.next() (isso interrompe a cadeia e a escrita não acontece; chamar e.next()
// e depois lançar gravaria o registro e ainda emitiria o warning).
onRecordCreateRequest((e) => {
  const record = e.record
  if (record && record.getString('type') === 'transferencia') {
    throw new BadRequestError(
      'Transferências são criadas apenas pela rota dedicada de transferência.',
    )
  }
  e.next()
}, 'transactions')

onRecordUpdateRequest((e) => {
  const record = e.record
  if (record && record.getString('type') === 'transferencia') {
    // BAIXA (quitação) é permitida pela API padrão: o app alterna o status
    // (em_aberto <-> pago/recebido) direto no registro — sem isso a
    // transferência nunca é quitada e o saldo nunca se move (bug 0.0.58).
    // Libera SOMENTE quando a única diferença em relação ao original é o
    // campo `status`; qualquer outra alteração segue bloqueada.
    const original = record.original()
    const onlyStatusChanged = (function () {
      const watched = [
        'description',
        'amount',
        'date',
        'account',
        'destination_account',
        'notes',
        'user',
      ]
      for (let i = 0; i < watched.length; i++) {
        const field = watched[i]
        const before = original ? String(original.getString(field) || '') : ''
        const after = String(record.getString(field) || '')
        if (before !== after) return false
      }
      return true
    })()
    if (!onlyStatusChanged) {
      throw new BadRequestError(
        'Transferências são editadas apenas pela rota dedicada de transferência.',
      )
    }
  }
  e.next()
}, 'transactions')

// Exclusão de transferência: PERMITIDA pela API padrão (DELETE /api/collections/
// transactions/{id}). Transferência é UM único lançamento (conta de origem +
// destination_account, sem registro-pareado), a deleteRule da coleção já garante
// que só o dono exclui (user = @request.auth.id) e não há saldo persistido no
// banco — ele é recalculado no cliente a partir dos lançamentos, então remover
// o registro já devolve o saldo corretamente. Bloquear aqui sem rota dedicada
// tornava a exclusão de transferência impossível ("não é possível excluir").
// v0.0.36: criação/edição continuam bloqueadas — só pelas rotas dedicadas em
// transaction_transfer.js, que gravam destination_account.
onRecordDeleteRequest((e) => {
  e.next()
}, 'transactions')
