import { useCallback, useEffect, useRef } from 'react'

/**
 * Agrupa chamadas em rajada (ex.: eventos realtime de um lote de edições)
 * numa única recarga, após um pequeno intervalo sem novos eventos.
 */
export function useCoalescedReload(reload: () => unknown, delayMs = 400) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadRef = useRef(reload)

  useEffect(() => {
    reloadRef.current = reload
  }, [reload])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  return useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      void reloadRef.current()
    }, delayMs)
  }, [delayMs])
}
