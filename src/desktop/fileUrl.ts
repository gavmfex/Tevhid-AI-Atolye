import { useEffect, useState } from 'react'
import type { Preview } from './types'
import { api } from './client'

const cache = new Map<string, Promise<string | null>>()

/** A viewable URL for a local file (through the content server), or null when it is missing. */
export function fileUrl(path: string) {
  if (!cache.has(path)) cache.set(path, api<Preview>(`/preview?path=${encodeURIComponent(path)}`).then(value => value.url || null, () => { cache.delete(path); return null }))
  return cache.get(path)!
}

export function useFileUrl(path: string | null | undefined) {
  const [url, setUrl] = useState<{ path: string; url: string | null } | null>(null)
  useEffect(() => {
    if (!path) return
    let live = true
    void fileUrl(path).then(value => { if (live) setUrl({ path, url: value }) })
    return () => { live = false }
  }, [path])
  return path && url?.path === path ? url.url : undefined
}
