/// <reference path="../pb_data/types.d.ts" />
/**
 * 0042 — Normaliza transferências antigas sem status gravado.
 *
 * Regra vigente (v0.0.52+): uma transferência só entra no saldo quando
 * quitada ('pago'/'recebido'); sem status gravado ela NÃO conta. Transferências
 * manuais criadas antes da rota dedicada gravar status ficaram com status ''
 * e ficaram invisíveis no saldo — impossíveis de quitar pela lista.
 *
 * Backfill idempotente: toda transferência com status vazio passa a
 * 'em_aberto' (aparece como pendente e pode ser quitada pela lista).
 * Não toca nas que já têm status.
 */
migrate(
  (app) => {
    const empty = app.findRecordsByFilter(
      'transactions',
      "type = 'transferencia' && status = ''",
      '',
      0,
      0,
    )
    let updated = 0
    for (const t of empty) {
      t.set('status', 'em_aberto')
      try {
        app.save(t)
        updated++
      } catch (err) {
        console.log('[0042] backfill falhou para ' + t.id + ': ' + err)
      }
    }
    console.log('[0042] transferências sem status normalizadas para em_aberto: ' + updated)
  },
  (app) => {
    // Down: não há como restaurar o status vazio original — no-op.
  },
)
