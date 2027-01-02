/** Release facts live in one adapter per verified patch line. */
import type { HostAdapter, HostChannel, HostInfo } from './types'
import { createAdapter as adapterFor022 } from './v0-2-2/adapter'
import { createAdapter as adapterFor023 } from './v0-2-3/adapter'
import { createAdapter as adapterFor030 } from './v0-3-0/adapter'
import { createAdapter as adapterFor040 } from './v0-4-0/adapter'
import { createAdapter as adapterFor041 } from './v0-4-1/adapter'
import { createAdapter as adapterForUnknown } from './unknown/adapter'

const ADAPTERS: Record<HostChannel, (host: HostInfo) => HostAdapter> = {
  '0.2.2': adapterFor022,
  '0.2.3': adapterFor023,
  '0.3.0': adapterFor030,
  '0.4.0': adapterFor040,
  '0.4.1': adapterFor041,
  unknown: adapterForUnknown,
}

/** The node and client halves share the channel classifier. */
export function buildAdapter(host: HostInfo): HostAdapter {
  return ADAPTERS[host.channel](host)
}
