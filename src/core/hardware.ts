import type { OS } from './types.ts'

export function currentOS(platform: string): OS {
  if (platform === 'win32') return 'win'
  if (platform === 'darwin') return 'mac'
  return 'linux'
}
