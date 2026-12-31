import { useEffect, useState } from 'react'

export function useReviewRead<T>(load: (signal: AbortSignal) => Promise<T> | undefined, version: number): { data?: T; error?: string } {
  const [result, setResult] = useState<{ load: typeof load; data?: T; error?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal)?.then((data) => {
      if (!controller.signal.aborted) setResult({ load, data })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ load, error: error instanceof Error ? error.message : String(error) })
    })
    return () => controller.abort()
  }, [load, version])
  return result?.load === load ? result : {}
}
