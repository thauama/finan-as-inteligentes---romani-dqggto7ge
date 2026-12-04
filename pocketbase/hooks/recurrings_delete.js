// Rota atômica de exclusão de RECORRÊNCIA: DELETE /backend/v1/recurrings/{id}
//
// Parâmetro ?mode=:
//   - delete: remove a recorrência e TODOS os lançamentos futuros gerados por
//     ela (date >= hoje, notes = 'Lançamento gerado automaticamente por
//     recorrência', mesma descrição).
//   - keep (padrão): remove só a regra; os lançamentos já gerados continuam.
//
// Vale para qualquer recorrência (receita/despesa/transferência): os
// lançamentos futuros são identificados pela descrição + nota padrão do cron
// + data futura, sem depender de categoria/conta (uma transferência
// recorrente não tem categoria).
//
// IMPORTANTE (JSVM do PocketBase): TODA a lógica vive DENTRO do corpo do
// callback (funções/constantes top-level não são visíveis nos callbacks) e o
// parâmetro de rota é e.request.pathValue('id').
routerAdd(
  'DELETE',
  '/backend/v1/recurrings/{id}',
  (e) => {
    const auth = e.auth
    if (!auth || !auth.id) {
      return e.json(401, { message: 'Sessão expirada. Faça login novamente.' })
    }
    const userId = auth.id
    const recId = e.request.pathValue('id')
    if (!recId) {
      return e.json(400, { message: 'Recorrência não informada.' })
    }

    const mode = e.request.url.query().get('mode') || 'keep'

    try {
      const rec = $app.findRecordById('recurring_transactions', recId)
      if (rec.getString('user') !== userId) {
        return e.json(403, { message: 'Você não tem permissão para excluir esta recorrência.' })
      }

      let removedCount = 0
      if (mode === 'delete') {
        const description = rec.getString('description')
        const safeDesc = description.replace(/'/g, "\\'")
        const now = new Date()
        const brtTime = new Date(now.getTime() - 3 * 60 * 60 * 1000)
        const todayYMD = brtTime.toISOString().slice(0, 10)

        const futureTxs = $app.findRecordsByFilter(
          'transactions',
          "user = '" +
            userId +
            "' && description = '" +
            safeDesc +
            "' && date >= '" +
            todayYMD +
            " 00:00:00.000Z' && notes = 'Lançamento gerado automaticamente por recorrência'",
          'date',
          500,
          0,
        )
        for (let i = 0; i < futureTxs.length; i++) {
          $app.delete(futureTxs[i])
          removedCount++
        }
      }

      $app.delete(rec)

      return e.json(200, {
        success: true,
        removedFutureCount: removedCount,
      })
    } catch (err) {
      const status = err && err.status ? err.status : 500
      const message =
        status === 404 ? 'Recorrência não encontrada.' : 'Não foi possível excluir a recorrência.'
      return e.json(status === 404 ? 404 : 500, { message: message })
    }
  },
  $apis.requireAuth(),
)
